import { notFound } from "next/navigation"
import { Suspense } from "react"

import { listStoreBrands } from "@lib/data/brands"
import { listCategories } from "@lib/data/categories"
import type { FeaturedProductCard } from "@lib/data/featured-products"
import {
  retrieveKokoCheckoutBranding,
  retrieveKokoPaymentAvailability,
} from "@lib/data/koko-branding"
import { listProducts } from "@lib/data/products"
import { getRegion } from "@lib/data/regions"
import { listShopPageContent } from "@lib/data/shop-banner"
import {
  listStoreSearchFacets,
  parseStoreFilters,
  parseStoreMultiSelectParam,
  parseStorePage,
  parseStorePriceBound,
  parseStoreSearchSort,
  StoreSearchSort,
} from "@lib/data/store-search"
import { listProductCardsByIds } from "@lib/data/tabbed-sale-products"
import { retrieveWishlistedProductIds } from "@lib/data/wishlist"
import { HttpTypes } from "@medusajs/types"
import LocalizedClientLink from "@modules/common/components/localized-client-link"
import BestSellingProductCard from "@modules/home/components/best-selling-products/best-selling-product-card"
import SkeletonProductGrid from "@modules/skeletons/templates/skeleton-product-grid"
import ShopFilterPanel, {
  ShopSortSelect,
  StoreMobileFilterDrawer,
} from "@modules/store/components/shop-filter-panel"
import { Pagination } from "@modules/store/components/pagination"
import { WishlistProductProvider } from "@modules/wishlist/components/wishlist-product-button"

const PRODUCT_LIMIT = 20
const COLLECTION_FETCH_LIMIT = 100

export default async function CollectionTemplate({
  collection,
  sortBy,
  page,
  query,
  category,
  brand,
  minPrice,
  maxPrice,
  priceRange,
  filters,
  countryCode,
}: {
  collection: HttpTypes.StoreCollection
  sortBy?: string
  page?: string
  query?: string
  category?: string | string[]
  brand?: string | string[]
  minPrice?: string
  maxPrice?: string
  priceRange?: string
  filters?: string
  countryCode: string
}) {
  if (!collection || !countryCode) notFound()

  const pageNumber = parseStorePage(page)
  const sort = parseStoreSearchSort(sortBy)
  const selectedCategories = parseStoreMultiSelectParam(category)
  const selectedBrands = parseStoreMultiSelectParam(brand)
  const selectedFilters = parseStoreFilters(filters)
  const selectedMinPrice = parseStorePriceBound(minPrice)
  const selectedMaxPrice = parseStorePriceBound(maxPrice)

  const productLoadPromise = loadCollectionProductCards({
    collectionId: collection.id,
    sort,
    page: pageNumber,
    countryCode,
  })
    .then((data) => ({ data, error: null as string | null }))
    .catch((error) => ({
      data: null,
      error:
        error instanceof Error
          ? error.message
          : "Products could not be loaded.",
    }))

  const [
    shopContent,
    categories,
    brands,
    facets,
    productLoad,
    wishlistedProductIds,
  ] = await Promise.all([
    listShopPageContent(),
    listCategories().catch(() => []),
    listStoreBrands().catch(() => []),
    listStoreSearchFacets({
      q: query,
      category: selectedCategories,
      brand: selectedBrands,
    }).catch(() => []),
    productLoadPromise,
    retrieveWishlistedProductIds({
      country_code: countryCode,
      currency_code: "lkr",
    }),
  ])

  const banner = shopContent.banner
  const resultCount = productLoad.data?.count ?? 0
  const selectedPriceRangeMax = parseStorePriceBound(priceRange)
  const priceRangeMax = Math.max(
    selectedPriceRangeMax ?? 0,
    roundPriceRangeMax(
      maxCardPrice(productLoad.data?.products ?? [])
    ),
    selectedMaxPrice ?? 0
  )
  const start = resultCount ? (pageNumber - 1) * PRODUCT_LIMIT + 1 : 0
  const end = Math.min(pageNumber * PRODUCT_LIMIT, resultCount)

  return (
    <main className="bg-white pb-14" data-testid="collection-container">
      <div className="content-container pt-8">
        {banner && (
          <section
            className="relative min-h-[214px] overflow-hidden rounded-[8px] bg-[#fbfbfb] bg-cover bg-center px-8 py-7 shadow-[0_18px_50px_rgba(0,0,0,0.06)] small:px-11 small:py-9"
            style={{ backgroundImage: `url("${banner.backgroundImageUrl}")` }}
            aria-label={collection.title}
          >
            <nav
              aria-label="Breadcrumb"
              className="flex flex-wrap items-center gap-3 text-[13px] font-medium leading-5 text-[#1f1f22]"
            >
              <LocalizedClientLink
                href="/"
                className="transition-colors hover:text-brand"
              >
                Home
              </LocalizedClientLink>
              <span className="text-[#a1a1aa]">/</span>
              <LocalizedClientLink
                href="/store"
                className="transition-colors hover:text-brand"
              >
                {banner.breadcrumbLabel}
              </LocalizedClientLink>
              <span className="text-[#a1a1aa]">/</span>
              <span className="font-bold">{collection.title}</span>
            </nav>

            <div className="mt-8 max-w-[430px]">
              <h1
                data-testid="collection-page-title"
                className="text-[30px] font-bold leading-[38px] tracking-normal text-black small:text-[34px]"
              >
                {collection.title}
              </h1>
              <p className="mt-2 text-[15px] leading-6 text-[#18181b]">
                {banner.subtitle}
              </p>
            </div>
          </section>
        )}

        <div
          className={`${banner ? "mt-8" : "mt-0"} flex flex-col gap-6 small:flex-row small:items-start`}
        >
          <div className="hidden small:block">
            <ShopFilterPanel
              categories={categories.filter((item) => !item.parent_category)}
              brands={brands}
              facets={facets}
              selectedCategory={selectedCategories}
              selectedBrand={selectedBrands}
              selectedMinPrice={selectedMinPrice}
              selectedMaxPrice={selectedMaxPrice}
              priceRangeMax={priceRangeMax}
              selectedFilters={selectedFilters}
              sidebarPromo={shopContent.sidebarPromo}
              exitPath="/store"
              navigationPathname="/store"
            />
          </div>

          <section className="min-w-0 flex-1">
            <StoreMobileFilterDrawer
              categories={categories.filter((item) => !item.parent_category)}
              brands={brands}
              facets={facets}
              selectedCategory={selectedCategories}
              selectedBrand={selectedBrands}
              selectedMinPrice={selectedMinPrice}
              selectedMaxPrice={selectedMaxPrice}
              priceRangeMax={priceRangeMax}
              selectedFilters={selectedFilters}
              resultCount={resultCount}
              exitPath="/store"
              navigationPathname="/store"
            />

            <div className="mb-6 flex flex-col gap-4 small:flex-row small:items-center small:justify-between">
              <p className="text-[15px] leading-6 text-[#6f6f76]">
                <span className="font-bold text-black">
                  {start} - {end}
                </span>{" "}
                of {resultCount} results
              </p>
              <ShopSortSelect sortBy={sort as StoreSearchSort} />
            </div>

            <Suspense fallback={<SkeletonProductGrid />}>
              <WishlistProductProvider initialProductIds={wishlistedProductIds}>
                <CollectionProductGrid
                  products={productLoad.data?.products ?? []}
                  page={pageNumber}
                  totalCount={resultCount}
                  error={productLoad.error}
                  countryCode={countryCode}
                />
              </WishlistProductProvider>
            </Suspense>
          </section>
        </div>
      </div>
    </main>
  )
}

async function CollectionProductGrid({
  products,
  page,
  totalCount,
  error,
  countryCode,
}: {
  products: FeaturedProductCard[]
  page: number
  totalCount: number
  error: string | null
  countryCode: string
}) {
  if (error) {
    return (
      <div className="flex min-h-[260px] items-center justify-center rounded-[8px] border border-[#ffd8d1] bg-[#fff7f5] px-6 text-center">
        <div>
          <h2 className="text-[20px] font-bold leading-7 text-black">
            Products could not be loaded
          </h2>
          <p className="mt-2 text-[14px] leading-6 text-[#6f6f76]">{error}</p>
        </div>
      </div>
    )
  }

  if (!products.length) {
    return (
      <div className="flex min-h-[260px] items-center justify-center rounded-[8px] border border-[#eeeeee] bg-white px-6 text-center">
        <div>
          <h2 className="text-[20px] font-bold leading-7 text-black">
            No products found
          </h2>
          <p className="mt-2 text-[14px] leading-6 text-[#6f6f76]">
            This collection does not have any products yet.
          </p>
        </div>
      </div>
    )
  }

  const region = await getRegion(countryCode)
  const [kokoBranding, kokoAvailable] = region
    ? await Promise.all([
        retrieveKokoCheckoutBranding(),
        retrieveKokoPaymentAvailability(region.id),
      ])
    : ([null, false] as const)

  const totalPages = Math.ceil(totalCount / PRODUCT_LIMIT)

  return (
    <>
      <ul
        className="surface-duo-product-grid grid w-full grid-cols-2 items-stretch gap-3 small:grid-cols-3 small:gap-4 medium:grid-cols-5"
        data-testid="products-list"
      >
        {products.map((product, index) => (
          <li key={product.id} className="flex h-full w-full min-w-0">
            <BestSellingProductCard
              product={product}
              priority={index < 5}
              variant="flat"
              kokoBranding={kokoBranding}
              kokoAvailable={kokoAvailable}
            />
          </li>
        ))}
      </ul>
      {totalPages > 1 && (
        <Pagination
          data-testid="product-pagination"
          page={page}
          totalPages={totalPages}
        />
      )}
    </>
  )
}

async function loadCollectionProductCards({
  collectionId,
  sort,
  page,
  countryCode,
}: {
  collectionId: string
  sort: StoreSearchSort
  page: number
  countryCode: string
}) {
  const {
    response: { products },
  } = await listProducts({
    pageParam: 1,
    queryParams: {
      collection_id: [collectionId],
      limit: COLLECTION_FETCH_LIMIT,
    },
    countryCode,
  })

  const ids = products.map((product) => product.id)
  const cards = await listProductCardsByIds(ids).catch(() => [])
  const cardMap = new Map(
    cards.map((card) => [card.product_id || card.id, card] as const)
  )
  const ordered = ids
    .map((id) => cardMap.get(id))
    .filter((card): card is FeaturedProductCard => Boolean(card))
  const sorted = sortCollectionCards(ordered, sort)
  const offset = (page - 1) * PRODUCT_LIMIT

  return {
    products: sorted.slice(offset, offset + PRODUCT_LIMIT),
    count: sorted.length,
  }
}

function sortCollectionCards(
  products: FeaturedProductCard[],
  sort: StoreSearchSort
) {
  const copy = [...products]
  if (sort === "title") {
    return copy.sort((a, b) => a.title.localeCompare(b.title))
  }
  if (sort === "-title") {
    return copy.sort((a, b) => b.title.localeCompare(a.title))
  }
  if (sort === "price_asc") {
    return copy.sort(
      (a, b) =>
        (a.price.calculated_amount ?? Number.POSITIVE_INFINITY) -
        (b.price.calculated_amount ?? Number.POSITIVE_INFINITY)
    )
  }
  if (sort === "price_desc") {
    return copy.sort(
      (a, b) =>
        (b.price.calculated_amount ?? Number.NEGATIVE_INFINITY) -
        (a.price.calculated_amount ?? Number.NEGATIVE_INFINITY)
    )
  }
  if (sort === "newest") {
    return copy.sort(
      (a, b) =>
        new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime()
    )
  }
  return copy
}

function maxCardPrice(products: FeaturedProductCard[]) {
  return products.reduce((max, product) => {
    const amount = product.price.calculated_amount
    return typeof amount === "number" && amount > max ? amount : max
  }, 0)
}

function roundPriceRangeMax(value?: number | null) {
  if (!value || value <= 0) {
    return 1000000
  }
  const magnitude = Math.pow(
    10,
    Math.max(1, String(Math.floor(value)).length - 1)
  )
  return Math.ceil(value / magnitude) * magnitude
}
