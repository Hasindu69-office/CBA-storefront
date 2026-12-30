import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { checkoutDeliveryPhone, deliveryPhoneTarget } from "../delivery-phone"

const PROFILE = "+94711888844"
const OTHER = "+94112365478"
const address = (phone: string | null, isDefault = true): any => ({
  id: "cuaddr_1",
  address_1: "1 Main Street",
  city: "Colombo",
  phone,
  is_default_shipping: isDefault,
})
const customer = (...addresses: any[]): any => ({ phone: PROFILE, addresses })
const cart = (phone: string | null): any => ({
  id: "cart_1",
  shipping_address: { address_1: "2 Cart Road", city: "Kandy", phone },
})

describe("deliveryPhoneTarget", () => {
  it("targets the default shipping address before the cart", () => {
    assert.deepEqual(deliveryPhoneTarget(customer(address(OTHER)), cart(PROFILE)), {
      kind: "address",
      id: "cuaddr_1",
      phone: OTHER,
      summary: "1 Main Street, Colombo",
      followsProfile: false,
    })
  })

  it("targets the cart when there is no default shipping address", () => {
    const target = deliveryPhoneTarget(customer(address(PROFILE, false)), cart(OTHER))
    assert.equal(target?.kind, "cart")
    assert.equal(target?.id, "cart_1")
    assert.equal(target?.followsProfile, false)
  })

  it("follows the profile when the numbers match in any format or are missing", () => {
    assert.equal(deliveryPhoneTarget(customer(address("0711888844")), null)?.followsProfile, true)
    assert.equal(deliveryPhoneTarget(customer(address(null)), null)?.followsProfile, true)
  })

  it("has no target when checkout already uses the profile number", () => {
    assert.equal(deliveryPhoneTarget(customer(), null), null)
    assert.equal(deliveryPhoneTarget(customer(), cart(null)), null)
  })
})

describe("checkoutDeliveryPhone", () => {
  it("uses the default address, then the cart, then the profile", () => {
    assert.equal(checkoutDeliveryPhone(customer(address(OTHER)), cart(PROFILE)), OTHER)
    assert.equal(checkoutDeliveryPhone(customer(), cart(OTHER)), OTHER)
    assert.equal(checkoutDeliveryPhone(customer(), cart(null)), PROFILE)
    assert.equal(checkoutDeliveryPhone(null, cart(null)), "")
  })

  it("does not pair a default address with another address's cart phone", () => {
    assert.equal(checkoutDeliveryPhone(customer(address(null)), cart(OTHER)), PROFILE)
  })
})
