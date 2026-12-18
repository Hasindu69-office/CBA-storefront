import { normalizePromotionCode } from "@lib/util/promotions"

export const PENDING_SHIPPING_PROMO_CODES_KEY =
  "cba_pending_shipping_promo_codes" as const

export const PENDING_PAYMENT_PROMO_CODES_KEY =
  "cba_pending_payment_promo_codes" as const

export const CART_CHECKOUT_PAYMENT_PROVIDER_KEY =
  "cba_checkout_payment_provider_id" as const

export const DEFERRED_SHIPPING_PROMO_MESSAGE =
  "Coupon saved. Free shipping applies after you choose a delivery method."

export const DEFERRED_PAYMENT_PROMO_MESSAGE =
  "Coupon saved. It applies after you choose a payment method."

type PromotionLike = {
  code?: string | null
  is_automatic?: boolean | null
}

type CartMetadataLike = Record<string, unknown> | null | undefined

type PaymentSessionLike = {
  status?: string | null
  provider_id?: string | null
}

/** Manual (customer-entered) promotion codes currently on the cart. */
export function listManualPromotionCodes(
  promotions: PromotionLike[] | null | undefined
) {
  return (
    promotions
      ?.filter((promotion) => !promotion.is_automatic)
      .map((promotion) => promotion.code)
      .filter((code): code is string => Boolean(code))
      .map(normalizePromotionCode) ?? []
  )
}

/** All promotion codes on the cart, including automatic store offers. */
export function listAllPromotionCodes(
  promotions: PromotionLike[] | null | undefined
) {
  return (
    promotions
      ?.map((promotion) => promotion.code)
      .filter((code): code is string => Boolean(code))
      .map(normalizePromotionCode) ?? []
  )
}

function listPendingPromoCodesFromMetadata(
  metadata: CartMetadataLike,
  key: string
) {
  const raw = metadata?.[key]
  if (!Array.isArray(raw)) {
    return [] as string[]
  }

  const codes: string[] = []
  const seen = new Set<string>()
  for (const value of raw) {
    if (typeof value !== "string" || !value.trim()) {
      continue
    }
    const normalized = normalizePromotionCode(value)
    if (!normalized || seen.has(normalized)) {
      continue
    }
    seen.add(normalized)
    codes.push(normalized)
  }
  return codes
}

/** Free-shipping codes saved on the cart before a shipping method exists. */
export function listPendingShippingPromoCodes(metadata: CartMetadataLike) {
  return listPendingPromoCodesFromMetadata(
    metadata,
    PENDING_SHIPPING_PROMO_CODES_KEY
  )
}

/** Payment-gated codes saved before a payment method is selected. */
export function listPendingPaymentPromoCodes(metadata: CartMetadataLike) {
  return listPendingPromoCodesFromMetadata(
    metadata,
    PENDING_PAYMENT_PROMO_CODES_KEY
  )
}

/**
 * Pending free-shipping codes that are not already applied on the cart.
 * Hides stale metadata after a code has successfully attached.
 */
export function listVisiblePendingShippingPromoCodes(
  promotions: PromotionLike[] | null | undefined,
  metadata: CartMetadataLike
) {
  const applied = new Set(listManualPromotionCodes(promotions))
  return listPendingShippingPromoCodes(metadata).filter(
    (code) => !applied.has(code)
  )
}

/**
 * Pending payment-gated codes that are not already applied on the cart.
 */
export function listVisiblePendingPaymentPromoCodes(
  promotions: PromotionLike[] | null | undefined,
  metadata: CartMetadataLike
) {
  const applied = new Set(listManualPromotionCodes(promotions))
  return listPendingPaymentPromoCodes(metadata).filter(
    (code) => !applied.has(code)
  )
}

/**
 * Customer-visible coupon codes: applied manual promotions plus deferred
 * free-shipping and payment-gated codes.
 */
export function listCustomerCouponCodes(
  promotions: PromotionLike[] | null | undefined,
  metadata: CartMetadataLike
) {
  const seen = new Set<string>()
  const codes: string[] = []
  for (const code of [
    ...listManualPromotionCodes(promotions),
    ...listPendingShippingPromoCodes(metadata),
    ...listPendingPaymentPromoCodes(metadata),
  ]) {
    if (seen.has(code)) {
      continue
    }
    seen.add(code)
    codes.push(code)
  }
  return codes
}

/** Codes used for duplicate checks in coupon forms (manual + pending + auto). */
export function listAllCustomerPromotionCodes(
  promotions: PromotionLike[] | null | undefined,
  metadata: CartMetadataLike
) {
  const seen = new Set<string>()
  const codes: string[] = []
  for (const code of [
    ...listAllPromotionCodes(promotions),
    ...listPendingShippingPromoCodes(metadata),
    ...listPendingPaymentPromoCodes(metadata),
  ]) {
    if (seen.has(code)) {
      continue
    }
    seen.add(code)
    codes.push(code)
  }
  return codes
}

/** Payload for `applyPromotions()` when adding one manual coupon. */
export function manualCodesWithNewCoupon(
  promotions: PromotionLike[] | null | undefined,
  newCode: string,
  metadata?: CartMetadataLike
) {
  const normalizedNewCode = normalizePromotionCode(newCode)
  const codes = listCustomerCouponCodes(promotions, metadata)

  if (codes.includes(normalizedNewCode)) {
    return codes
  }

  return [...codes, normalizedNewCode]
}

/** Payload for `applyPromotions()` when removing one manual coupon. */
export function manualCodesWithoutCoupon(
  promotions: PromotionLike[] | null | undefined,
  removedCode: string,
  metadata?: CartMetadataLike
) {
  const normalizedRemovedCode = normalizePromotionCode(removedCode)
  return listCustomerCouponCodes(promotions, metadata).filter(
    (code) => code !== normalizedRemovedCode
  )
}

export function hasAutomaticPromotions(
  promotions: PromotionLike[] | null | undefined
) {
  return promotions?.some((promotion) => promotion.is_automatic) ?? false
}

export function buildPendingShippingPromoMetadata(
  metadata: CartMetadataLike,
  pendingCodes: string[]
) {
  return buildPendingPromoMetadata(
    metadata,
    PENDING_SHIPPING_PROMO_CODES_KEY,
    pendingCodes
  )
}

export function buildPendingPaymentPromoMetadata(
  metadata: CartMetadataLike,
  pendingCodes: string[]
) {
  return buildPendingPromoMetadata(
    metadata,
    PENDING_PAYMENT_PROMO_CODES_KEY,
    pendingCodes
  )
}

/** Merge shipping + payment pending metadata updates into one cart payload. */
export function buildPendingPromoCodesMetadata(
  metadata: CartMetadataLike,
  pendingShippingCodes: string[],
  pendingPaymentCodes: string[]
) {
  return buildPendingPaymentPromoMetadata(
    buildPendingShippingPromoMetadata(metadata, pendingShippingCodes),
    pendingPaymentCodes
  )
}

function buildPendingPromoMetadata(
  metadata: CartMetadataLike,
  key: string,
  pendingCodes: string[]
) {
  const nextMetadata: Record<string, unknown> = {
    ...(metadata && typeof metadata === "object" ? metadata : {}),
  }
  const normalized = listPendingPromoCodesFromMetadata(
    { [key]: pendingCodes },
    key
  )

  // Medusa merges cart metadata. Omitting a key keeps the old value — use null to clear.
  if (normalized.length === 0) {
    nextMetadata[key] = null
  } else {
    nextMetadata[key] = normalized
  }

  return nextMetadata
}

/**
 * True when checkout already has an intended or pending payment provider.
 * Used to decide whether payment-gated coupons should defer or fail.
 */
export function cartHasSelectedPaymentProvider(cart: {
  metadata?: CartMetadataLike
  payment_collection?: {
    payment_sessions?: PaymentSessionLike[] | null
  } | null
} | null | undefined) {
  if (!cart) {
    return false
  }
  const meta = cart.metadata?.[CART_CHECKOUT_PAYMENT_PROVIDER_KEY]
  if (typeof meta === "string" && meta.trim()) {
    return true
  }
  const sessions = cart.payment_collection?.payment_sessions
  if (!Array.isArray(sessions)) {
    return false
  }
  return sessions.some(
    (session) =>
      String(session?.status ?? "") === "pending" &&
      Boolean(String(session?.provider_id ?? "").trim())
  )
}

export function deferredPromotionSuccessMessage(input: {
  deferredShipping: boolean
  deferredPayment: boolean
}) {
  if (input.deferredPayment && input.deferredShipping) {
    return "Coupon saved. It applies after you choose delivery and payment."
  }
  if (input.deferredPayment) {
    return DEFERRED_PAYMENT_PROMO_MESSAGE
  }
  if (input.deferredShipping) {
    return DEFERRED_SHIPPING_PROMO_MESSAGE
  }
  return null
}

export function samePromotionCodeSet(left: string[], right: string[]) {
  if (left.length !== right.length) {
    return false
  }
  const rightSet = new Set(right.map(normalizePromotionCode))
  return left.every((code) => rightSet.has(normalizePromotionCode(code)))
}
