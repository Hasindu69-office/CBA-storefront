import "server-only"

import { MEDUSA_BACKEND_URL } from "@lib/config"
import type { SitemapRecord, SitemapSource } from "@lib/util/sitemap"
import { PUBLIC_CACHE_TAGS } from "./public-cache"

const PAGE_SIZE = 200
const REVALIDATE_SECONDS = 3600
const REQUEST_TIMEOUT_MS = 15000

/**
 * Loads everything the sitemap lists. Any failed request throws, so crawlers
 * get a server error and retry instead of reading an incomplete sitemap.
 */
export async function retrieveSitemapSource(): Promise<SitemapSource> {
  const [products, categories, collections, cmsPages] = await Promise.all([
    fetchAll("/store/products", "products"),
    fetchAll("/store/product-categories", "product_categories"),
    fetchAll("/store/collections", "collections"),
    fetchCmsPages(),
  ])

  return { products, categories, collections, cmsPages }
}

async function fetchAll(path: string, key: string): Promise<SitemapRecord[]> {
  const records: SitemapRecord[] = []

  for (;;) {
    const query = new URLSearchParams({
      fields: "id,handle,updated_at",
      order: "id",
      limit: String(PAGE_SIZE),
      offset: String(records.length),
    })
    const json = await fetchJson(`${path}?${query}`)
    const page = json[key]
    if (!Array.isArray(page) || typeof json.count !== "number") {
      throw new Error(`Sitemap: unexpected response from ${path}.`)
    }

    records.push(...page)
    if (!page.length || records.length >= json.count) {
      return records
    }
  }
}

async function fetchCmsPages(): Promise<SitemapSource["cmsPages"]> {
  const path = "/store/cba/v1/cms/pages"
  const json = await fetchJson(path)
  if (!Array.isArray(json.data?.pages)) {
    throw new Error(`Sitemap: unexpected response from ${path}.`)
  }
  return json.data.pages
}

/**
 * Uses fetch directly because the shared SDK client adds the visitor's locale
 * cookie to requests, and the sitemap must be the same for everyone.
 */
async function fetchJson(path: string): Promise<any> {
  const response = await fetch(`${MEDUSA_BACKEND_URL}${path}`, {
    headers: {
      "x-publishable-api-key":
        process.env.NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY ?? "",
    },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    cache: "force-cache",
    next: {
      revalidate: REVALIDATE_SECONDS,
      tags: [PUBLIC_CACHE_TAGS.sitemap],
    },
  })

  if (!response.ok) {
    throw new Error(
      `Sitemap: ${path.split("?")[0]} responded with ${response.status}.`
    )
  }

  return response.json()
}
