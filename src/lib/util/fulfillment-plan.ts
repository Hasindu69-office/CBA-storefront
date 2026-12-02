import type { HttpTypes } from "@medusajs/types"

export const PICKUP_PROFILE_TYPE = "pickup-only"
export const FLEXIBLE_PROFILE_TYPE = "delivery-or-pickup"
export const PICKUP_FULFILLMENT_TYPE = "pickup"
export const PICKUP_PROVIDER_ID = "manual_manual"
export const DOMEX_PROVIDER_ID = "cba-domex_standard"

/** Customer-facing notice for store pickup; keep wording in one place. */
export const PICKUP_NEXT_DAY_NOTICE =
  "Store pickup orders are available for collection from the next day, not on the same day the order is placed."
export const PICKUP_NEXT_DAY_SHORT = "Available for collection from the next day"

const PICKUP_METHOD_NAME = /pickup|pick-up|collection/i

/** True when a shipping-method name denotes store pickup (order projections only expose names). */
export function isPickupMethodName(name?: string | null) {
  return PICKUP_METHOD_NAME.test(name ?? "")
}

/** What a concrete shipping option is. */
export type FulfillmentKind = "delivery" | "pickup"
/** How the products of one shipping profile may be fulfilled. */
export type ProfileKind = FulfillmentKind | "flexible"
/**
 * "flexible" is the pre-selection state of a cart whose only undecided
 * fulfillment groups are delivery-or-pickup groups.
 */
export type FulfillmentMode =
  | "delivery-only"
  | "pickup-only"
  | "mixed"
  | "flexible"

/** Option kinds each profile kind may be fulfilled with. Extend here only. */
const ALLOWED_OPTION_KINDS: Record<ProfileKind, readonly FulfillmentKind[]> = {
  delivery: ["delivery"],
  pickup: ["pickup"],
  flexible: ["delivery", "pickup"],
}

export function profileKindFor(type: unknown): ProfileKind {
  const normalized = typeof type === "string" ? type.trim().toLowerCase() : ""
  if (normalized === PICKUP_PROFILE_TYPE) return "pickup"
  if (normalized === FLEXIBLE_PROFILE_TYPE) return "flexible"
  return "delivery"
}

export type FulfillmentLocationAddress = {
  address_1?: string | null
  address_2?: string | null
  city?: string | null
  province?: string | null
  postal_code?: string | null
  country_code?: string | null
}

export type CbaCartLineItem = HttpTypes.StoreCartLineItem & {
  variant?:
    | (HttpTypes.StoreProductVariant & {
        product?:
          | (HttpTypes.StoreProduct & {
              shipping_profile?: { id: string; type?: string | null } | null
            })
          | null
      })
    | null
}

export type CbaShippingOption = HttpTypes.StoreCartShippingOption & {
  provider_id?: string | null
  shipping_profile_id: string
  data?: Record<string, unknown> | null
  insufficient_inventory?: boolean
  service_zone?: {
    fulfillment_set?: {
      type?: string | null
      location?: {
        id?: string | null
        name?: string | null
        address?: FulfillmentLocationAddress | null
      } | null
    } | null
  } | null
}

export type FulfillmentPlanGroup = {
  profileId: string
  profileType: string
  /** Fulfillment kind of the profile: delivery, pickup or flexible (customer chooses). */
  kind: ProfileKind
  items: CbaCartLineItem[]
  options: CbaShippingOption[]
  eligibleOptions: CbaShippingOption[]
  selectedOption: CbaShippingOption | null
  /** Kind of the selected option, or null while nothing is selected. */
  selectedKind: FulfillmentKind | null
  configurationError: string | null
}

export type FulfillmentPlan = {
  mode: FulfillmentMode
  groups: FulfillmentPlanGroup[]
  isComplete: boolean
  selectedOptionIds: string[]
}

type FulfillmentLine = {
  requires_shipping?: boolean | null
  variant?: {
    product?: {
      shipping_profile?: { type?: string | null } | null
    } | null
  } | null
  product?: {
    shipping_profile?: { type?: string | null } | null
  } | null
}

/**
 * Derives the customer-facing fulfillment mode from product shipping profiles.
 * This intentionally uses product policy rather than prices: a zero-priced pickup
 * option is self collection, not free delivery.
 */
export function deriveFulfillmentModeFromItems(
  items?: readonly unknown[] | null,
  shippingMethods?: Array<{ name?: string | null }> | null
): FulfillmentMode {
  let hasPickup = false
  let hasDelivery = false
  let hasFlexible = false

  for (const rawItem of items ?? []) {
    const item = rawItem as FulfillmentLine
    if (item.requires_shipping === false) continue
    const profile =
      item.variant?.product?.shipping_profile ?? item.product?.shipping_profile
    const kind = profileKindFor(profile?.type)
    if (kind === "pickup") {
      hasPickup = true
    } else if (kind === "flexible") {
      hasFlexible = true
    } else {
      hasDelivery = true
    }
  }

  if (hasFlexible) {
    // Only the chosen method tells whether a flexible group is delivery or pickup.
    const hasSelectedMethod = (shippingMethods ?? []).some((method) =>
      Boolean(method.name)
    )
    if (hasSelectedMethod) {
      return deriveFulfillmentModeFromMethodNames(shippingMethods)
    }
    // Undecided flexible products are treated as delivery until a method is chosen.
    hasDelivery = true
  }

  return hasPickup && hasDelivery
    ? "mixed"
    : hasPickup
    ? "pickup-only"
    : "delivery-only"
}

/** Fallback for order projections that don't expose product shipping profiles. */
export function deriveFulfillmentModeFromMethodNames(
  methods?: Array<{ name?: string | null }> | null
): FulfillmentMode {
  const selected = (methods ?? []).filter((method) => Boolean(method.name))
  const hasPickup = selected.some((method) => isPickupMethodName(method.name))
  const hasDelivery = selected.some(
    (method) => !isPickupMethodName(method.name)
  )
  return hasPickup && hasDelivery
    ? "mixed"
    : hasPickup
    ? "pickup-only"
    : "delivery-only"
}

export function resolveFulfillmentMode({
  items,
  shippingMethods,
}: {
  items?: readonly unknown[] | null
  shippingMethods?: Array<{ name?: string | null }> | null
}): FulfillmentMode {
  const hasProfileData = (items ?? []).some((rawItem) => {
    const item = rawItem as FulfillmentLine
    return (
      item.variant?.product?.shipping_profile || item.product?.shipping_profile
    )
  })
  return hasProfileData
    ? deriveFulfillmentModeFromItems(items, shippingMethods)
    : deriveFulfillmentModeFromMethodNames(shippingMethods)
}

export function buildFulfillmentPlan(
  cart: Pick<HttpTypes.StoreCart, "items" | "shipping_methods">,
  shippingOptions: HttpTypes.StoreCartShippingOption[]
): FulfillmentPlan {
  const optionList = shippingOptions as CbaShippingOption[]
  const selectedIds = new Set(
    (cart.shipping_methods ?? [])
      .map((method) => method.shipping_option_id)
      .filter((id): id is string => Boolean(id))
  )
  const groupedItems = new Map<
    string,
    { profileType: string; kind: ProfileKind; items: CbaCartLineItem[] }
  >()

  for (const item of (cart.items ?? []) as CbaCartLineItem[]) {
    if (item.requires_shipping === false) continue
    const profile = item.variant?.product?.shipping_profile
    if (!profile?.id) continue
    const profileType = profile.type || "default"
    const existing = groupedItems.get(profile.id)
    if (existing) {
      existing.items.push(item)
    } else {
      groupedItems.set(profile.id, {
        profileType,
        kind: profileKindFor(profileType),
        items: [item],
      })
    }
  }

  const groups = Array.from(groupedItems.entries()).map(
    ([profileId, group]): FulfillmentPlanGroup => {
      const allowedKinds = ALLOWED_OPTION_KINDS[group.kind]
      const options = optionList
        .filter((option) => {
          const kind = optionKindFor(option)
          return (
            option.shipping_profile_id === profileId &&
            kind !== null &&
            allowedKinds.includes(kind)
          )
        })
        // Delivery first, then pickup (stable within each kind).
        .sort(
          (a, b) =>
            Number(optionKindFor(a) === "pickup") -
            Number(optionKindFor(b) === "pickup")
        )
      const eligibleOptions = options.filter(
        (option) =>
          !option.insufficient_inventory &&
          (optionKindFor(option) !== "pickup" ||
            hasCompletePickupAddress(pickupAddress(option)))
      )
      const selectedOption =
        eligibleOptions.find((option) => selectedIds.has(option.id)) ?? null

      return {
        profileId,
        profileType: group.profileType,
        kind: group.kind,
        items: group.items,
        options,
        eligibleOptions,
        selectedOption,
        selectedKind: selectedOption ? optionKindFor(selectedOption) : null,
        configurationError: groupConfigurationError(
          group.kind,
          options,
          eligibleOptions
        ),
      }
    }
  )

  return {
    mode: planModeFor(groups),
    groups,
    isComplete:
      groups.length > 0 &&
      groups.every((group) => Boolean(group.selectedOption)),
    selectedOptionIds: groups
      .map((group) => group.selectedOption?.id)
      .filter((id): id is string => Boolean(id)),
  }
}

export function pickupAddress(option: CbaShippingOption) {
  return option.service_zone?.fulfillment_set?.location?.address ?? null
}

export function formatPickupAddress(option: CbaShippingOption) {
  const address = pickupAddress(option)
  if (!address) return ""
  return [
    address.address_1,
    address.address_2,
    address.city,
    address.province,
    address.postal_code,
    address.country_code?.toUpperCase(),
  ]
    .filter(Boolean)
    .join(", ")
}

export function hasCompletePickupAddress(
  address?: FulfillmentLocationAddress | null
) {
  if (!address) return false
  return ["address_1", "city", "province", "postal_code", "country_code"].every(
    (field) => {
      const value = address[field as keyof FulfillmentLocationAddress]
      return typeof value === "string" && value.trim().length > 0
    }
  )
}

/** Returns null for options that are not valid customer-facing fulfillment methods. */
export function optionKindFor(option: CbaShippingOption): FulfillmentKind | null {
  const isPickupSet =
    option.service_zone?.fulfillment_set?.type === PICKUP_FULFILLMENT_TYPE
  if (isPickupSet) {
    return option.provider_id === PICKUP_PROVIDER_ID ? "pickup" : null
  }
  return isEligibleDeliveryOption(option) ? "delivery" : null
}

/**
 * Effective kind of a group: its profile kind, or for flexible groups the kind
 * of the selected option (null while undecided).
 */
function effectiveKind(group: FulfillmentPlanGroup): FulfillmentKind | null {
  return group.kind === "flexible" ? group.selectedKind : group.kind
}

function planModeFor(groups: FulfillmentPlanGroup[]): FulfillmentMode {
  const kinds = groups.map(effectiveKind)
  const hasPickup = kinds.includes("pickup")
  const hasDelivery = kinds.includes("delivery")

  if (hasPickup && hasDelivery) return "mixed"
  if (hasPickup) return "pickup-only"
  if (hasDelivery) return "delivery-only"
  return groups.some((group) => group.kind === "flexible")
    ? "flexible"
    : "delivery-only"
}

export function isTestDeliveryOption(option: CbaShippingOption) {
  return (
    process.env.NODE_ENV !== "production" &&
    option.provider_id === PICKUP_PROVIDER_ID &&
    option.data?.cba_test_fixture === true
  )
}

function isEligibleDeliveryOption(option: CbaShippingOption) {
  return (
    option.provider_id === DOMEX_PROVIDER_ID || isTestDeliveryOption(option)
  )
}

function groupConfigurationError(
  kind: ProfileKind,
  options: CbaShippingOption[],
  eligibleOptions: CbaShippingOption[]
) {
  if (!options.length) {
    return kind === "pickup"
      ? "No store pickup location is configured for these items."
      : kind === "flexible"
      ? "No home delivery or store pickup option is configured for these items."
      : "No Domex delivery option is configured for these items."
  }
  if (eligibleOptions.length) return null
  if (options.every((option) => option.insufficient_inventory)) {
    return "This fulfillment option no longer has enough inventory for your cart."
  }
  if (kind === "pickup") {
    return "The pickup location address is incomplete. Please contact CBA for assistance."
  }
  if (kind === "flexible") {
    return "No eligible delivery or pickup option is currently available."
  }
  return "No eligible delivery option is currently available."
}
