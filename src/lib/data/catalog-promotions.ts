"use server"

import { sdk } from "@lib/config"
import { PUBLIC_CACHE_TAGS, publicContentFetchOptions } from "./public-cache"

export type CatalogActivePromotions = {
  percentages: number[]
  fixed_amounts: number[]
  ends_at: string | null
}

type CatalogActivePromotionsResponse =
  | {
      success: true
      data: {
        percentages?: number[]
        fixed_amounts?: number[]
        ends_at?: string | null
      }
    }
  | {
      success: false
      error?: { message?: string }
    }

const EMPTY: CatalogActivePromotions = {
  percentages: [],
  fixed_amounts: [],
  ends_at: null,
}

/**
 * Active automatic catalog promotions for PDP/preview display.
 * Pass product_id so item-targeted fixed/% promos are included.
 * Fail soft: empty adjustments keep list/sale prices without fake discounts.
 */
export async function retrieveActiveCatalogPromotions(input?: {
  region_id?: string | null
  currency_code?: string | null
  country_code?: string | null
  sales_channel_id?: string | null
  product_id?: string | null
  category_ids?: string[] | null
}): Promise<CatalogActivePromotions> {
  try {
    const payload = await sdk.client.fetch<CatalogActivePromotionsResponse>(
      "/store/cba/v1/catalog-promotions/active",
      {
        method: "GET",
        ...publicContentFetchOptions([PUBLIC_CACHE_TAGS.catalogPromotions]),
        query: {
          region_id: input?.region_id || undefined,
          currency_code: input?.currency_code || undefined,
          country_code: input?.country_code || undefined,
          sales_channel_id: input?.sales_channel_id || undefined,
          product_id: input?.product_id || undefined,
          category_ids: input?.category_ids?.length
            ? input.category_ids.join(",")
            : undefined,
        },
      }
    )

    if (!payload.success) {
      return EMPTY
    }

    const percentages = Array.isArray(payload.data?.percentages)
      ? payload.data.percentages.filter(
          (value) =>
            typeof value === "number" &&
            Number.isFinite(value) &&
            value > 0 &&
            value <= 100
        )
      : []

    const fixedAmounts = Array.isArray(payload.data?.fixed_amounts)
      ? payload.data.fixed_amounts.filter(
          (value) =>
            typeof value === "number" &&
            Number.isInteger(value) &&
            value > 0
        )
      : []

    return {
      percentages,
      fixed_amounts: fixedAmounts,
      ends_at:
        typeof payload.data?.ends_at === "string" ? payload.data.ends_at : null,
    }
  } catch {
    return EMPTY
  }
}
