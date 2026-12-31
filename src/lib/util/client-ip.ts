import crypto from "node:crypto"
import { isIP } from "node:net"

export const CLIENT_IP_HEADER = "x-cba-client-ip"
export const CLIENT_IP_SIGNATURE_HEADER = "x-cba-client-ip-signature"

/**
 * Builds the signed visitor IP headers the backend uses for per-visitor rate limits.
 * X-Forwarded-For cannot be used because the backend's reverse proxy overwrites it.
 * Returns nothing when the IP or secret is unavailable; the backend then uses the connection IP.
 */
export function signedClientIpHeaders(
  incoming: Pick<Headers, "get">,
  secret = process.env.CBA_CLIENT_IP_SECRET?.trim()
): Record<string, string> {
  // Cloudflare sets cf-connecting-ip itself; the first X-Forwarded-For entry can be visitor-supplied.
  const ip = [
    incoming.get("cf-connecting-ip"),
    incoming.get("x-forwarded-for")?.split(",")[0],
    incoming.get("x-real-ip"),
  ]
    .map((value) => value?.trim())
    .find((value) => value && isIP(value))

  if (!secret || !ip) return {}

  return {
    [CLIENT_IP_HEADER]: ip,
    [CLIENT_IP_SIGNATURE_HEADER]: crypto
      .createHmac("sha256", secret)
      .update(`client-ip:${ip}`)
      .digest("hex"),
  }
}
