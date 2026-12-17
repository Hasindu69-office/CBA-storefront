import assert from "node:assert/strict"
import test from "node:test"

import {
  applyCatalogOrderPercentagesToAmounts,
  applyCatalogPromotionsToAmounts,
  applyFixedMinorUnits,
  applyPercentageMinorUnits,
  normalizeCatalogFixedAmounts,
  normalizeCatalogPercentages,
} from "../catalog-promotion-price"
import { getPricesForVariant, getProductPrice } from "../get-product-price"

test("applies half-up minor unit percentage rounding", () => {
  assert.equal(applyPercentageMinorUnits(1000, 10), 900)
  assert.equal(applyPercentageMinorUnits(999, 10), 899)
  assert.equal(applyPercentageMinorUnits(1000, 0), 1000)
  assert.equal(applyPercentageMinorUnits(1000, 101), 1000)
})

test("applies fixed amount off without going below zero", () => {
  assert.equal(applyFixedMinorUnits(1000, 250), 750)
  assert.equal(applyFixedMinorUnits(100, 250), 0)
  assert.deepEqual(normalizeCatalogFixedAmounts([250, "100", 0, 1.5]), [
    250, 100,
  ])
})

test("normalizes catalog percentages and drops invalid values", () => {
  assert.deepEqual(
    normalizeCatalogPercentages([10, "5", 0, 101, Number.NaN, null]),
    [10, 5]
  )
  assert.deepEqual(normalizeCatalogPercentages(undefined), [])
})

test("stacks auto promo on sale prices for catalog display", () => {
  const result = applyCatalogOrderPercentagesToAmounts(
    {
      calculated_amount: 800,
      original_amount: 1000,
      currency_code: "lkr",
    },
    [10]
  )
  assert.equal(result.calculated_amount, 720)
  assert.equal(result.original_amount, 1000)
  assert.equal(result.has_discount, true)
  assert.equal(result.discount_percentage, 28)
})

test("applies fixed amount then percentage adjustments", () => {
  const result = applyCatalogPromotionsToAmounts(
    {
      calculated_amount: 1000,
      original_amount: null,
      currency_code: "lkr",
    },
    { percentages: [10], fixed_amounts: [100] }
  )
  // 1000 - 100 = 900; 900 * 0.9 = 810
  assert.equal(result.calculated_amount, 810)
  assert.equal(result.original_amount, 1000)
  assert.equal(result.has_discount, true)
})

test("shows auto promo cut-off on non-sale prices", () => {
  const result = applyCatalogOrderPercentagesToAmounts(
    {
      calculated_amount: 1000,
      original_amount: null,
      currency_code: "lkr",
    },
    [10]
  )
  assert.equal(result.calculated_amount, 900)
  assert.equal(result.original_amount, 1000)
  assert.equal(result.has_discount, true)
  assert.equal(result.discount_percentage, 10)
})

test("getPricesForVariant marks promo-adjusted prices as sale", () => {
  const price = getPricesForVariant(
    {
      calculated_price: {
        calculated_amount: 1000,
        original_amount: 1000,
        currency_code: "lkr",
        calculated_price: { price_list_type: "default" },
      },
    },
    { percentages: [10], fixed_amounts: [50] }
  )

  assert.ok(price)
  // 1000 - 50 = 950; 950 * 0.9 = 855
  assert.equal(price.calculated_price_number, 855)
  assert.equal(price.original_price_number, 1000)
  assert.equal(price.price_type, "sale")
})

test("getProductPrice applies catalog promotions to cheapest and variant prices", () => {
  const product = {
    id: "prod_1",
    variants: [
      {
        id: "variant_expensive",
        calculated_price: {
          calculated_amount: 2000,
          original_amount: 2000,
          currency_code: "lkr",
        },
      },
      {
        id: "variant_cheap",
        calculated_price: {
          calculated_amount: 1000,
          original_amount: 1000,
          currency_code: "lkr",
        },
      },
    ],
  } as any

  const { cheapestPrice, variantPrice } = getProductPrice({
    product,
    variantId: "variant_expensive",
    catalogPromotion: { percentages: [10], fixed_amounts: [100] },
  })

  // cheapest: 1000 - 100 = 900; 900 * 0.9 = 810
  assert.equal(cheapestPrice?.calculated_price_number, 810)
  // expensive: 2000 - 100 = 1900; 1900 * 0.9 = 1710
  assert.equal(variantPrice?.calculated_price_number, 1710)
})
