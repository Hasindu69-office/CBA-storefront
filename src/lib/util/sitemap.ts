import { isValidCmsSlug } from "./cms-pages"

export type SitemapRecord = {
  handle?: string | null
  updated_at?: string | null
}

export type SitemapSource = {
  products: SitemapRecord[]
  categories: SitemapRecord[]
  collections: SitemapRecord[]
  cmsPages: { slug?: string | null; updated_at?: string | null }[]
}

export type SitemapEntry = {
  url: string
  lastModified?: Date
}

const STATIC_PATHS = ["/", "/store", "/brands", "/contact"]

/**
 * CMS slugs that must not be listed: "home" is the content of "/", and the
 * others are storefront routes that take priority over a CMS page.
 */
const RESERVED_CMS_SLUGS = new Set([
  "home",
  "account",
  "api",
  "brands",
  "cart",
  "categories",
  "checkout",
  "collections",
  "compare",
  "contact",
  "launch",
  "newsletter",
  "order",
  "products",
  "store",
  "track-order",
  "wishlist",
])

export function buildSitemapEntries(
  baseUrl: string,
  source: SitemapSource
): SitemapEntry[] {
  const entries = new Map<string, SitemapEntry>()

  const add = (path: string, updatedAt?: string | null) => {
    const url = new URL(path, baseUrl).toString()
    if (entries.has(url)) {
      return
    }
    const lastModified = parseDate(updatedAt)
    entries.set(url, lastModified ? { url, lastModified } : { url })
  }

  const addRecords = (prefix: string, records: SitemapRecord[]) => {
    records.forEach(({ handle, updated_at }) => {
      if (handle) {
        add(`${prefix}/${encodeURIComponent(handle)}`, updated_at)
      }
    })
  }

  STATIC_PATHS.forEach((path) => add(path))
  addRecords("/categories", source.categories)
  addRecords("/collections", source.collections)
  addRecords("/products", source.products)
  source.cmsPages.forEach(({ slug, updated_at }) => {
    if (isValidCmsSlug(slug) && !RESERVED_CMS_SLUGS.has(slug)) {
      add(`/${slug}`, updated_at)
    }
  })

  return Array.from(entries.values())
}

function parseDate(value?: string | null) {
  const date = value ? new Date(value) : null
  return date && !Number.isNaN(date.getTime()) ? date : undefined
}
