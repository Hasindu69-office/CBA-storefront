/** Official administrative districts of Sri Lanka (25). */
export const SRI_LANKA_DISTRICTS = [
  "Ampara",
  "Anuradhapura",
  "Badulla",
  "Batticaloa",
  "Colombo",
  "Galle",
  "Gampaha",
  "Hambantota",
  "Jaffna",
  "Kalutara",
  "Kandy",
  "Kegalle",
  "Kilinochchi",
  "Kurunegala",
  "Mannar",
  "Matale",
  "Matara",
  "Monaragala",
  "Mullaitivu",
  "Nuwara Eliya",
  "Polonnaruwa",
  "Puttalam",
  "Ratnapura",
  "Trincomalee",
  "Vavuniya",
] as const

export type SriLankanDistrict = (typeof SRI_LANKA_DISTRICTS)[number]

const DISTRICT_BY_LOWER = new Map(
  SRI_LANKA_DISTRICTS.map((district) => [district.toLowerCase(), district])
)

/** Returns the canonical district label when `value` matches a known district. */
export function normalizeSriLankanDistrict(
  value: string | null | undefined
): SriLankanDistrict | null {
  if (!value) return null
  return DISTRICT_BY_LOWER.get(value.trim().toLowerCase()) ?? null
}

export function isSriLankanDistrict(
  value: string | null | undefined
): value is SriLankanDistrict {
  return normalizeSriLankanDistrict(value) !== null
}

export function validateSriLankanDistrict(
  value: string,
  label = "District",
  { required = true }: { required?: boolean } = {}
) {
  const trimmed = value.trim()
  if (!trimmed) {
    return required ? `${label} is required.` : null
  }
  if (!isSriLankanDistrict(trimmed)) {
    return `Select a valid Sri Lankan ${label.toLowerCase()}.`
  }
  return null
}
