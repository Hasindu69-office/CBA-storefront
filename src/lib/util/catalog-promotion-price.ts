/**
 * Display-only helpers mirroring backend catalog-promotions stacking/rounding.
 * Storefront cannot import backend modules, so this stays in sync via unit tests.
 */

export type CatalogPromotionPriceInput = {
  calculated_amount: number
  original_amount: number | null
  currency_code: string
}

export type CatalogPromotionPriceResult = CatalogPromotionPriceInput & {
  has_discount: boolean
  discount_percentage: number | null
}

export type CatalogPromotionAdjustments = {
  percentages?: unknown
  fixed_amounts?: unknown
}

/** Half-up integer minor units: round((amount * (100 - p)) / 100) */
export function applyPercentageMinorUnits(amount: number, percentage: number) {
  if (!Number.isInteger(amount) || amount < 0) {
    return amount
  }
  if (!Number.isFinite(percentage) || percentage <= 0 || percentage > 100) {
    return amount
  }
  return Math.round((amount * (100 - percentage)) / 100)
}

export function applyFixedMinorUnits(amount: number, fixedAmount: number) {
  if (!Number.isInteger(amount) || amount < 0) {
    return amount
  }
  if (!Number.isInteger(fixedAmount) || fixedAmount <= 0) {
    return amount
  }
  return Math.max(0, amount - fixedAmount)
}

export function normalizeCatalogPercentages(percentages: unknown): number[] {
  if (!Array.isArray(percentages)) {
    return []
  }
  const result: number[] = []
  for (const value of percentages) {
    const numeric =
      typeof value === "number"
        ? value
        : typeof value === "string"
          ? Number(value)
          : NaN
    if (Number.isFinite(numeric) && numeric > 0 && numeric <= 100) {
      result.push(numeric)
    }
  }
  return result
}

export function normalizeCatalogFixedAmounts(amounts: unknown): number[] {
  if (!Array.isArray(amounts)) {
    return []
  }
  const result: number[] = []
  for (const value of amounts) {
    const numeric =
      typeof value === "number"
        ? value
        : typeof value === "string"
          ? Number(value)
          : NaN
    if (Number.isFinite(numeric) && Number.isInteger(numeric) && numeric > 0) {
      result.push(numeric)
    }
  }
  return result
}

export function applyCatalogPromotionsToAmounts(
  price: CatalogPromotionPriceInput,
  adjustments: CatalogPromotionAdjustments | unknown
): CatalogPromotionPriceResult {
  const payload =
    adjustments && typeof adjustments === "object"
      ? (adjustments as CatalogPromotionAdjustments)
      : {}

  // Backward compatible: callers may still pass a bare percentages array.
  const percentages = Array.isArray(adjustments)
    ? normalizeCatalogPercentages(adjustments)
    : normalizeCatalogPercentages(payload.percentages).sort((a, b) => b - a)
  const fixedAmounts = Array.isArray(adjustments)
    ? []
    : normalizeCatalogFixedAmounts(payload.fixed_amounts).sort((a, b) => b - a)

  const prePromoCalculated = price.calculated_amount

  if (
    !Number.isFinite(prePromoCalculated) ||
    prePromoCalculated < 0 ||
    (!percentages.length && !fixedAmounts.length)
  ) {
    return unchangedResult(price, prePromoCalculated)
  }

  let next = prePromoCalculated
  for (const amount of fixedAmounts) {
    next = applyFixedMinorUnits(next, amount)
  }
  for (const percentage of percentages) {
    next = applyPercentageMinorUnits(next, percentage)
  }

  if (next >= prePromoCalculated) {
    return unchangedResult(price, prePromoCalculated)
  }

  const listOriginal =
    price.original_amount !== null && price.original_amount > prePromoCalculated
      ? price.original_amount
      : prePromoCalculated

  return {
    currency_code: price.currency_code,
    calculated_amount: next,
    original_amount: listOriginal,
    has_discount: true,
    discount_percentage: discountPercentage(listOriginal, next),
  }
}

/** @deprecated Prefer applyCatalogPromotionsToAmounts */
export function applyCatalogOrderPercentagesToAmounts(
  price: CatalogPromotionPriceInput,
  percentages: unknown
): CatalogPromotionPriceResult {
  return applyCatalogPromotionsToAmounts(price, { percentages })
}

function unchangedResult(
  price: CatalogPromotionPriceInput,
  prePromoCalculated: number
): CatalogPromotionPriceResult {
  const hasDiscount =
    price.original_amount !== null &&
    price.original_amount > prePromoCalculated
  return {
    ...price,
    has_discount: hasDiscount,
    discount_percentage: hasDiscount
      ? discountPercentage(price.original_amount, prePromoCalculated)
      : null,
  }
}

function discountPercentage(
  originalAmount: number | null,
  calculatedAmount: number | null
) {
  if (
    originalAmount === null ||
    calculatedAmount === null ||
    originalAmount <= 0 ||
    calculatedAmount >= originalAmount
  ) {
    return null
  }

  return Math.min(
    100,
    Math.max(
      0,
      Math.round(((originalAmount - calculatedAmount) * 100) / originalAmount)
    )
  )
}
