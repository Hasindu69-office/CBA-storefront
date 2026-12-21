import { HttpTypes } from "@medusajs/types"
import { applyCatalogPromotionsToAmounts } from "./catalog-promotion-price"
import { getPercentageDiff } from "./get-percentage-diff"
import { convertToLocale } from "./money"

export type CatalogPromotionPriceOptions = {
  percentages?: number[] | null
  fixed_amounts?: number[] | null
}

export const getPricesForVariant = (
  variant: any,
  catalogPromotion?: CatalogPromotionPriceOptions,
  kokoCatalogPromotion?: CatalogPromotionPriceOptions
) => {
  if (
    typeof variant?.calculated_price?.calculated_amount !== "number" ||
    !Number.isFinite(variant.calculated_price.calculated_amount) ||
    variant.calculated_price.calculated_amount < 0
  ) {
    return null
  }

  const currencyCode = variant.calculated_price.currency_code
  const adjusted = applyCatalogPromotionsToAmounts(
    {
      calculated_amount: variant.calculated_price.calculated_amount,
      original_amount:
        typeof variant.calculated_price.original_amount === "number"
          ? variant.calculated_price.original_amount
          : null,
      currency_code: currencyCode,
    },
    {
      percentages: catalogPromotion?.percentages ?? [],
      fixed_amounts: catalogPromotion?.fixed_amounts ?? [],
    }
  )

  const priceType = adjusted.has_discount
    ? "sale"
    : variant.calculated_price.calculated_price?.price_list_type

  // KOKO label amount: same stacking, but only with promotions that still apply
  // when paying with KOKO. Only set when the caller supplies KOKO adjustments.
  const kokoAdjusted = kokoCatalogPromotion
    ? applyCatalogPromotionsToAmounts(
        {
          calculated_amount: variant.calculated_price.calculated_amount,
          original_amount:
            typeof variant.calculated_price.original_amount === "number"
              ? variant.calculated_price.original_amount
              : null,
          currency_code: currencyCode,
        },
        {
          percentages: kokoCatalogPromotion.percentages ?? [],
          fixed_amounts: kokoCatalogPromotion.fixed_amounts ?? [],
        }
      )
    : null

  return {
    ...(kokoAdjusted
      ? { koko_price_number: kokoAdjusted.calculated_amount }
      : {}),
    calculated_price_number: adjusted.calculated_amount,
    calculated_price: convertToLocale({
      amount: adjusted.calculated_amount,
      currency_code: currencyCode,
    }),
    original_price_number: adjusted.original_amount,
    original_price:
      adjusted.original_amount === null
        ? convertToLocale({
            amount: adjusted.calculated_amount,
            currency_code: currencyCode,
          })
        : convertToLocale({
            amount: adjusted.original_amount,
            currency_code: currencyCode,
          }),
    currency_code: currencyCode,
    price_type: priceType,
    percentage_diff: getPercentageDiff(
      adjusted.original_amount ?? adjusted.calculated_amount,
      adjusted.calculated_amount
    ),
  }
}

export function getProductPrice({
  product,
  variantId,
  catalogPromotion,
  kokoCatalogPromotion,
}: {
  product: HttpTypes.StoreProduct
  variantId?: string
  catalogPromotion?: CatalogPromotionPriceOptions
  /** Promotions that still apply when paying with KOKO (see koko block of the catalog promotions API). */
  kokoCatalogPromotion?: CatalogPromotionPriceOptions
}) {
  if (!product || !product.id) {
    throw new Error("No product provided")
  }

  const cheapestPrice = () => {
    if (!product || !product.variants?.length) {
      return null
    }

    const priced = product.variants
      .map((variant: any) => ({
        variant,
        price: getPricesForVariant(
          variant,
          catalogPromotion,
          kokoCatalogPromotion
        ),
      }))
      .filter(
        (entry) =>
          entry.price &&
          typeof entry.price.calculated_price_number === "number"
      )
      .sort((a, b) => {
        return (
          (a.price!.calculated_price_number as number) -
          (b.price!.calculated_price_number as number)
        )
      })[0]

    return priced?.price ?? null
  }

  const variantPrice = () => {
    if (!product || !variantId) {
      return null
    }

    const variant: any = product.variants?.find(
      (v) => v.id === variantId || v.sku === variantId
    )

    if (!variant) {
      return null
    }

    return getPricesForVariant(variant, catalogPromotion, kokoCatalogPromotion)
  }

  return {
    product,
    cheapestPrice: cheapestPrice(),
    variantPrice: variantPrice(),
  }
}
