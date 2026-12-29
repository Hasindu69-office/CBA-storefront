import { createHash } from "crypto"
import { NextResponse } from "next/server"

export const runtime = "nodejs"
const MAX_FONT_BYTES = 4 * 1024 * 1024
const BACKEND = (process.env.MEDUSA_BACKEND_URL || process.env.NEXT_PUBLIC_MEDUSA_BACKEND_URL || "http://localhost:9000").replace(/\/+$/, "")

type FontFailureReason = "upstream_rejected" | "timeout" | "connection_failure" | "too_large" | "invalid_font" | "empty_body" | "read_failure"

class FontDownloadError extends Error {
  constructor(readonly reason: FontFailureReason) { super(reason) }
}

function notFound() {
  return NextResponse.json({ error: "Font file was not found." }, {
    status: 404,
    headers: { "Cache-Control": "no-store" },
  })
}

function fontFailure(assetId: string, reason: FontFailureReason, upstreamStatus?: number) {
  // Never log upstream URLs, response bodies, or request headers: these may
  // contain credentials or provider details. The asset ID is already public.
  console.warn("[typography-font] Download failed", {
    asset_id: assetId,
    reason,
    ...(upstreamStatus === undefined ? {} : { upstream_status: upstreamStatus }),
  })
  return notFound()
}

export async function GET(_request: Request, context: { params: Promise<{ assetId: string }> }) {
  const { assetId } = await context.params
  if (!/^[a-f0-9]{32}$/.test(assetId)) return notFound()
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 5000)
  let responseReceived = false
  try {
    const response = await fetch(`${BACKEND}/store/cba/v1/typography/fonts/${assetId}`, {
      headers: process.env.NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY ? { "x-publishable-api-key": process.env.NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY } : undefined,
      cache: "no-store",
      redirect: "follow",
      signal: controller.signal,
    })
    responseReceived = true
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined)
      return fontFailure(assetId, "upstream_rejected", response.status)
    }
    const declared = Number(response.headers.get("content-length") || 0)
    if (declared > MAX_FONT_BYTES) {
      await response.body?.cancel().catch(() => undefined)
      return fontFailure(assetId, "too_large")
    }
    const bytes = await readBounded(response, MAX_FONT_BYTES)
    const format = detectFontFormat(bytes, response.headers.get("content-type"))
    if (!format) {
      return fontFailure(assetId, "invalid_font")
    }
    const etag = `"${createHash("sha256").update(bytes).digest("hex")}"`
    const body = new ArrayBuffer(bytes.byteLength)
    new Uint8Array(body).set(bytes)
    return new NextResponse(body, { headers: {
      "Content-Type": format === "otf" ? "font/otf" : format === "ttf" ? "font/ttf" : "font/woff2",
      "Cache-Control": "public, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
      ETag: etag,
    } })
  } catch (error) {
    const reason = controller.signal.aborted ? "timeout"
      : error instanceof FontDownloadError ? error.reason
        : responseReceived ? "read_failure" : "connection_failure"
    return fontFailure(assetId, reason)
  } finally { clearTimeout(timer) }
}

function detectFontFormat(bytes: Uint8Array, contentType: string | null): "woff2" | "otf" | "ttf" | null {
  if (bytes.byteLength < 4) return null
  if (bytes[0] === 0x77 && bytes[1] === 0x4f && bytes[2] === 0x46 && bytes[3] === 0x32) return "woff2"
  if (bytes[0] === 0x4f && bytes[1] === 0x54 && bytes[2] === 0x54 && bytes[3] === 0x4f) return "otf"
  const trueType = (bytes[0] === 0x00 && bytes[1] === 0x01 && bytes[2] === 0x00 && bytes[3] === 0x00)
    || (bytes[0] === 0x74 && bytes[1] === 0x72 && bytes[2] === 0x75 && bytes[3] === 0x65)
  if (trueType) return String(contentType || "").toLowerCase().includes("otf") ? "otf" : "ttf"
  return null
}

async function readBounded(response: Response, maximum: number) {
  if (!response.body) throw new FontDownloadError("empty_body")
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > maximum) throw new FontDownloadError("too_large")
      chunks.push(value)
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined)
    throw error
  } finally { reader.releaseLock() }
  const result = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) { result.set(chunk, offset); offset += chunk.byteLength }
  return result
}
