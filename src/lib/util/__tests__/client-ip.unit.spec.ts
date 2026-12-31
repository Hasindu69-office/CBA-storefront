import assert from "node:assert/strict"
import test from "node:test"
import { signedClientIpHeaders } from "../client-ip"

const SECRET = "shared-test-secret"

test("prefers the Cloudflare visitor IP and signs it", () => {
  const headers = signedClientIpHeaders(
    new Headers({ "cf-connecting-ip": "203.0.113.10", "x-forwarded-for": "198.51.100.1" }),
    SECRET
  )
  assert.equal(headers["x-cba-client-ip"], "203.0.113.10")
  // The backend test asserts the same value, so both sides stay compatible.
  assert.equal(
    headers["x-cba-client-ip-signature"],
    "e2277c700e651fc0c634a4978cae5bf7201979d3db4a4edaed5f700d377d3c0d"
  )
})

test("falls back to the first valid forwarded IP", () => {
  const headers = signedClientIpHeaders(
    new Headers({ "cf-connecting-ip": "bad", "x-forwarded-for": "2001:db8::1, 10.0.0.1" }),
    SECRET
  )
  assert.equal(headers["x-cba-client-ip"], "2001:db8::1")
})

test("sends nothing without a secret or a valid IP", () => {
  assert.deepEqual(signedClientIpHeaders(new Headers({ "x-real-ip": "203.0.113.10" }), ""), {})
  assert.deepEqual(signedClientIpHeaders(new Headers({ "x-forwarded-for": "unknown" }), SECRET), {})
})
