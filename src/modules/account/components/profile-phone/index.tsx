"use client"

import React, { useEffect, useActionState } from "react";

import SriLankanPhoneInput from "@modules/common/components/sri-lankan-phone-input"

import AccountInfo from "../account-info"
import { HttpTypes } from "@medusajs/types"
import {
  type PhoneUpdateActionState,
  updateCustomerPhone,
} from "@lib/data/customer"
import { notify } from "@lib/notifications"
import type { DeliveryPhoneTarget } from "@lib/util/delivery-phone"
import {
  validateSriLankanPhone,
} from "@lib/util/storefront-form-validation"

type MyInformationProps = {
  customer: HttpTypes.StoreCustomer
  deliveryTarget: DeliveryPhoneTarget | null
}

const initialState: PhoneUpdateActionState = {
  success: false,
  error: null,
  warning: null,
  updateDelivery: false,
}

const ProfilePhone: React.FC<MyInformationProps> = ({
  customer,
  deliveryTarget,
}) => {
  const [successState, setSuccessState] = React.useState(false)
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string>>({})

  const [state, formAction] = useActionState(updateCustomerPhone, initialState)

  const clearState = () => {
    setSuccessState(false)
  }

  useEffect(() => {
    setSuccessState(state.success)
    if (state.success && state.warning) {
      notify.warning(state.warning, { id: "profile-phone" })
    } else if (state.success) {
      notify.success("Phone number updated.", { id: "profile-phone" })
    } else if (state.error) {
      notify.error(state.error, "Could not update phone number.", {
        id: "profile-phone",
      })
    }
  }, [state])

  function validate(event: React.FormEvent<HTMLFormElement>) {
    const phone = String(new FormData(event.currentTarget).get("phone") ?? "")
    const error = validateSriLankanPhone(phone)
    setFieldErrors(error ? { phone: error } : {})
    if (error) {
      event.preventDefault()
    }
  }

  return (
    <form action={formAction} onSubmit={validate} className="w-full" noValidate>
      <AccountInfo
        label="Phone"
        currentInfo={`${customer.phone}`}
        isSuccess={successState}
        isError={!!state.error}
        errorMessage={state.error ?? undefined}
        clearState={clearState}
        data-testid="account-phone-editor"
      >
        <div className="grid grid-cols-1 gap-y-2">
          <SriLankanPhoneInput
            label="Phone"
            name="phone"
            required
            error={fieldErrors.phone}
            defaultValue={customer.phone ?? ""}
            onValueChange={(internationalValue) => {
              const error = validateSriLankanPhone(internationalValue)
              setFieldErrors(error ? { phone: error } : {})
            }}
            data-testid="phone-input"
          />
          {deliveryTarget && (
            <label className="mt-2 flex items-start gap-3">
              <input
                // Start from a fresh default when the saved numbers change.
                key={[deliveryTarget.id, deliveryTarget.phone, customer.phone].join()}
                type="checkbox"
                name="delivery_target"
                value={`${deliveryTarget.kind}:${deliveryTarget.id}`}
                // React resets the form after saving; keep the choice on error.
                defaultChecked={
                  state.error ? state.updateDelivery : deliveryTarget.followsProfile
                }
                className="mt-0.5 h-5 w-5 shrink-0 rounded border-gray-300 accent-brand"
                data-testid="update-delivery-phone-checkbox"
              />
              <span className="min-w-0 break-words">
                <span className="block font-medium text-ui-fg-base">
                  {deliveryTarget.kind === "address"
                    ? "Also use this number for my default shipping address"
                    : "Also use this number for my current order"}
                </span>
                <span className="block text-ui-fg-subtle">
                  {[
                    deliveryTarget.summary,
                    deliveryTarget.phone
                      ? `Current number: ${deliveryTarget.phone}`
                      : "No number saved",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </span>
            </label>
          )}
        </div>
      </AccountInfo>
    </form>
  )
}

export default ProfilePhone
