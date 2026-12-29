import assert from "node:assert/strict"
import { afterEach, beforeEach, describe, it, mock } from "node:test"

import { GET } from "../../../app/api/cba/typography/fonts/[assetId]/route"

const ASSET_ID = "a".repeat(32)
const MAX_BYTES = 4 * 1024 * 1024
const FONT = Buffer.from("OTTOoriginal-font-bytes")

function request(assetId = ASSET_ID) {
  return GET(new Request(`https://storefront.example/api/cba/typography/fonts/${assetId}`), {
    params: Promise.resolve({ assetId }),
  })
}

describe("storefront managed font proxy", () => {
  let fetchMock: ReturnType<typeof mock.method<typeof globalThis, "fetch">>
  let warnMock: ReturnType<typeof mock.method<typeof console, "warn">>

  beforeEach(() => {
    fetchMock = mock.method(globalThis, "fetch", async () => new Response(FONT, { headers: { "Content-Type": "font/otf" } }))
    warnMock = mock.method(console, "warn", () => undefined)
  })
  afterEach(() => {
    mock.timers.reset()
    mock.restoreAll()
  })

  async function expectFailure(reason: string, pending = request()) {
    const response = await pending
    assert.equal(response.status, 404)
    assert.equal(response.headers.get("cache-control"), "no-store")
    assert.deepEqual(await response.json(), { error: "Font file was not found." })
    assert.equal(warnMock.mock.callCount(), 1)
    assert.equal(warnMock.mock.calls[0].arguments[1].reason, reason)
    assert.equal(warnMock.mock.calls[0].arguments[1].asset_id, ASSET_ID)
  }

  it("returns identical font bytes with immutable caching and a stable ETag", async () => {
    const response = await request()
    assert.equal(response.status, 200)
    assert.equal(response.headers.get("content-type"), "font/otf")
    assert.equal(response.headers.get("cache-control"), "public, max-age=31536000, immutable")
    assert.equal(response.headers.get("x-content-type-options"), "nosniff")
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), FONT)
    assert.match(response.headers.get("etag") || "", /^"[a-f0-9]{64}"$/)
    assert.equal((await request()).headers.get("etag"), response.headers.get("etag"))
    assert.match(String(fetchMock.mock.calls[0].arguments[0]), new RegExp(`/store/cba/v1/typography/fonts/${ASSET_ID}$`))
    assert.equal(fetchMock.mock.calls[0].arguments[1]?.redirect, "follow")
    assert.equal(warnMock.mock.callCount(), 0)
  })

  for (const [bytes, expected] of [
    [Buffer.from("wOF2font"), "font/woff2"],
    [Buffer.from([0, 1, 0, 0, 1]), "font/ttf"],
    [Buffer.from("truefont"), "font/ttf"],
  ] as const) {
    it(`accepts the ${expected} signature`, async () => {
      fetchMock.mock.mockImplementation(async () => new Response(bytes))
      const response = await request()
      assert.equal(response.status, 200)
      assert.equal(response.headers.get("content-type"), expected)
      assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes)
    })
  }

  it("rejects an invalid asset ID without fetching or logging arbitrary input", async () => {
    const response = await request("invalid-id")
    assert.equal(response.status, 404)
    assert.equal(response.headers.get("cache-control"), "no-store")
    assert.equal(fetchMock.mock.callCount(), 0)
    assert.equal(warnMock.mock.callCount(), 0)
  })

  it("rejects the exact 15-byte corrupted upload", async () => {
    fetchMock.mock.mockImplementation(async () => new Response("[object Object]", { headers: { "Content-Type": "font/otf" } }))
    await expectFailure("invalid_font")
  })

  it("logs an upstream rejection without exposing provider response data", async () => {
    fetchMock.mock.mockImplementation(async () => new Response("private-provider-error", { status: 403 }))
    await expectFailure("upstream_rejected")
    assert.equal(warnMock.mock.calls[0].arguments[1].upstream_status, 403)
    assert.doesNotMatch(JSON.stringify(warnMock.mock.calls), /private-provider-error/)
  })

  it("reports a connection failure without logging its error message", async () => {
    fetchMock.mock.mockImplementation(async () => { throw new Error("https://private.example/?secret=hidden") })
    await expectFailure("connection_failure")
    assert.doesNotMatch(JSON.stringify(warnMock.mock.calls), /private\.example|hidden/)
  })

  it("cancels a declared oversized response", async () => {
    let cancelled = false
    const body = new ReadableStream({ cancel() { cancelled = true } })
    fetchMock.mock.mockImplementation(async () => new Response(body, { headers: { "Content-Length": String(MAX_BYTES + 1) } }))
    await expectFailure("too_large")
    assert.equal(cancelled, true)
  })

  it("cancels a streamed response that exceeds the limit without a content length", async () => {
    let cancelled = false
    const body = new ReadableStream({
      start(controller) { controller.enqueue(new Uint8Array(MAX_BYTES + 1)) },
      cancel() { cancelled = true },
    })
    fetchMock.mock.mockImplementation(async () => new Response(body))
    await expectFailure("too_large")
    assert.equal(cancelled, true)
  })

  it("reports a missing response body", async () => {
    fetchMock.mock.mockImplementation(async () => new Response(null))
    await expectFailure("empty_body")
  })

  it("reports a response stream failure", async () => {
    fetchMock.mock.mockImplementation(async () => new Response(new ReadableStream({
      start(controller) { controller.error(new Error("private stream failure")) },
    })))
    await expectFailure("read_failure")
  })

  it("aborts and reports a timeout after five seconds", async () => {
    mock.timers.enable({ apis: ["setTimeout"] })
    fetchMock.mock.mockImplementation(async (_url, init) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true })
    }))
    const pending = request()
    // GET awaits route params before creating its timeout.
    await Promise.resolve()
    mock.timers.tick(5000)
    await expectFailure("timeout", pending)
  })
})
