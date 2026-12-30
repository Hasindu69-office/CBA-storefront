import type { MetadataRoute } from "next"

import { retrieveSitemapSource } from "@lib/data/sitemap"
import { getBaseURL } from "@lib/util/env"
import { buildSitemapEntries } from "@lib/util/sitemap"

// Rendered on request so the Docker build does not need the backend. The
// underlying backend requests are cached in @lib/data/sitemap.
export const dynamic = "force-dynamic"

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  return buildSitemapEntries(getBaseURL(), await retrieveSitemapSource())
}
