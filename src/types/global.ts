import { StorePrice } from "@medusajs/types"

export type FeaturedProduct = {
  id: string
  title: string
  handle: string
  thumbnail?: string
}

export type VariantPrice = {
  calculated_price_number: number
  calculated_price: string
  original_price_number: number | null
  original_price: string
  /**
   * Amount used for the KOKO "3 x" label: the price with only KOKO-eligible
   * catalog promotions applied. Falls back to `calculated_price_number`.
   */
  koko_price_number?: number
  currency_code: string
  price_type: string
  percentage_diff: string
}

export type StoreFreeShippingPrice = StorePrice & {
  target_reached: boolean
  target_remaining: number
  remaining_percentage: number
}
