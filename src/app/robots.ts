import type { MetadataRoute } from "next"

import { getBaseURL } from "@lib/util/env"

export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      // Font files are served from /api and are needed to render pages.
      allow: ["/", "/api/cba/typography/"],
      disallow: [
        "/api/",
        "/checkout",
        "/account",
        "/order/",
        "/wishlist/shared/",
        "/newsletter/",
      ],
    },
    sitemap: new URL("/sitemap.xml", getBaseURL()).toString(),
  }
}
