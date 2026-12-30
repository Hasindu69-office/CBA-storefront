import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { buildSitemapEntries } from "../sitemap"

const BASE_URL = "https://shop.example"
const empty = { products: [], categories: [], collections: [], cmsPages: [] }
const urls = (source: Partial<Parameters<typeof buildSitemapEntries>[1]>) =>
  buildSitemapEntries(BASE_URL, { ...empty, ...source }).map(({ url }) => url)

describe("sitemap entries", () => {
  it("always lists the main storefront pages without a date", () => {
    assert.deepEqual(buildSitemapEntries(BASE_URL, empty), [
      { url: "https://shop.example/" },
      { url: "https://shop.example/store" },
      { url: "https://shop.example/brands" },
      { url: "https://shop.example/contact" },
    ])
  })

  it("lists catalogue and CMS pages without a country prefix", () => {
    const result = urls({
      products: [{ handle: "printer" }],
      categories: [{ handle: "scanner" }],
      collections: [{ handle: "dell" }],
      cmsPages: [{ slug: "privacy-policy" }],
    })
    assert.deepEqual(result.slice(4), [
      "https://shop.example/categories/scanner",
      "https://shop.example/collections/dell",
      "https://shop.example/products/printer",
      "https://shop.example/privacy-policy",
    ])
  })

  it("uses valid update times and ignores invalid ones", () => {
    const [valid, invalid] = buildSitemapEntries(BASE_URL, {
      ...empty,
      products: [
        { handle: "a", updated_at: "2026-12-08T06:11:32.932Z" },
        { handle: "b", updated_at: "not-a-date" },
      ],
    }).slice(4)
    assert.equal(valid.lastModified?.toISOString(), "2026-12-08T06:11:32.932Z")
    assert.equal("lastModified" in invalid, false)
  })

  it("skips the homepage, reserved, malformed and duplicate entries", () => {
    const result = urls({
      products: [{ handle: "a" }, { handle: "a" }, { handle: null }],
      cmsPages: [
        { slug: "home" },
        { slug: "cart" },
        { slug: "contact" },
        { slug: "Bad_Slug" },
        { slug: null },
      ],
    })
    assert.deepEqual(result.slice(4), ["https://shop.example/products/a"])
  })

  it("encodes handles so the XML stays valid", () => {
    assert.equal(
      urls({ products: [{ handle: "a&b/c" }] })[4],
      "https://shop.example/products/a%26b%2Fc"
    )
  })
})
