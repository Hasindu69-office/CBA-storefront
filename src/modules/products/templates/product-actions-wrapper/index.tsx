import { retrieveActiveCatalogPromotions } from "@lib/data/catalog-promotions"
import { listProducts } from "@lib/data/products"
import { HttpTypes } from "@medusajs/types"
import ProductActions from "@modules/products/components/product-actions"

/**
 * Fetches real time pricing for a product and renders the product actions component.
 */
export default async function ProductActionsWrapper({
  id,
  region,
}: {
  id: string
  region: HttpTypes.StoreRegion
}) {
  const [product, catalogPromotions] = await Promise.all([
    listProducts({
      queryParams: { id: [id] },
      regionId: region.id,
    }).then(({ response }) => response.products[0]),
    retrieveActiveCatalogPromotions({
      region_id: region.id,
      currency_code: region.currency_code,
      product_id: id,
    }),
  ])

  if (!product) {
    return null
  }

  return (
    <ProductActions
      product={product}
      region={region}
      catalogPromotionPercentages={catalogPromotions.percentages}
      catalogPromotionFixedAmounts={catalogPromotions.fixed_amounts}
    />
  )
}
