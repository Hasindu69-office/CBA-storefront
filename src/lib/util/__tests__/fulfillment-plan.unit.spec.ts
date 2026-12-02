import assert from "node:assert/strict"
import { describe, it } from "node:test"
import type { HttpTypes } from "@medusajs/types"
import {
  buildFulfillmentPlan,
  deriveFulfillmentModeFromItems,
  deriveFulfillmentModeFromMethodNames,
  hasCompletePickupAddress,
  isPickupMethodName,
  PICKUP_NEXT_DAY_NOTICE,
  profileKindFor,
  resolveFulfillmentMode,
} from "../fulfillment-plan"

describe("buildFulfillmentPlan", () => {
  it("builds a delivery-only plan using Domex and explicit test options", () => {
    const plan = buildFulfillmentPlan(
      cart([line("item_delivery", "sp_delivery", "default")]),
      [deliveryOption(), testDeliveryOption(), pickupOption()]
    )

    assert.equal(plan.mode, "delivery-only")
    assert.deepEqual(
      plan.groups[0].eligibleOptions.map((option) => option.id),
      ["so_domex", "so_test"]
    )
    assert.equal(plan.isComplete, false)
  })

  it("builds a pickup-only plan and identifies its products", () => {
    const plan = buildFulfillmentPlan(
      cart([line("item_pickup", "sp_pickup", "pickup-only")], ["so_pickup"]),
      [deliveryOption(), pickupOption()]
    )

    assert.equal(plan.mode, "pickup-only")
    assert.equal(plan.groups[0].kind, "pickup")
    assert.equal(plan.groups[0].items[0].product_title, "Product item_pickup")
    assert.equal(plan.isComplete, true)
  })

  it("requires both selected methods for a mixed cart", () => {
    const items = [
      line("item_delivery", "sp_delivery", "default"),
      line("item_pickup", "sp_pickup", "pickup-only"),
    ]
    const options = [deliveryOption(), pickupOption()]

    assert.equal(
      buildFulfillmentPlan(cart(items, ["so_pickup"]), options).isComplete,
      false
    )
    const complete = buildFulfillmentPlan(
      cart(items, ["so_domex", "so_pickup"]),
      options
    )
    assert.equal(complete.mode, "mixed")
    assert.equal(complete.isComplete, true)
    assert.deepEqual(complete.selectedOptionIds.sort(), [
      "so_domex",
      "so_pickup",
    ])
  })

  it("fails closed for an incomplete pickup address", () => {
    const option = pickupOption() as any
    option.service_zone.fulfillment_set.location.address.postal_code = null
    const plan = buildFulfillmentPlan(
      cart([line("item_pickup", "sp_pickup", "pickup-only")], ["so_pickup"]),
      [option]
    )

    assert.equal(plan.isComplete, false)
    assert.equal(plan.groups[0].eligibleOptions.length, 0)
    assert.match(
      plan.groups[0].configurationError ?? "",
      /address is incomplete/i
    )
  })

  it("fails closed when inventory becomes insufficient", () => {
    const option = { ...deliveryOption(), insufficient_inventory: true } as any
    const plan = buildFulfillmentPlan(
      cart([line("item_delivery", "sp_delivery", "default")], ["so_domex"]),
      [option]
    )

    assert.equal(plan.isComplete, false)
    assert.match(plan.groups[0].configurationError ?? "", /inventory/i)
  })
})

describe("fulfillment mode presentation", () => {
  it("uses shipping profiles as the authoritative cart classification", () => {
    assert.equal(
      deriveFulfillmentModeFromItems([
        line("item_delivery", "sp_delivery", "default"),
        line("item_pickup", "sp_pickup", "pickup-only"),
      ]),
      "mixed"
    )
    assert.equal(
      deriveFulfillmentModeFromItems([
        line("item_pickup", "sp_pickup", "pickup-only"),
      ]),
      "pickup-only"
    )
  })

  it("recognizes self collection from an order shipping-method projection", () => {
    assert.equal(
      deriveFulfillmentModeFromMethodNames([
        { name: "Store Pickup – CBA Main Warehouse" },
      ]),
      "pickup-only"
    )
    assert.equal(
      deriveFulfillmentModeFromMethodNames([
        { name: "Store Pickup – CBA Main Warehouse" },
        { name: "CBA Domex Standard Delivery" },
      ]),
      "mixed"
    )
  })
})

describe("delivery-or-pickup profile", () => {
  const flexibleLine = () => line("item_flex", "sp_flex", "delivery-or-pickup")
  const flexDelivery = () =>
    ({
      ...deliveryOption(),
      id: "so_flex_domex",
      shipping_profile_id: "sp_flex",
    } as unknown as HttpTypes.StoreCartShippingOption)
  const flexPickup = () =>
    ({
      ...pickupOption(),
      id: "so_flex_pickup",
      shipping_profile_id: "sp_flex",
    } as unknown as HttpTypes.StoreCartShippingOption)

  it("offers delivery first and pickup second in one group, flexible until chosen", () => {
    const plan = buildFulfillmentPlan(cart([flexibleLine()]), [
      flexPickup(),
      flexDelivery(),
      deliveryOption(),
      pickupOption(),
    ])

    assert.equal(plan.groups.length, 1)
    assert.equal(plan.groups[0].kind, "flexible")
    assert.deepEqual(
      plan.groups[0].options.map((option) => option.id),
      ["so_flex_domex", "so_flex_pickup"]
    )
    assert.equal(plan.groups[0].selectedKind, null)
    assert.equal(plan.mode, "flexible")
    assert.equal(plan.isComplete, false)
  })

  it("derives delivery or pickup mode from the selected option", () => {
    const options = [flexDelivery(), flexPickup()]
    const delivery = buildFulfillmentPlan(
      cart([flexibleLine()], ["so_flex_domex"]),
      options
    )
    assert.equal(delivery.mode, "delivery-only")
    assert.equal(delivery.groups[0].selectedKind, "delivery")
    assert.equal(delivery.isComplete, true)

    const pickup = buildFulfillmentPlan(
      cart([flexibleLine()], ["so_flex_pickup"]),
      options
    )
    assert.equal(pickup.mode, "pickup-only")
    assert.equal(pickup.groups[0].selectedKind, "pickup")
    assert.equal(pickup.isComplete, true)
  })

  it("combines flexible pickup with a delivery-only group as mixed", () => {
    const plan = buildFulfillmentPlan(
      cart(
        [line("item_delivery", "sp_delivery", "default"), flexibleLine()],
        ["so_domex", "so_flex_pickup"]
      ),
      [deliveryOption(), flexDelivery(), flexPickup()]
    )
    assert.equal(plan.mode, "mixed")
    assert.equal(plan.isComplete, true)
  })

  it("disables only the pickup option when its address is incomplete", () => {
    const pickup = flexPickup() as any
    pickup.service_zone.fulfillment_set.location.address.postal_code = ""
    const plan = buildFulfillmentPlan(cart([flexibleLine()]), [
      flexDelivery(),
      pickup,
    ])
    assert.deepEqual(
      plan.groups[0].eligibleOptions.map((option) => option.id),
      ["so_flex_domex"]
    )
    assert.equal(plan.groups[0].options.length, 2)
    assert.equal(plan.groups[0].configurationError, null)
  })

  it("reports a configuration error when nothing is configured for the group", () => {
    const plan = buildFulfillmentPlan(cart([flexibleLine()]), [deliveryOption()])
    assert.match(
      plan.groups[0].configurationError ?? "",
      /home delivery or store pickup/i
    )
  })

  it("treats flexible items as delivery until a method name says otherwise", () => {
    const items = [flexibleLine()]
    assert.equal(deriveFulfillmentModeFromItems(items), "delivery-only")
    assert.equal(deriveFulfillmentModeFromItems(items, []), "delivery-only")
    assert.equal(
      deriveFulfillmentModeFromItems(items, [{ name: "Store Pickup" }]),
      "pickup-only"
    )
    assert.equal(
      deriveFulfillmentModeFromItems(items, [{ name: "Domex Home Delivery" }]),
      "delivery-only"
    )
    assert.equal(
      resolveFulfillmentMode({
        items,
        shippingMethods: [{ name: "Store Pickup" }],
      }),
      "pickup-only"
    )
  })

  it("recognises pickup shipping-method names and exposes the next-day notice", () => {
    assert.equal(isPickupMethodName("Store Pickup"), true)
    assert.equal(isPickupMethodName("Store Pickup"), true)
    assert.equal(isPickupMethodName("Domex Home Delivery"), false)
    assert.equal(isPickupMethodName(null), false)
    assert.match(PICKUP_NEXT_DAY_NOTICE, /next day/i)
    assert.match(PICKUP_NEXT_DAY_NOTICE, /not on the same day/i)
  })

  it("normalises profile types", () => {
    assert.equal(profileKindFor(" Delivery-Or-Pickup "), "flexible")
    assert.equal(profileKindFor("pickup-only"), "pickup")
    assert.equal(profileKindFor("default"), "delivery")
    assert.equal(profileKindFor(undefined), "delivery")
  })
})

describe("hasCompletePickupAddress", () => {
  it("requires all operational address fields", () => {
    assert.equal(hasCompletePickupAddress(address()), true)
    assert.equal(
      hasCompletePickupAddress({ ...address(), province: "" }),
      false
    )
  })
})

function cart(items: any[], selectedOptionIds: string[] = []) {
  return {
    items,
    shipping_methods: selectedOptionIds.map((shipping_option_id, index) => ({
      id: `sm_${index}`,
      shipping_option_id,
    })),
  } as unknown as Pick<HttpTypes.StoreCart, "items" | "shipping_methods">
}

function line(id: string, profileId: string, profileType: string) {
  return {
    id,
    title: `Product ${id}`,
    product_title: `Product ${id}`,
    quantity: 1,
    requires_shipping: true,
    variant: {
      product: {
        shipping_profile: { id: profileId, type: profileType },
      },
    },
  }
}

function deliveryOption() {
  return {
    id: "so_domex",
    name: "Domex Delivery",
    shipping_profile_id: "sp_delivery",
    provider_id: "cba-domex_standard",
    price_type: "flat",
    amount: 400,
    insufficient_inventory: false,
    service_zone: { fulfillment_set: { type: "shipping" } },
  } as unknown as HttpTypes.StoreCartShippingOption
}

function testDeliveryOption() {
  return {
    ...deliveryOption(),
    id: "so_test",
    provider_id: "manual_manual",
    data: { cba_test_fixture: true },
  } as unknown as HttpTypes.StoreCartShippingOption
}

function pickupOption() {
  return {
    id: "so_pickup",
    name: "CBA Main Warehouse",
    shipping_profile_id: "sp_pickup",
    provider_id: "manual_manual",
    price_type: "flat",
    amount: 0,
    insufficient_inventory: false,
    service_zone: {
      fulfillment_set: {
        type: "pickup",
        location: {
          id: "sloc_1",
          name: "CBA Main Warehouse",
          address: address(),
        },
      },
    },
  } as unknown as HttpTypes.StoreCartShippingOption
}

function address() {
  return {
    address_1: "1 Main Street",
    city: "Colombo",
    province: "Western",
    postal_code: "00100",
    country_code: "lk",
  }
}
