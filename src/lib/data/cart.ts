"use server"

import { sdk } from "@lib/config"
import medusaError from "@lib/util/medusa-error"
import { HttpTypes } from "@medusajs/types"
import { revalidatePath, revalidateTag } from "next/cache"
import { redirect } from "next/navigation"
import { getStoreCountryCode, localizedPath } from "@lib/util/routes"
import { getClientIpHeaders } from "@lib/data/client-ip"
import { listProductCardsByIds } from "@lib/data/tabbed-sale-products"
import {
  checkoutAddressValuesFromFormData,
  validateCheckoutAddressFormData,
  type CheckoutAddressFieldName,
} from "@lib/util/checkout-address-validation"
import {
  buildPendingPromoCodesMetadata,
  cartHasSelectedPaymentProvider,
  deferredPromotionSuccessMessage,
  listManualPromotionCodes,
  listPendingPaymentPromoCodes,
  listPendingShippingPromoCodes,
  samePromotionCodeSet,
} from "@lib/util/coupon-promotions"
import {
  normalizePromotionCodes,
  safePromotionError,
} from "@lib/util/promotions"
import {
  validateEmail,
  validatePersonName,
  validatePlaceName,
  validateSafeAddressText,
  validateSriLankanPhone,
  validateSriLankanPostalCode,
} from "@lib/util/storefront-form-validation"
import { validateSriLankanDistrict } from "@lib/util/sri-lanka-districts"
import {
  getAuthHeaders,
  getCacheOptions,
  getCacheTag,
  getCartId,
  removeCartId,
  setCartId,
  setOrderConfirmationAccess,
} from "./cookies"
import { establishGuestSessionFromConfirmation } from "./order-tracking"
import { getRegion } from "./regions"
import { getLocale } from "@lib/data/locale-actions"
import { listCartPaymentMethods } from "./payment"
import { buildFulfillmentPlan } from "@lib/util/fulfillment-plan"
import { safeCartMutationError } from "@lib/util/cart-errors"

const SAFE_MEDUSA_ID_PATTERN = /^[a-z]+_[A-Za-z0-9_-]+$/
const CART_TOTAL_FIELDS =
  "id,customer_id,currency_code,email,region_id,+metadata,*region,+region.automatic_taxes,total,subtotal,tax_total,discount_total,discount_subtotal,item_total,item_subtotal,item_tax_total,shipping_total,shipping_subtotal,shipping_tax_total,shipping_discount_total,original_total,original_tax_total,original_item_total,original_shipping_total,*items,+items.total,+items.subtotal,+items.tax_total,+items.is_tax_inclusive,*items.tax_lines,*items.adjustments,*items.product,*items.variant,+items.variant.inventory_quantity,+items.variant.manage_inventory,+items.variant.allow_backorder,+items.variant.product.shipping_profile.id,+items.variant.product.shipping_profile.type,*items.thumbnail,*items.metadata,*promotions,+promotions.is_tax_inclusive,*shipping_methods,+shipping_methods.name,+shipping_methods.tax_total,+shipping_methods.is_tax_inclusive,*shipping_methods.tax_lines,*shipping_methods.adjustments,*shipping_address,*billing_address,*payment_collection,*payment_collection.payment_sessions,*credit_lines"
const FULFILLMENT_OPTION_FIELDS =
  "+service_zone.fulfillment_set.type,+service_zone.fulfillment_set.location.id,+service_zone.fulfillment_set.location.name,+service_zone.fulfillment_set.location.address.*"

function assertSafeMedusaId(id: string, label: string) {
  if (!SAFE_MEDUSA_ID_PATTERN.test(id)) {
    throw new Error(`${label} is invalid`)
  }
}

function assertSafeQuantity(quantity: number) {
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 99) {
    throw new Error("Quantity must be between 1 and 99")
  }
}

async function revalidateCacheTag(tag: string) {
  const cacheTag = await getCacheTag(tag)
  if (cacheTag) {
    revalidateTag(cacheTag)
  }
}

async function revalidateCartData() {
  await Promise.all([
    revalidateCacheTag("carts"),
    revalidateCacheTag("fulfillment"),
  ])
}

async function refreshCartAfterMutation(cartId: string) {
  await revalidateCartData()
  const refreshedCart = await retrieveCart(cartId)
  const taxReadyCart = await calculateCartTaxesWhenReady(refreshedCart)

  if (!taxReadyCart) {
    throw new Error("Could not refresh cart. Please try again.")
  }

  return taxReadyCart
}

async function checkoutAddressData(formData: FormData) {
  const validation = validateCheckoutAddressFormData(formData)

  if (!validation.ok) {
    const error = new Error(validation.formError) as Error & {
      fieldErrors?: Partial<Record<CheckoutAddressFieldName, string>>
    }
    error.fieldErrors = validation.fieldErrors
    throw error
  }

  const values = checkoutAddressValuesFromFormData(formData)
  const payload = {
    first_name: values.first_name,
    last_name: values.last_name,
    address_1: values.address_1,
    address_2: values.address_2,
    company: values.company,
    postal_code: values.postal_code,
    city: values.city,
    country_code: values.country_code.toLowerCase(),
    province: values.province,
    phone: values.phone,
  }
  const cartData = {
    shipping_address: payload,
    billing_address: payload,
    email: values.email,
    metadata: values.delivery_instructions
      ? {
          cba_delivery_instructions: values.delivery_instructions.slice(0, 500),
        }
      : undefined,
  } as any

  if (formData.get("same_as_billing")) {
    return cartData
  }

  const savedBillingAddressId = String(formData.get("billing_address_id") ?? "")
  if (savedBillingAddressId) {
    if (!SAFE_MEDUSA_ID_PATTERN.test(savedBillingAddressId)) {
      throw new Error("The selected billing address is invalid.")
    }
    const headers = await getAuthHeaders()
    const { address } = await sdk.client.fetch<{ address: typeof payload }>(
      `/store/cba/v1/account/addresses/${savedBillingAddressId}`,
      { method: "GET", headers }
    )
    cartData.billing_address = address
    return cartData
  }

  const billing = {
    first_name: String(formData.get("billing_address.first_name") ?? "").trim(),
    last_name: String(formData.get("billing_address.last_name") ?? "").trim(),
    address_1: String(formData.get("billing_address.address_1") ?? "").trim(),
    address_2: String(formData.get("billing_address.address_2") ?? "").trim(),
    company: String(formData.get("billing_address.company") ?? "").trim(),
    postal_code: String(formData.get("billing_address.postal_code") ?? "").trim(),
    city: String(formData.get("billing_address.city") ?? "").trim(),
    country_code: String(formData.get("billing_address.country_code") ?? "lk").trim().toLowerCase(),
    province: String(formData.get("billing_address.province") ?? "").trim(),
    phone: String(formData.get("billing_address.phone") ?? "").trim(),
  }
  const billingError =
    validatePersonName(billing.first_name, "Billing first name") ||
    validatePersonName(billing.last_name, "Billing last name") ||
    validateSafeAddressText(billing.address_1, "Billing street address") ||
    validatePlaceName(billing.city, "Billing city") ||
    validateSriLankanDistrict(billing.province, "Billing district") ||
    validateSriLankanPostalCode(billing.postal_code) ||
    validateSriLankanPhone(billing.phone) ||
    (billing.country_code !== "lk" ? "Billing country must be Sri Lanka." : null)
  if (billingError) throw new Error(billingError)
  cartData.billing_address = billing

  return cartData
}

/**
 * Retrieves a cart by its ID. If no ID is provided, it will use the cart ID from the cookies.
 * @param cartId - optional - The ID of the cart to retrieve.
 * @returns The cart object if found, or null if not found.
 */
export async function retrieveCart(cartId?: string, fields?: string) {
  const id = cartId || (await getCartId())
  fields ??=
    CART_TOTAL_FIELDS

  if (!id) {
    return null
  }

  const headers = {
    ...(await getAuthHeaders()),
  }

  const next = {
    ...(await getCacheOptions("carts")),
  }

  return await sdk.client
    .fetch<HttpTypes.StoreCartResponse>(`/store/carts/${id}`, {
      method: "GET",
      query: {
        fields,
      },
      headers,
      next,
      cache: "no-store",
    })
    .then(({ cart }: { cart: HttpTypes.StoreCart }) => cart)
    .catch(() => null)
}

export async function getOrSetCart(countryCode: string) {
  countryCode = getStoreCountryCode(countryCode)
  const region = await getRegion(countryCode)

  if (!region) {
    throw new Error(`Region not found for country code: ${countryCode}`)
  }

  let cart = await retrieveCart(undefined, "id,region_id")

  const headers = {
    ...(await getAuthHeaders()),
  }

  if (!cart) {
    const locale = await getLocale()
    const cartResp = await sdk.store.cart.create(
      { region_id: region.id, locale: locale || undefined },
      {},
      headers
    )
    cart = cartResp.cart

    await setCartId(cart.id)

    await revalidateCacheTag("carts")
  }

  if (cart && cart?.region_id !== region.id) {
    await sdk.store.cart.update(cart.id, { region_id: region.id }, {}, headers)
    await revalidateCacheTag("carts")
  }

  return cart
}

export async function updateCart(data: HttpTypes.StoreUpdateCart) {
  const cartId = await getCartId()

  if (!cartId) {
    throw new Error("No existing cart found, please create one before updating")
  }

  const headers = {
    ...(await getAuthHeaders()),
  }

  return sdk.store.cart
    .update(cartId, data, {}, headers)
    .then(async ({ cart }: { cart: HttpTypes.StoreCart }) => {
      await revalidateCartData()
      return cart
    })
    .catch(medusaError)
}

export async function addToCart({
  variantId,
  quantity,
  countryCode,
}: {
  variantId: string
  quantity: number
  countryCode: string
}) {
  if (!variantId) {
    throw new Error("Missing variant ID when adding to cart")
  }
  assertSafeMedusaId(variantId, "Variant ID")

  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 99) {
    throw new Error("Invalid quantity when adding to cart")
  }

  countryCode = getStoreCountryCode(countryCode)

  const cart = await getOrSetCart(countryCode)

  if (!cart) {
    throw new Error("Error retrieving or creating cart")
  }

  const headers = {
    ...(await getAuthHeaders()),
  }

  return sdk.store.cart
    .createLineItem(
      cart.id,
      {
        variant_id: variantId,
        quantity,
      },
      {},
      headers
    )
    .then(async () => {
      return refreshCartAfterMutation(cart.id)
    })
    .catch(medusaError)
}

export type AddToCartResult =
  | { success: true; cart: HttpTypes.StoreCart }
  | { success: false; error: string }

export async function addToCartSafe(input: {
  variantId: string
  quantity: number
  countryCode: string
}): Promise<AddToCartResult> {
  try {
    return { success: true, cart: await addToCart(input) }
  } catch (error) {
    return {
      success: false,
      error: safeCartMutationError(
        error,
        "We could not add this item to your cart right now. Please try again."
      ),
    }
  }
}

export async function getCartLineQuantity(variantId: string) {
  if (!variantId) return 0

  const cart = await retrieveCart()
  return (
    cart?.items
      ?.filter((item) => item.variant_id === variantId)
      .reduce((total, item) => total + Number(item.quantity ?? 0), 0) ?? 0
  )
}

export async function updateLineItem({
  lineId,
  quantity,
}: {
  lineId: string
  quantity: number
}) {
  if (!lineId) {
    throw new Error("Missing lineItem ID when updating line item")
  }
  assertSafeMedusaId(lineId, "Line item ID")
  assertSafeQuantity(quantity)

  const cartId = await getCartId()

  if (!cartId) {
    throw new Error("Missing cart ID when updating line item")
  }

  const headers = {
    ...(await getAuthHeaders()),
  }

  return sdk.store.cart
    .updateLineItem(cartId, lineId, { quantity }, {}, headers)
    .then(async () => {
      return refreshCartAfterMutation(cartId)
    })
    .catch(medusaError)
}

export type UpdateLineItemResult =
  | { success: true; cart: HttpTypes.StoreCart }
  | { success: false; error: string }

export async function updateLineItemSafe(input: {
  lineId: string
  quantity: number
}): Promise<UpdateLineItemResult> {
  try {
    return { success: true, cart: await updateLineItem(input) }
  } catch (error) {
    return {
      success: false,
      error: safeCartMutationError(error),
    }
  }
}

export async function deleteLineItem(lineId: string) {
  if (!lineId) {
    throw new Error("Missing lineItem ID when deleting line item")
  }
  assertSafeMedusaId(lineId, "Line item ID")

  const cartId = await getCartId()

  if (!cartId) {
    throw new Error("Missing cart ID when deleting line item")
  }

  const headers = {
    ...(await getAuthHeaders()),
  }

  return sdk.store.cart
    .deleteLineItem(cartId, lineId, {}, headers)
    .then(async () => {
      return refreshCartAfterMutation(cartId)
    })
    .catch(medusaError)
}

export async function calculateCartTaxes(cartId?: string) {
  const id = cartId || (await getCartId())
  if (!id) {
    throw new Error("No existing cart found when refreshing taxes")
  }
  assertSafeMedusaId(id, "Cart ID")

  const headers = {
    ...(await getAuthHeaders()),
  }

  return sdk.client
    .fetch<HttpTypes.StoreCartResponse>(`/store/carts/${id}/taxes`, {
      method: "POST",
      query: { fields: CART_TOTAL_FIELDS },
      headers,
      cache: "no-store",
    })
    .then(async ({ cart }) => {
      await revalidateCacheTag("carts")
      return cart
    })
    .catch(medusaError)
}

async function calculateCartTaxesWhenReady(
  cart: HttpTypes.StoreCart | null | undefined
) {
  if (!cart?.id) {
    return null
  }
  const hasAddress =
    cart.shipping_address?.country_code?.toLowerCase() === "lk" &&
    Boolean(cart.shipping_address?.address_1)
  const hasShipping = Boolean(cart.shipping_methods?.length)
  const automaticTaxes = cart.region?.automatic_taxes === true

  if (!automaticTaxes || !hasAddress || !hasShipping) {
    return cart
  }

  return calculateCartTaxes(cart.id).catch(() => cart)
}

export async function setShippingMethod({
  cartId,
  shippingMethodId,
}: {
  cartId: string
  shippingMethodId: string
}) {
  return setShippingMethods({
    cartId,
    shippingMethodIds: [shippingMethodId],
  })
}

export async function setShippingMethods({
  cartId,
  shippingMethodIds,
}: {
  cartId: string
  shippingMethodIds: string[]
}) {
  assertSafeMedusaId(cartId, "Cart ID")
  const activeCartId = await getCartId()
  if (activeCartId !== cartId) {
    throw new Error("The active cart could not be verified.")
  }
  if (
    !Array.isArray(shippingMethodIds) ||
    shippingMethodIds.length < 1 ||
    shippingMethodIds.length > 10 ||
    new Set(shippingMethodIds).size !== shippingMethodIds.length
  ) {
    throw new Error("Select valid, unique fulfillment methods.")
  }
  shippingMethodIds.forEach((id) => assertSafeMedusaId(id, "Shipping method ID"))

  const headers = {
    ...(await getAuthHeaders()),
  }

  const [cart, optionsResponse] = await Promise.all([
    retrieveCart(cartId),
    sdk.client.fetch<{
      shipping_options: HttpTypes.StoreCartShippingOption[]
    }>("/store/shipping-options", {
      query: { cart_id: cartId, fields: FULFILLMENT_OPTION_FIELDS },
      headers,
      cache: "no-store",
    }),
  ])
  if (!cart) {
    throw new Error("The cart could not be refreshed.")
  }

  const plan = buildFulfillmentPlan(cart, optionsResponse.shipping_options ?? [])
  const selectedProfiles = new Set<string>()
  for (const optionId of shippingMethodIds) {
    const group = plan.groups.find((candidate) =>
      candidate.eligibleOptions.some((option) => option.id === optionId)
    )
    if (!group) {
      throw new Error("A selected fulfillment method is unavailable for this cart.")
    }
    if (selectedProfiles.has(group.profileId)) {
      throw new Error("Select only one fulfillment method for each item group.")
    }
    selectedProfiles.add(group.profileId)
  }

  const pendingShippingCodes = listPendingShippingPromoCodes(cart.metadata)
  const pendingPaymentCodes = listPendingPaymentPromoCodes(cart.metadata)

  return sdk.client
    .fetch<HttpTypes.StoreCartResponse>(`/store/carts/${cartId}/shipping-methods`, {
      method: "POST",
      body: shippingMethodIds.map((optionId) => ({ option_id: optionId })),
      query: { fields: CART_TOTAL_FIELDS },
      headers,
      cache: "no-store",
    })
    .then(async (response) => {
      await calculateCartTaxesWhenReady(response.cart)

      if (pendingShippingCodes.length > 0) {
        const desiredCodes = [
          ...listManualPromotionCodes(response.cart?.promotions),
          ...pendingShippingCodes,
          // Keep deferred payment coupons in the REPLACE set so they are not wiped.
          ...pendingPaymentCodes,
        ]
        try {
          await applyPromotions(desiredCodes)
        } catch {
          // Shipping selection must succeed even if a deferred coupon no longer qualifies.
          await persistPendingShippingPromoCodes(
            cartId,
            {
              ...(cart.metadata && typeof cart.metadata === "object"
                ? cart.metadata
                : {}),
              ...(response.cart?.metadata &&
              typeof response.cart.metadata === "object"
                ? response.cart.metadata
                : {}),
            },
            []
          )
        }
      }

      await revalidateCartData()
      return retrieveCart(cartId)
    })
    .catch((error) => {
      throw safeCheckoutError(error, "Could not set the fulfillment method.")
    })
}

export async function initiatePaymentSession(
  cart: HttpTypes.StoreCart,
  data: HttpTypes.StoreInitializePaymentSession
) {
  validatePaymentProviderId(data.provider_id)
  await assertProviderEligibleForCart(cart, data.provider_id)

  const headers = {
    ...(await getAuthHeaders()),
  }

  return sdk.store.payment
    .initiatePaymentSession(cart, data, {}, headers)
    .then(async (resp) => {
      await calculateCartTaxesWhenReady(cart)
      await revalidateCacheTag("carts")
      return resp
    })
    .catch((error) => {
      throw safeCheckoutError(error, "Payment method could not be prepared.")
    })
}

export type ApplyPromotionsResult = {
  cart: HttpTypes.StoreCart
  deferredShipping: boolean
  deferredPayment: boolean
}

export async function applyPromotions(
  codes: string[]
): Promise<ApplyPromotionsResult> {
  const cartId = await getCartId()
  const promoCodes = normalizePromotionCodes(codes)

  if (!cartId) {
    throw new Error("No existing cart found")
  }

  const headers = {
    ...(await getAuthHeaders()),
  }

  const existingCart = await retrieveCart(cartId)

  return sdk.store.cart
    .update(cartId, { promo_codes: promoCodes }, {}, headers)
    .then(async (response) => {
      let updatedCart =
        response?.cart ??
        (await retrieveCart(cartId, `${CART_TOTAL_FIELDS},*promotions`))

      if (!updatedCart) {
        throw new Error("Could not refresh cart after applying promotions.")
      }

      const appliedManualCodes = listManualPromotionCodes(updatedCart.promotions)
      const missingCodes = promoCodes.filter(
        (code) => !appliedManualCodes.includes(code)
      )

      let pendingShippingCodes: string[] = []
      let pendingPaymentCodes: string[] = []

      if (missingCodes.length > 0) {
        const hasShippingMethod = Boolean(updatedCart.shipping_methods?.length)
        const hasPaymentSelected = cartHasSelectedPaymentProvider(updatedCart)
        let remaining = [...missingCodes]

        if (!hasShippingMethod) {
          pendingShippingCodes = await classifyShippingPromoCodes(
            cartId,
            remaining,
            headers
          )
          const shippingSet = new Set(pendingShippingCodes)
          remaining = remaining.filter((code) => !shippingSet.has(code))
        }

        if (!hasPaymentSelected && remaining.length > 0) {
          pendingPaymentCodes = await classifyPaymentPromoCodes(
            cartId,
            remaining,
            headers
          )
          const paymentSet = new Set(pendingPaymentCodes)
          remaining = remaining.filter((code) => !paymentSet.has(code))
        }

        if (remaining.length > 0) {
          throw new Error(
            remaining.length === 1
              ? "This coupon code is invalid or not eligible for your cart."
              : "One or more coupon codes are invalid or not eligible for your cart."
          )
        }
      }

      const mergedMetadata = {
        ...(existingCart?.metadata && typeof existingCart.metadata === "object"
          ? existingCart.metadata
          : {}),
        ...(updatedCart.metadata && typeof updatedCart.metadata === "object"
          ? updatedCart.metadata
          : {}),
      }

      const previousPendingShipping =
        listPendingShippingPromoCodes(mergedMetadata)
      const previousPendingPayment = listPendingPaymentPromoCodes(mergedMetadata)

      // Drop codes that are now applied so stale pending metadata cannot linger.
      const appliedSet = new Set(appliedManualCodes)
      pendingShippingCodes = pendingShippingCodes.filter(
        (code) => !appliedSet.has(code)
      )
      pendingPaymentCodes = pendingPaymentCodes.filter(
        (code) => !appliedSet.has(code)
      )

      const shippingChanged = !samePromotionCodeSet(
        previousPendingShipping,
        pendingShippingCodes
      )
      const paymentChanged = !samePromotionCodeSet(
        previousPendingPayment,
        pendingPaymentCodes
      )

      if (shippingChanged || paymentChanged) {
        updatedCart = await persistPendingPromoCodes(
          cartId,
          mergedMetadata,
          pendingShippingCodes,
          pendingPaymentCodes
        )
      }

      const cart = await refreshCartAfterMutation(cartId)
      return {
        cart,
        deferredShipping: pendingShippingCodes.length > 0,
        deferredPayment: pendingPaymentCodes.length > 0,
      }
    })
    .catch((error) => {
      throw safePromotionError(error)
    })
}

export type PromotionActionResult =
  | {
      success: true
      error: null
      cart: HttpTypes.StoreCart | null
      deferredShipping: boolean
      deferredPayment: boolean
      message: string | null
    }
  | { success: false; error: string }

export async function applyPromotionsSafe(
  codes: string[]
): Promise<PromotionActionResult> {
  try {
    const result = await applyPromotions(codes)
    return {
      success: true,
      error: null,
      cart: result.cart,
      deferredShipping: result.deferredShipping,
      deferredPayment: result.deferredPayment,
      message: deferredPromotionSuccessMessage({
        deferredShipping: result.deferredShipping,
        deferredPayment: result.deferredPayment,
      }),
    }
  } catch (error) {
    const safeError = safePromotionError(error)
    return {
      success: false,
      error: safeError.message || "This promotion could not be applied to your cart.",
    }
  }
}

async function classifyShippingPromoCodes(
  cartId: string,
  codes: string[],
  headers: Record<string, string>
) {
  if (!codes.length) {
    return [] as string[]
  }

  try {
    const response = await sdk.client.fetch<{
      success?: boolean
      data?: { shipping_promo_codes?: string[] }
    }>(`/store/cba/v1/carts/${cartId}/promotions/classify-shipping`, {
      method: "POST",
      body: { codes },
      headers: { ...headers, ...(await getClientIpHeaders()) },
      cache: "no-store",
    })

    const shippingCodes = response?.data?.shipping_promo_codes
    if (!Array.isArray(shippingCodes)) {
      return [] as string[]
    }

    return shippingCodes
      .filter((code): code is string => typeof code === "string" && Boolean(code))
      .map((code) => code.toUpperCase())
  } catch {
    return [] as string[]
  }
}

async function classifyPaymentPromoCodes(
  cartId: string,
  codes: string[],
  headers: Record<string, string>
) {
  if (!codes.length) {
    return [] as string[]
  }

  try {
    const response = await sdk.client.fetch<{
      success?: boolean
      data?: { payment_promo_codes?: string[] }
    }>(`/store/cba/v1/carts/${cartId}/promotions/classify-payment`, {
      method: "POST",
      body: { codes },
      headers: { ...headers, ...(await getClientIpHeaders()) },
      cache: "no-store",
    })

    const paymentCodes = response?.data?.payment_promo_codes
    if (!Array.isArray(paymentCodes)) {
      return [] as string[]
    }

    return paymentCodes
      .filter((code): code is string => typeof code === "string" && Boolean(code))
      .map((code) => code.toUpperCase())
  } catch {
    return [] as string[]
  }
}

async function persistPendingPromoCodes(
  cartId: string,
  metadata: HttpTypes.StoreCart["metadata"],
  pendingShippingCodes: string[],
  pendingPaymentCodes: string[]
) {
  const headers = {
    ...(await getAuthHeaders()),
  }
  const nextMetadata = buildPendingPromoCodesMetadata(
    metadata,
    pendingShippingCodes,
    pendingPaymentCodes
  )

  const { cart } = await sdk.store.cart.update(
    cartId,
    { metadata: nextMetadata },
    {},
    headers
  )

  return cart
}

async function persistPendingShippingPromoCodes(
  cartId: string,
  metadata: HttpTypes.StoreCart["metadata"],
  pendingCodes: string[]
) {
  const existingPayment = listPendingPaymentPromoCodes(metadata)
  return persistPendingPromoCodes(
    cartId,
    metadata,
    pendingCodes,
    existingPayment
  )
}

export async function applyGiftCard(code: string) {
  //   const cartId = getCartId()
  //   if (!cartId) return "No cartId cookie found"
  //   try {
  //     await updateCart(cartId, { gift_cards: [{ code }] }).then(() => {
  //       revalidateTag("cart")
  //     })
  //   } catch (error: any) {
  //     throw error
  //   }
}

export async function removeDiscount(code: string) {
  // const cartId = getCartId()
  // if (!cartId) return "No cartId cookie found"
  // try {
  //   await deleteDiscount(cartId, code)
  //   revalidateTag("cart")
  // } catch (error: any) {
  //   throw error
  // }
}

export async function removeGiftCard(
  codeToRemove: string,
  giftCards: any[]
  // giftCards: GiftCard[]
) {
  //   const cartId = getCartId()
  //   if (!cartId) return "No cartId cookie found"
  //   try {
  //     await updateCart(cartId, {
  //       gift_cards: [...giftCards]
  //         .filter((gc) => gc.code !== codeToRemove)
  //         .map((gc) => ({ code: gc.code })),
  //     }).then(() => {
  //       revalidateTag("cart")
  //     })
  //   } catch (error: any) {
  //     throw error
  //   }
}

export async function submitPromotionForm(
  currentState: unknown,
  formData: FormData
) {
  const code = String(formData.get("code") ?? "").trim()
  if (!code) {
    return "Enter a promotion code"
  }

  try {
    await applyPromotions([code])
  } catch (e: any) {
    return e.message
  }
}

export async function saveCheckoutDetails(
  currentState: unknown,
  formData: FormData
) {
  const result = await saveCheckoutDetailsDetailed(currentState, formData)
  return result.success ? null : result.error
}

export type SaveCheckoutDetailsResult =
  | {
      success: true
      error: null
      fieldErrors: Record<string, never>
      addressSaveWarning?: string
    }
  | {
      success: false
      error: string
      fieldErrors?: Partial<Record<CheckoutAddressFieldName, string>>
    }

export async function saveCheckoutDetailsDetailed(
  currentState: unknown,
  formData: FormData
): Promise<SaveCheckoutDetailsResult> {
  void currentState
  try {
    const cart = await updateCart(await checkoutAddressData(formData))
    await calculateCartTaxesWhenReady(cart)
    const addressSaveWarning = await saveCheckoutShippingAddressIfRequested(
      formData,
      cart
    )
    return { success: true, error: null, fieldErrors: {}, addressSaveWarning: addressSaveWarning ?? undefined }
  } catch (e: any) {
    const fieldErrors =
      e && typeof e === "object" && "fieldErrors" in e
        ? (e.fieldErrors as Partial<Record<CheckoutAddressFieldName, string>>)
        : undefined
    return {
      success: false,
      error: e instanceof Error ? e.message : "Could not save delivery details.",
      fieldErrors,
    }
  }
}

async function saveCheckoutShippingAddressIfRequested(
  formData: FormData,
  cart: HttpTypes.StoreCart
): Promise<string | null> {
  if (!formData.get("save_address")) return null

  // The form control is not an authorization boundary. Guests (or forged
  // requests) cannot create address-book records without customer auth.
  const headers = await getAuthHeaders()
  if (!("authorization" in headers)) return null

  const shipping = cart.shipping_address
  if (!shipping) return "Your delivery details were saved, but the address could not be saved."

  try {
    const address = {
      first_name: String(shipping.first_name ?? "").trim(),
      last_name: String(shipping.last_name ?? "").trim(),
      company: String(shipping.company ?? "").trim(),
      address_1: String(shipping.address_1 ?? "").trim(),
      address_2: String(shipping.address_2 ?? "").trim(),
      city: String(shipping.city ?? "").trim(),
      postal_code: String(shipping.postal_code ?? "").trim(),
      province: String(shipping.province ?? "").trim(),
      country_code: String(shipping.country_code ?? "").trim().toLowerCase(),
      phone: String(shipping.phone ?? "").trim(),
    }
    const { addresses } = await sdk.client.fetch<{
      addresses: Array<typeof address>
    }>("/store/cba/v1/account/addresses", {
      method: "GET",
      query: { limit: 20, offset: 0 },
      headers,
      cache: "no-store",
    })

    if (addresses.some((saved) => addressesMatch(saved, address))) return null

    const isFirstAddress = addresses.length === 0
    await sdk.client.fetch("/store/cba/v1/account/addresses", {
      method: "POST",
      body: {
        ...address,
        is_default_shipping: isFirstAddress,
        is_default_billing: isFirstAddress && Boolean(formData.get("same_as_billing")),
      },
      headers,
    })
    await revalidateCacheTag("customers")
    revalidatePath("/[countryCode]/account", "layout")
    return null
  } catch {
    return "Your delivery details were saved, but we could not save this address for future orders."
  }
}

function addressesMatch(
  left: Record<string, unknown>,
  right: Record<string, unknown>
) {
  const fields = [
    "first_name",
    "last_name",
    "company",
    "address_1",
    "address_2",
    "city",
    "postal_code",
    "province",
    "country_code",
    "phone",
  ]
  return fields.every(
    (field) => normalizeAddressComparison(left[field]) === normalizeAddressComparison(right[field])
  )
}

function normalizeAddressComparison(value: unknown) {
  return String(value ?? "").trim().replace(/\s+/g, " ").toLowerCase()
}

// TODO: Pass a POJO instead of a form entity here
export async function setAddresses(currentState: unknown, formData: FormData) {
  try {
    if (!formData) {
      throw new Error("No form data found when setting addresses")
    }
    const cartId = await getCartId()
    if (!cartId) {
      throw new Error("No existing cart found when setting addresses")
    }

    const cart = await updateCart(await checkoutAddressData(formData))
    await calculateCartTaxesWhenReady(cart)
  } catch (e: any) {
    return e.message
  }

  redirect(
    localizedPath(
      `/${formData.get("shipping_address.country_code")}/checkout?step=payment`
    )
  )
}

export async function addBundleToCart({
  items,
  countryCode,
}: {
  items: Array<{ variantId: string; quantity: number; productId: string }>
  countryCode: string
}) {
  const normalizedItems = items
    .map((item) => ({
      variantId: item.variantId,
      productId: item.productId,
      quantity: Number(item.quantity),
    }))
    .filter((item) => item.variantId && item.productId)

  if (!normalizedItems.length || normalizedItems.length > 6) {
    throw new Error("Invalid bundle selection.")
  }

  for (const item of normalizedItems) {
    if (
      !SAFE_MEDUSA_ID_PATTERN.test(item.variantId) ||
      !SAFE_MEDUSA_ID_PATTERN.test(item.productId)
    ) {
      throw new Error("Invalid bundle item.")
    }
    if (!Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 99) {
      throw new Error("Invalid bundle quantity.")
    }
  }

  const productIds = Array.from(new Set(normalizedItems.map((item) => item.productId)))
  const productCards = await listProductCardsByIds(productIds).catch(() => [])
  const cardsByProductId = new Map(productCards.map((card) => [card.product_id, card]))

  for (const item of normalizedItems) {
    const card = cardsByProductId.get(item.productId)
    if (!card) {
      throw new Error("One or more bundle products are unavailable.")
    }

    if (card.default_variant?.id === item.variantId) {
      if (!card.inventory.purchasable || card.price.status !== "available") {
        throw new Error(`${card.title} is not available to purchase.`)
      }
    }
  }

  countryCode = getStoreCountryCode(countryCode)
  const cart = await getOrSetCart(countryCode)

  if (!cart) {
    throw new Error("Error retrieving or creating cart")
  }

  const headers = {
    ...(await getAuthHeaders()),
  }

  const beforeCart = await retrieveCart(cart.id, "*items")
  const beforeLineIds = new Set(
    beforeCart?.items?.map((lineItem) => lineItem.id).filter(Boolean) ?? []
  )
  const addedLineIds: string[] = []

  try {
    for (const item of normalizedItems) {
      await sdk.store.cart.createLineItem(
        cart.id,
        {
          variant_id: item.variantId,
          quantity: item.quantity,
        },
        {},
        headers
      )

      const currentCart = await retrieveCart(cart.id, "*items")
      const newLineIds =
        currentCart?.items
          ?.map((lineItem) => lineItem.id)
          .filter((lineId): lineId is string => Boolean(lineId && !beforeLineIds.has(lineId))) ??
        []

      for (const lineId of newLineIds) {
        if (!addedLineIds.includes(lineId)) {
          addedLineIds.push(lineId)
          beforeLineIds.add(lineId)
        }
      }
    }
  } catch (error) {
    for (const lineId of addedLineIds) {
      await sdk.store.cart.deleteLineItem(cart.id, lineId, {}, headers).catch(() => null)
    }
    throw error instanceof Error ? error : new Error("Could not add bundle to cart.")
  }

  return refreshCartAfterMutation(cart.id)
}

/**
 * Places an order for a cart. If no cart ID is provided, it will use the cart ID from the cookies.
 * @param cartId - optional - The ID of the cart to place an order for.
 * @returns The cart object if the order was successful, or null if not.
 */
export async function placeOrder(input?: string | {
  cartId?: string
  providerId?: string
  termsAccepted?: boolean
}) {
  const cartId = typeof input === "string" ? input : input?.cartId
  const selectedProviderId = typeof input === "string" ? undefined : input?.providerId
  const termsAccepted = typeof input === "string" ? true : input?.termsAccepted
  const id = cartId || (await getCartId())

  if (!id) {
    throw new Error("No existing cart found when placing an order")
  }
  assertSafeMedusaId(id, "Cart ID")
  if (!termsAccepted) {
    throw new Error("You must agree to the terms and conditions before placing the order.")
  }

  const headers = {
    ...(await getAuthHeaders()),
  }

  const refreshedCart = await calculateCartTaxes(id).catch(() => null)
  if (!refreshedCart) {
    throw new Error("Could not refresh checkout totals. Review your cart and try again.")
  }
  const providerId = selectedProviderId || activePaymentProviderId(refreshedCart)
  if (!providerId) {
    throw new Error("Select a payment method before placing the order.")
  }
  validatePaymentProviderId(providerId)
  await assertProviderEligibleForCart(refreshedCart, providerId)
  assertCheckoutReady(refreshedCart)
  await assertCheckoutFulfillmentReady(refreshedCart)

  const activeSession = activePaymentSession(refreshedCart)
  const sessionAmount = sessionAmountValue(activeSession)
  const shouldRefreshSession =
    !activeSession ||
    activeSession.provider_id !== providerId ||
    (sessionAmount !== null && sessionAmount !== Number(refreshedCart.total ?? 0))

  if (shouldRefreshSession) {
    await sdk.store.payment
      .initiatePaymentSession(refreshedCart, { provider_id: providerId }, {
        fields: "*payment_sessions",
      }, headers)
      .catch((error) => {
        throw safeCheckoutError(error, "Payment needs to be refreshed before placing the order.")
      })
  }

  const finalCart = await retrieveCart(id)
  if (!finalCart) {
    throw new Error("Checkout could not be refreshed. Please try again.")
  }
  assertCheckoutReady(finalCart)
  await assertCheckoutFulfillmentReady(finalCart)

  const cartRes = await sdk.store.cart
    .complete(id, {}, headers)
    .then(async (cartRes) => {
      await revalidateCacheTag("carts")
      return cartRes
    })
    .catch((error) => {
      throw safeCheckoutError(error, "Could not place your order. Review checkout details and try again.")
    })

  if (cartRes?.type === "order") {
    const countryCode =
      cartRes.order.shipping_address?.country_code?.toLowerCase()

    await revalidateCacheTag("orders")

    await setOrderConfirmationAccess(cartRes.order.id)
    await establishGuestSessionFromConfirmation(cartRes.order.id)
    removeCartId()
    redirect(localizedPath(`/${countryCode}/order/${cartRes?.order.id}/confirmed`))
  }

  return cartRes.cart
}

function validatePaymentProviderId(providerId: string | undefined) {
  if (!providerId || !/^pp_[A-Za-z0-9_-]+$/.test(providerId)) {
    throw new Error("Payment method is invalid.")
  }
}

async function assertProviderEligibleForCart(cart: HttpTypes.StoreCart, providerId: string) {
  if (!cart.region_id) {
    throw new Error("Payment region is not ready.")
  }
  const providers = await listCartPaymentMethods(cart.region_id)
  const eligible = providers?.some((provider) => provider.id === providerId)
  if (!eligible) {
    throw new Error("This payment method is not available for your delivery region.")
  }
}

function assertCheckoutReady(cart: HttpTypes.StoreCart) {
  if (!cart.items?.length) {
    throw new Error("Your cart is empty.")
  }
  if (validateEmail(cart.email ?? "")) {
    throw new Error("Enter a valid email address before placing the order.")
  }
  if (cart.currency_code?.toLowerCase() !== "lkr") {
    throw new Error("Checkout is currently available only in LKR.")
  }
  if (cart.shipping_address?.country_code?.toLowerCase() !== "lk") {
    throw new Error("Enter a Sri Lankan shipping address before placing the order.")
  }
  for (const field of ["first_name", "last_name", "address_1", "city", "phone"] as const) {
    if (!cart.shipping_address?.[field]) {
      throw new Error("Complete your shipping address before placing the order.")
    }
  }
  if (!cart.billing_address) {
    throw new Error("Billing address is required before placing the order.")
  }
  if (validateSriLankanPhone(cart.shipping_address?.phone ?? "")) {
    throw new Error("Enter a valid Sri Lankan phone number before placing the order.")
  }
  if (validateSriLankanPostalCode(cart.shipping_address?.postal_code ?? "")) {
    throw new Error("Enter a valid Sri Lankan postal code before placing the order.")
  }
  if (!cart.shipping_methods?.length) {
    throw new Error("Select a delivery method before placing the order.")
  }
  for (const [field, value] of Object.entries({
    subtotal: cart.subtotal,
    total: cart.total,
    tax_total: cart.tax_total,
    item_total: cart.item_total,
    shipping_total: cart.shipping_total,
    discount_total: cart.discount_total,
  })) {
    const amount = Number(value ?? 0)
    if (!Number.isFinite(amount) || amount < 0) {
      throw new Error(`${field.replace(/_/g, " ")} is unavailable. Refresh your cart and try again.`)
    }
  }
}

async function assertCheckoutFulfillmentReady(cart: HttpTypes.StoreCart) {
  const headers = {
    ...(await getAuthHeaders()),
  }
  const { shipping_options } = await sdk.client.fetch<{
    shipping_options: HttpTypes.StoreCartShippingOption[]
  }>("/store/shipping-options", {
    query: { cart_id: cart.id, fields: FULFILLMENT_OPTION_FIELDS },
    headers,
    cache: "no-store",
  })
  const plan = buildFulfillmentPlan(cart, shipping_options ?? [])
  if (!plan.isComplete) {
    const configurationError = plan.groups.find(
      (group) => group.configurationError
    )?.configurationError
    throw new Error(
      configurationError ||
        "Select a fulfillment method for every item group before placing the order."
    )
  }
}

function activePaymentSession(cart: HttpTypes.StoreCart) {
  return cart.payment_collection?.payment_sessions?.find(
    (session) => session.status === "pending"
  ) ?? cart.payment_collection?.payment_sessions?.[0]
}

function activePaymentProviderId(cart: HttpTypes.StoreCart) {
  return activePaymentSession(cart)?.provider_id
}

function sessionAmountValue(session: any) {
  for (const value of [session?.amount, session?.authorized_amount, session?.raw_amount]) {
    const amount = Number(value)
    if (Number.isFinite(amount)) return amount
  }
  return null
}

function safeCheckoutError(error: unknown, fallback: string) {
  const message = error instanceof Error ? error.message : String(error ?? "")
  if (
    /sql|database|stack|node_modules|secret|token|password|authorization|bearer|cookie|headers|signature|provider|internal|query/i.test(
      message
    )
  ) {
    return new Error(fallback)
  }
  return new Error(message.trim() || fallback)
}

/**
 * Updates the countrycode param and revalidates the regions cache
 * @param regionId
 * @param countryCode
 */
export async function updateRegion(countryCode: string, currentPath: string) {
  countryCode = getStoreCountryCode(countryCode)
  const cartId = await getCartId()
  const region = await getRegion(countryCode)

  if (!region) {
    throw new Error(`Region not found for country code: ${countryCode}`)
  }

  if (cartId) {
    const cart = await updateCart({ region_id: region.id })
    await calculateCartTaxesWhenReady(cart)
    await revalidateCacheTag("carts")
  }

  await revalidateCacheTag("regions")
  await revalidateCacheTag("products")

  redirect(localizedPath(`/${countryCode}${currentPath}`))
}

export async function listCartOptions() {
  const cartId = await getCartId()
  const headers = {
    ...(await getAuthHeaders()),
  }
  const next = {
    ...(await getCacheOptions("shippingOptions")),
  }

  return await sdk.client.fetch<{
    shipping_options: HttpTypes.StoreCartShippingOption[]
  }>("/store/shipping-options", {
    query: { cart_id: cartId, fields: FULFILLMENT_OPTION_FIELDS },
    next,
    headers,
    cache: "no-store",
  })
}
