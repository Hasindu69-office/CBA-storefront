import assert from "node:assert/strict"
import { describe, it } from "node:test"

import {
  PENDING_SHIPPING_PROMO_CODES_KEY,
  buildPendingShippingPromoMetadata,
  listCustomerCouponCodes,
  listPendingShippingPromoCodes,
  listVisiblePendingShippingPromoCodes,
  manualCodesWithNewCoupon,
  manualCodesWithoutCoupon,
  samePromotionCodeSet,
} from "../coupon-promotions"

describe("coupon promotion helpers", () => {
  it("reads and dedupes pending free-shipping codes from cart metadata", () => {
    assert.deepEqual(
      listPendingShippingPromoCodes({
        [PENDING_SHIPPING_PROMO_CODES_KEY]: [
          " cba3b_free_ship ",
          "CBA3B_FREE_SHIP",
          12,
        ],
      }),
      ["CBA3B_FREE_SHIP"]
    )
  })

  it("hides pending codes that are already applied on the cart", () => {
    assert.deepEqual(
      listVisiblePendingShippingPromoCodes(
        [{ code: "CBA3B_FREE_SHIP", is_automatic: false }],
        { [PENDING_SHIPPING_PROMO_CODES_KEY]: ["CBA3B_FREE_SHIP"] }
      ),
      []
    )
  })

  it("merges applied and pending codes for add/remove payloads", () => {
    const promotions = [{ code: "CBA3B_PERCENT10", is_automatic: false }]
    const metadata = {
      [PENDING_SHIPPING_PROMO_CODES_KEY]: ["CBA3B_FREE_SHIP"],
    }

    assert.deepEqual(listCustomerCouponCodes(promotions, metadata), [
      "CBA3B_PERCENT10",
      "CBA3B_FREE_SHIP",
    ])
    assert.deepEqual(
      manualCodesWithNewCoupon(promotions, "SAVE10", metadata),
      ["CBA3B_PERCENT10", "CBA3B_FREE_SHIP", "SAVE10"]
    )
    assert.deepEqual(
      manualCodesWithoutCoupon(promotions, "CBA3B_FREE_SHIP", metadata),
      ["CBA3B_PERCENT10"]
    )
  })

  it("builds metadata that clears or sets pending shipping promo codes", () => {
    assert.deepEqual(
      buildPendingShippingPromoMetadata(
        { keep: true, [PENDING_SHIPPING_PROMO_CODES_KEY]: ["OLD"] },
        ["cba3b_free_ship"]
      ),
      {
        keep: true,
        [PENDING_SHIPPING_PROMO_CODES_KEY]: ["CBA3B_FREE_SHIP"],
      }
    )

    assert.deepEqual(
      buildPendingShippingPromoMetadata(
        { keep: true, [PENDING_SHIPPING_PROMO_CODES_KEY]: ["OLD"] },
        []
      ),
      {
        keep: true,
        [PENDING_SHIPPING_PROMO_CODES_KEY]: null,
      }
    )
  })

  it("compares promotion code sets case-insensitively", () => {
    assert.equal(samePromotionCodeSet(["a", "b"], ["B", "A"]), true)
    assert.equal(samePromotionCodeSet(["a"], ["a", "b"]), false)
  })
})
