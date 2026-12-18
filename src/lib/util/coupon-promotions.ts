import { normalizePromotionCode } from "@lib/util/promotions"

export const PENDING_SHIPPING_PROMO_CODES_KEY =
  "cba_pending_shipping_promo_codes" as const

export const DEFERRED_SHIPPING_PROMO_MESSAGE =
  "Coupon saved. Free shipping applies after you choose a delivery method."

type PromotionLike = {
  code?: string | null
  is_automatic?: boolean | null
}

type CartMetadataLike = Record<string, unknown> | null | undefined

/** Manual (customer-entered) promotion codes currently on the cart. */
export function listManualPromotionCodes(
  promotions: PromotionLike[] | null | undefined
) {
  return (
    promotions
      ?.filter((promotion) => !promotion.is_automatic)
      .map((promotion) => promotion.code)
      .filter((code): code is string => Boolean(code))
      .map(normalizePromotionCode) ?? []
  )
}

/** All promotion codes on the cart, including automatic store offers. */
export function listAllPromotionCodes(
  promotions: PromotionLike[] | null | undefined
) {
  return (
    promotions
      ?.map((promotion) => promotion.code)
      .filter((code): code is string => Boolean(code))
      .map(normalizePromotionCode) ?? []
  )
}

/** Free-shipping codes saved on the cart before a shipping method exists. */
export function listPendingShippingPromoCodes(metadata: CartMetadataLike) {
  const raw = metadata?.[PENDING_SHIPPING_PROMO_CODES_KEY]
  if (!Array.isArray(raw)) {
    return [] as string[]
  }

  const codes: string[] = []
  const seen = new Set<string>()
  for (const value of raw) {
    if (typeof value !== "string" || !value.trim()) {
      continue
    }
    const normalized = normalizePromotionCode(value)
    if (!normalized || seen.has(normalized)) {
      continue
    }
    seen.add(normalized)
    codes.push(normalized)
  }
  return codes
}

/**
 * Pending free-shipping codes that are not already applied on the cart.
 * Hides stale metadata after a code has successfully attached.
 */
export function listVisiblePendingShippingPromoCodes(
  promotions: PromotionLike[] | null | undefined,
  metadata: CartMetadataLike
) {
  const applied = new Set(listManualPromotionCodes(promotions))
  return listPendingShippingPromoCodes(metadata).filter(
    (code) => !applied.has(code)
  )
}

/**
 * Customer-visible coupon codes: applied manual promotions plus deferred
 * free-shipping codes waiting for a shipping method.
 */
export function listCustomerCouponCodes(
  promotions: PromotionLike[] | null | undefined,
  metadata: CartMetadataLike
) {
  const seen = new Set<string>()
  const codes: string[] = []
  for (const code of [
    ...listManualPromotionCodes(promotions),
    ...listPendingShippingPromoCodes(metadata),
  ]) {
    if (seen.has(code)) {
      continue
    }
    seen.add(code)
    codes.push(code)
  }
  return codes
}

/** Codes used for duplicate checks in coupon forms (manual + pending + auto). */
export function listAllCustomerPromotionCodes(
  promotions: PromotionLike[] | null | undefined,
  metadata: CartMetadataLike
) {
  const seen = new Set<string>()
  const codes: string[] = []
  for (const code of [
    ...listAllPromotionCodes(promotions),
    ...listPendingShippingPromoCodes(metadata),
  ]) {
    if (seen.has(code)) {
      continue
    }
    seen.add(code)
    codes.push(code)
  }
  return codes
}

/** Payload for `applyPromotions()` when adding one manual coupon. */
export function manualCodesWithNewCoupon(
  promotions: PromotionLike[] | null | undefined,
  newCode: string,
  metadata?: CartMetadataLike
) {
  const normalizedNewCode = normalizePromotionCode(newCode)
  const codes = listCustomerCouponCodes(promotions, metadata)

  if (codes.includes(normalizedNewCode)) {
    return codes
  }

  return [...codes, normalizedNewCode]
}

/** Payload for `applyPromotions()` when removing one manual coupon. */
export function manualCodesWithoutCoupon(
  promotions: PromotionLike[] | null | undefined,
  removedCode: string,
  metadata?: CartMetadataLike
) {
  const normalizedRemovedCode = normalizePromotionCode(removedCode)
  return listCustomerCouponCodes(promotions, metadata).filter(
    (code) => code !== normalizedRemovedCode
  )
}

export function hasAutomaticPromotions(
  promotions: PromotionLike[] | null | undefined
) {
  return promotions?.some((promotion) => promotion.is_automatic) ?? false
}

export function buildPendingShippingPromoMetadata(
  metadata: CartMetadataLike,
  pendingCodes: string[]
) {
  const nextMetadata: Record<string, unknown> = {
    ...(metadata && typeof metadata === "object" ? metadata : {}),
  }
  const normalized = listPendingShippingPromoCodes({
    [PENDING_SHIPPING_PROMO_CODES_KEY]: pendingCodes,
  })

  // Medusa merges cart metadata. Omitting a key keeps the old value — use null to clear.
  if (normalized.length === 0) {
    nextMetadata[PENDING_SHIPPING_PROMO_CODES_KEY] = null
  } else {
    nextMetadata[PENDING_SHIPPING_PROMO_CODES_KEY] = normalized
  }

  return nextMetadata
}

export function samePromotionCodeSet(left: string[], right: string[]) {
  if (left.length !== right.length) {
    return false
  }
  const rightSet = new Set(right.map(normalizePromotionCode))
  return left.every((code) => rightSet.has(normalizePromotionCode(code)))
}
