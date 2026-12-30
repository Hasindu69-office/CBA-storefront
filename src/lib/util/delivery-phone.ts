import type { HttpTypes } from "@medusajs/types"

import { normalizeSriLankanPhone } from "./storefront-form-validation"

type PhoneCustomer = Pick<HttpTypes.StoreCustomer, "phone"> & {
  addresses?: HttpTypes.StoreCustomerAddress[] | null
}
type PhoneCart = Pick<HttpTypes.StoreCart, "id" | "shipping_address">

export type DeliveryPhoneTarget = {
  kind: "address" | "cart"
  id: string
  phone: string | null
  summary: string
  /** The delivery number is missing or is still the profile number. */
  followsProfile: boolean
}

function defaultShippingAddress(customer: PhoneCustomer | null) {
  return customer?.addresses?.find((address) => address.is_default_shipping)
}

/**
 * The record checkout reads its delivery phone from: the default shipping
 * address or, without one, the address already saved on the active cart.
 */
export function deliveryPhoneTarget(
  customer: PhoneCustomer,
  cart: PhoneCart | null
): DeliveryPhoneTarget | null {
  const address = defaultShippingAddress(customer)
  const source = address ?? cart?.shipping_address
  if (!source) return null

  const phone = source.phone?.trim() || null
  // Without a phone on the cart, checkout already uses the profile number.
  if (!address && !phone) return null

  return {
    kind: address ? "address" : "cart",
    id: address ? address.id : cart!.id,
    phone,
    summary: [source.address_1, source.city].filter(Boolean).join(", "),
    followsProfile:
      !phone ||
      normalizeSriLankanPhone(phone) === normalizeSriLankanPhone(customer.phone),
  }
}

export function checkoutDeliveryPhone(
  customer: PhoneCustomer | null,
  cart: PhoneCart
) {
  const source = defaultShippingAddress(customer) ?? cart.shipping_address
  return source?.phone?.trim() || customer?.phone?.trim() || ""
}
