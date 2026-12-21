import { retrieveActiveCatalogPromotions } from "@lib/data/catalog-promotions"
import { getProductDetail, getProductReviews } from "@lib/data/product-detail"
import {
  listAccessoryCompanionCards,
  listCrossSellCompanionCards,
  listRelatedProductCards,
  listUpSellCompanionCards,
} from "@lib/data/product-relationship-cards"
import {
  retrieveKokoCheckoutBranding,
  retrieveKokoPaymentAvailability,
} from "@lib/data/koko-branding"
import { retrieveWishlistedProductIds } from "@lib/data/wishlist"
import { retrieveCustomer } from "@lib/data/customer"
import { listCustomerReviews, listReviewEligibility } from "@lib/data/reviews"
import CbaProductDetail from "@modules/products/templates/cba-product-detail"
import { WishlistProductProvider } from "@modules/wishlist/components/wishlist-product-button"
import { notFound } from "next/navigation"
import { HttpTypes } from "@medusajs/types"

type ProductTemplateProps = {
  product: HttpTypes.StoreProduct
  region: HttpTypes.StoreRegion
  countryCode: string
  images: HttpTypes.StoreProductImage[]
  selectedVariantId?: string
}

export default async function ProductTemplate({
  product,
  region,
  countryCode,
  images,
  selectedVariantId,
}: ProductTemplateProps) {
  if (!product || !product.id) {
    return notFound()
  }

  const [
    detail,
    reviews,
    wishlistedProductIds,
    kokoBranding,
    kokoAvailable,
    customer,
    reviewEligibility,
    customerReviews,
    catalogPromotions,
  ] = await Promise.all([
    getProductDetail(product.id, selectedVariantId),
    getProductReviews(product.id, { limit: 5 }),
    retrieveWishlistedProductIds({
      country_code: countryCode,
      currency_code: "lkr",
    }),
    retrieveKokoCheckoutBranding(),
    retrieveKokoPaymentAvailability(region.id),
    retrieveCustomer().catch(() => null),
    listReviewEligibility({ product_id: product.id, limit: 1 }),
    listCustomerReviews({ limit: 100 }),
    retrieveActiveCatalogPromotions({
      region_id: region.id,
      currency_code: region.currency_code,
      country_code: countryCode,
      product_id: product.id,
      category_ids:
        product.categories?.map((category) => category.id).filter(Boolean) ??
        [],
    }),
  ])

  const [crossSellProducts, accessoryProducts, upSellProducts, relatedProducts] =
    await Promise.all([
      listCrossSellCompanionCards(detail),
      listAccessoryCompanionCards(detail),
      listUpSellCompanionCards(detail),
      listRelatedProductCards(product.id, detail, {
        countryCode,
        categoryIds:
          product.categories?.map((category) => category.id).filter(Boolean) ?? [],
      }),
    ])

  return (
    <WishlistProductProvider initialProductIds={wishlistedProductIds}>
      <CbaProductDetail
        product={product}
        countryCode={countryCode}
        images={images}
        detail={detail}
        reviews={reviews}
        crossSellProducts={crossSellProducts}
        accessoryProducts={accessoryProducts}
        upSellProducts={upSellProducts}
        relatedProducts={relatedProducts}
        kokoBranding={kokoBranding}
        kokoAvailable={kokoAvailable}
        selectedVariantId={selectedVariantId}
        reviewPurchase={reviewEligibility.purchases?.[0] ?? null}
        customerReview={customerReviews.reviews?.find((review) => review.product_id === product.id) ?? null}
        signedIn={Boolean(customer)}
        catalogPromotionPercentages={catalogPromotions.percentages}
        catalogPromotionFixedAmounts={catalogPromotions.fixed_amounts}
        kokoCatalogPromotion={catalogPromotions.koko}
      />
    </WishlistProductProvider>
  )
}
