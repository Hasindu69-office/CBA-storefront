import type { VariantPrice } from "types/global"

/**
 * Amount the KOKO "3 x" label should be split from. Promotions whose Payment
 * Method rule excludes KOKO are not applied, so callers pass the KOKO-specific
 * amount when the API provides one and fall back to the regular price.
 */
export function kokoBaseAmount(
  calculatedAmount: number | null | undefined,
  kokoAmount: number | null | undefined
): number | null | undefined {
  return typeof kokoAmount === "number" &&
    Number.isFinite(kokoAmount) &&
    kokoAmount >= 0
    ? kokoAmount
    : calculatedAmount
}

export function kokoInstallmentLabel(price: VariantPrice | null | undefined) {
  if (!price || String(price.currency_code ?? "").toLowerCase() !== "lkr") {
    return null
  }
  const amount = Number(price.calculated_price_number)
  if (!Number.isFinite(amount) || amount <= 0) {
    return null
  }
  const installment = Math.ceil(amount / 3)
  return `Rs. ${installment.toLocaleString("en-US")}`
}

export function kokoInstallmentLabelFromAmount(
  amount: number | null | undefined,
  currencyCode: string | null | undefined
) {
  if (String(currencyCode ?? "").toLowerCase() !== "lkr") return null
  const value = Number(amount)
  if (!Number.isFinite(value) || value <= 0) return null
  const installment = Math.ceil(value / 3)
  return `Rs. ${installment.toLocaleString("en-US")}`
}

export function kokoInstallmentCardLabelFromAmount(
  amount: number | null | undefined,
  currencyCode: string | null | undefined
) {
  if (String(currencyCode ?? "").toLowerCase() !== "lkr") return null
  const value = Number(amount)
  if (!Number.isFinite(value) || value <= 0) return null
  const installment = value / 3
  return `LKR ${installment.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`
}
