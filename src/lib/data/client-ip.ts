import "server-only"

import { headers } from "next/headers"
import { signedClientIpHeaders } from "@lib/util/client-ip"

/** Send with server-side calls to backend routes that rate limit by visitor IP. */
export async function getClientIpHeaders() {
  return signedClientIpHeaders(await headers())
}
