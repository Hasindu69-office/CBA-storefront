import assert from "node:assert/strict"
import { describe, it } from "node:test"

import {
  CART_CHECKOUT_PAYMENT_PROVIDER_KEY,
  DEFERRED_PAYMENT_PROMO_MESSAGE,
  DEFERRED_SHIPPING_PROMO_MESSAGE,
  PENDING_PAYMENT_PROMO_CODES_KEY,
  PENDING_SHIPPING_PROMO_CODES_KEY,
  buildPendingPaymentPromoMetadata,
  buildPendingPromoCodesMetadata,
  buildPendingShippingPromoMetadata,
  cartHasSelectedPaymentProvider,
  deferredPromotionSuccessMessage,
  listCustomerCouponCodes,
  listPendingPaymentPromoCodes,
  listPendingShippingPromoCodes,
  listVisiblePendingPaymentPromoCodes,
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

  it("reads and dedupes pending payment-gated codes from cart metadata", () => {
    assert.deepEqual(
      listPendingPaymentPromoCodes({
        [PENDING_PAYMENT_PROMO_CODES_KEY]: [
          " promogateway ",
          "PROMOGATEWAY",
          23,
        ],
      }),
      ["PROMOGATEWAY"]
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
    assert.deepEqual(
      listVisiblePendingPaymentPromoCodes(
        [{ code: "PROMOGATEWAY", is_automatic: false }],
        { [PENDING_PAYMENT_PROMO_CODES_KEY]: ["PROMOGATEWAY"] }
      ),
      []
    )
  })

  it("merges applied and pending codes for add/remove payloads", () => {
    const promotions = [{ code: "CBA3B_PERCENT10", is_automatic: false }]
    const metadata = {
      [PENDING_SHIPPING_PROMO_CODES_KEY]: ["CBA3B_FREE_SHIP"],
      [PENDING_PAYMENT_PROMO_CODES_KEY]: ["PROMOGATEWAY"],
    }

    assert.deepEqual(listCustomerCouponCodes(promotions, metadata), [
      "CBA3B_PERCENT10",
      "CBA3B_FREE_SHIP",
      "PROMOGATEWAY",
    ])
    assert.deepEqual(
      manualCodesWithNewCoupon(promotions, "SAVE10", metadata),
      ["CBA3B_PERCENT10", "CBA3B_FREE_SHIP", "PROMOGATEWAY", "SAVE10"]
    )
    assert.deepEqual(
      manualCodesWithoutCoupon(promotions, "PROMOGATEWAY", metadata),
      ["CBA3B_PERCENT10", "CBA3B_FREE_SHIP"]
    )
  })

  it("builds metadata that clears or sets pending shipping and payment promo codes", () => {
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
      buildPendingPaymentPromoMetadata(
        { keep: true, [PENDING_PAYMENT_PROMO_CODES_KEY]: ["OLD"] },
        ["promogateway"]
      ),
      {
        keep: true,
        [PENDING_PAYMENT_PROMO_CODES_KEY]: ["PROMOGATEWAY"],
      }
    )

    assert.deepEqual(
      buildPendingPromoCodesMetadata(
        {
          keep: true,
          [PENDING_SHIPPING_PROMO_CODES_KEY]: ["OLD_SHIP"],
          [PENDING_PAYMENT_PROMO_CODES_KEY]: ["OLD_PAY"],
        },
        ["cba3b_free_ship"],
        []
      ),
      {
        keep: true,
        [PENDING_SHIPPING_PROMO_CODES_KEY]: ["CBA3B_FREE_SHIP"],
        [PENDING_PAYMENT_PROMO_CODES_KEY]: null,
      }
    )
  })

  it("detects when a payment method is already selected", () => {
    assert.equal(cartHasSelectedPaymentProvider(null), false)
    assert.equal(
      cartHasSelectedPaymentProvider({
        metadata: { [CART_CHECKOUT_PAYMENT_PROVIDER_KEY]: "pp_koko_koko" },
      }),
      true
    )
    assert.equal(
      cartHasSelectedPaymentProvider({
        payment_collection: {
          payment_sessions: [
            { status: "pending", provider_id: "pp_webxpay_webxpay" },
          ],
        },
      }),
      true
    )
    assert.equal(
      cartHasSelectedPaymentProvider({
        payment_collection: {
          payment_sessions: [
            { status: "canceled", provider_id: "pp_webxpay_webxpay" },
          ],
        },
      }),
      false
    )
  })

  it("builds deferred success messages for shipping and payment", () => {
    assert.equal(
      deferredPromotionSuccessMessage({
        deferredShipping: true,
        deferredPayment: false,
      }),
      DEFERRED_SHIPPING_PROMO_MESSAGE
    )
    assert.equal(
      deferredPromotionSuccessMessage({
        deferredShipping: false,
        deferredPayment: true,
      }),
      DEFERRED_PAYMENT_PROMO_MESSAGE
    )
    assert.match(
      deferredPromotionSuccessMessage({
        deferredShipping: true,
        deferredPayment: true,
      }) ?? "",
      /delivery and payment/i
    )
    assert.equal(
      deferredPromotionSuccessMessage({
        deferredShipping: false,
        deferredPayment: false,
      }),
      null
    )
  })

  it("compares promotion code sets case-insensitively", () => {
    assert.equal(samePromotionCodeSet(["a", "b"], ["B", "A"]), true)
    assert.equal(samePromotionCodeSet(["a"], ["a", "b"]), false)
  })
})
