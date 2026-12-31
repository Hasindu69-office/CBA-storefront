"use client"

import {
  applyPromotionsSafe,
  calculateCartTaxes,
  placeOrder,
  saveCheckoutDetailsDetailed,
  setShippingMethod,
} from "@lib/data/cart"
import {
  listInstallmentPlans,
  selectCheckoutPayment,
  type SelectedInstallmentPlanSnapshot,
  type StoreInstallmentPlan,
} from "@lib/data/installments"
import { calculatePriceForShippingOption } from "@lib/data/fulfillment"
import {
  CBA_INSTALLMENT_METHOD_ID,
  isKoko,
  isInstallmentMethod,
  isManual,
  isStripeLike,
  isWebxpay,
  paymentInfoMap,
} from "@lib/constants"
import type { KokoCheckoutBranding } from "@lib/data/koko-branding"
import type { WebxpayCheckoutBranding } from "@lib/data/webxpay-branding"
import { notify } from "@lib/notifications"
import { convertToLocale } from "@lib/util/money"
import { mapAuthoritativeTotals } from "@lib/util/cart-totals"
import { calculateCartInstallmentPricing } from "@lib/util/installment-totals"
import {
  checkoutAddressErrorSummary,
  firstCheckoutAddressErrorField,
  validateCheckoutAddressFormData,
  type CheckoutAddressFieldName,
} from "@lib/util/checkout-address-validation"
import {
  sanitizePersonNameInput,
  sanitizePlaceNameInput,
  sanitizeSriLankanPhoneInput,
  validateEmail,
  validateSriLankanPhone,
  validateSriLankanPostalCode,
} from "@lib/util/storefront-form-validation"
import {
  normalizeSriLankanDistrict,
  SRI_LANKA_DISTRICTS,
} from "@lib/util/sri-lanka-districts"
import { getStoreCountryCode, localizedPath } from "@lib/util/routes"
import { HttpTypes } from "@medusajs/types"
import {
  ArrowRight,
  Bolt,
  BuildingTax,
  Cash,
  Clock,
  CreditCard,
  Envelope,
  LockClosedSolid,
  MapPin,
  ShieldCheck,
  ShoppingBag,
} from "@medusajs/icons"
import PlaceholderImage from "@modules/common/icons/placeholder-image"
import { checkoutDeliveryPhone } from "@lib/util/delivery-phone"
import SriLankanPhoneInput from "@modules/common/components/sri-lankan-phone-input"
import Radio from "@modules/common/components/radio"
import { CardElement, useElements, useStripe } from "@stripe/react-stripe-js"
import Image from "next/image"
import { useRouter, useSearchParams } from "next/navigation"
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
  type FormEvent,
  type RefObject,
  type ReactNode,
} from "react"
import CartProgress from "@modules/cart/templates/cart-progress"
import CartCouponForm from "@modules/cart/templates/cart-coupon-form"
import {
  hasAutomaticPromotions,
  manualCodesWithNewCoupon,
} from "@lib/util/coupon-promotions"
import {
  buildFulfillmentPlan,
  formatPickupAddress,
  isTestDeliveryOption,
  optionKindFor,
  PICKUP_NEXT_DAY_NOTICE,
  PICKUP_NEXT_DAY_SHORT,
  type FulfillmentMode,
  type FulfillmentPlan,
} from "@lib/util/fulfillment-plan"
import { linesFromCartLikeItems } from "@lib/analytics/meta-pixel"
import MetaInitiateCheckout from "@modules/analytics/meta-initiate-checkout"

type CbaCheckoutTemplateProps = {
  cart: HttpTypes.StoreCart
  customer: HttpTypes.StoreCustomer | null
  shippingMethods: HttpTypes.StoreCartShippingOption[]
  paymentMethods: HttpTypes.StorePaymentProvider[]
  webxpayBranding?: WebxpayCheckoutBranding | null
  kokoBranding?: KokoCheckoutBranding | null
}

type CbaCheckoutCart = HttpTypes.StoreCart & {
  discount_subtotal?: number | null
  metadata?: Record<string, unknown> | null
  promotions?: HttpTypes.StorePromotion[]
}

type CheckoutAddressFieldErrors = Partial<
  Record<CheckoutAddressFieldName, string>
>

type CheckoutValidationPopupState = {
  message: string
  firstField: CheckoutAddressFieldName | null
}

function money(amount: number | null | undefined, currencyCode: string) {
  return convertToLocale({
    amount: amount ?? 0,
    currency_code: currencyCode,
  })
}

function installmentMoney(
  amount: number | null | undefined,
  currencyCode: string
) {
  return convertToLocale({
    amount: amount ?? 0,
    currency_code: currencyCode,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
}

function lineTotal(item: HttpTypes.StoreCartLineItem, currencyCode: string) {
  return money(item.total ?? item.subtotal ?? 0, currencyCode)
}

function formatInstallmentRate(value: number) {
  const rate = Number(value)
  if (!Number.isFinite(rate)) {
    return ""
  }
  return `${
    Number.isInteger(rate)
      ? rate.toFixed(0)
      : rate.toFixed(2).replace(/0+$/, "").replace(/\.$/, "")
  }%`
}

function paymentTitle(
  providerId: string,
  webxpayBranding?: WebxpayCheckoutBranding | null,
  kokoBranding?: KokoCheckoutBranding | null
) {
  if (isWebxpay(providerId) && webxpayBranding?.label) {
    return webxpayBranding.label
  }
  if (isKoko(providerId) && kokoBranding?.label) {
    return kokoBranding.label
  }
  const mapped = paymentInfoMap[providerId]?.title
  if (mapped) {
    return mapped
  }
  if (/cash|cod/i.test(providerId)) return "Cash on Delivery"
  if (/payhere/i.test(providerId)) return "PayHere"
  if (/bank|manual/i.test(providerId)) return "Bank Transfer"
  return providerId.replace(/^pp_/, "").replace(/[_-]+/g, " ")
}

function paymentIcon(
  providerId: string,
  webxpayBranding?: WebxpayCheckoutBranding | null,
  kokoBranding?: KokoCheckoutBranding | null
) {
  if (isWebxpay(providerId) && webxpayBranding?.image_url) {
    return (
      <img
        src={webxpayBranding.image_url}
        alt={webxpayBranding.image_alt_text || "WEBXPAY"}
        className="h-6 w-10 object-contain"
      />
    )
  }
  if (isKoko(providerId) && kokoBranding?.image_url) {
    return (
      <img
        src={kokoBranding.image_url}
        alt={kokoBranding.image_alt_text || "Koko"}
        className="h-6 w-10 object-contain"
      />
    )
  }
  if (/cash|cod/i.test(providerId)) return <Cash />
  if (/bank|manual/i.test(providerId)) return <BuildingTax />
  return paymentInfoMap[providerId]?.icon ?? <CreditCard />
}

function selectedPaymentSession(cart: HttpTypes.StoreCart) {
  return cart.payment_collection?.payment_sessions?.find(
    (session) => session.status === "pending"
  )
}

function selectedInstallmentPlanId(
  cart: CbaCheckoutCart | HttpTypes.StoreCart
) {
  const value = (cart as CbaCheckoutCart).metadata?.cba_installment_plan_id
  return typeof value === "string" && value.startsWith("cbaip_") ? value : ""
}

function selectedInstallmentSnapshot(
  cart: CbaCheckoutCart | HttpTypes.StoreCart
) {
  const value = (cart as CbaCheckoutCart).metadata?.cba_installment_plan
  if (!value || typeof value !== "object" || Array.isArray(value)) return null
  const snapshot = value as Partial<SelectedInstallmentPlanSnapshot>
  return typeof snapshot.plan_id === "string" &&
    Number.isFinite(Number(snapshot.fee_percentage))
    ? (snapshot as SelectedInstallmentPlanSnapshot)
    : null
}

function selectedCheckoutPaymentMethod(
  cart: CbaCheckoutCart | HttpTypes.StoreCart,
  paymentMethods: HttpTypes.StorePaymentProvider[]
) {
  void paymentMethods
  const activeSession = selectedPaymentSession(cart as HttpTypes.StoreCart)
  if (
    isWebxpay(activeSession?.provider_id) &&
    selectedInstallmentPlanId(cart)
  ) {
    return CBA_INSTALLMENT_METHOD_ID
  }
  return activeSession?.provider_id ?? ""
}

/**
 * Rebuild payment-selection input after checkout details save.
 * Prefers live session provider, then cart metadata written by payment selection.
 */
function resolveCheckoutPaymentReselect(
  cart: HttpTypes.StoreCart,
  gateway: "webxpay" | "koko"
): {
  cartId: string
  providerId: string
  mode: "standard" | "installment"
  installmentPlanId?: string | null
} | null {
  const metadata = (cart.metadata ?? {}) as Record<string, unknown>
  const metadataProvider = String(
    metadata.cba_checkout_payment_provider_id ?? ""
  ).trim()
  const sessionProvider = String(
    selectedPaymentSession(cart)?.provider_id ?? ""
  ).trim()
  const providerId = sessionProvider || metadataProvider
  const matches =
    gateway === "webxpay" ? isWebxpay(providerId) : isKoko(providerId)
  if (!providerId || !matches) {
    return null
  }

  const installmentPlanId = selectedInstallmentPlanId(cart)
  if (gateway === "webxpay" && installmentPlanId) {
    return {
      cartId: cart.id,
      providerId,
      mode: "installment",
      installmentPlanId,
    }
  }

  return {
    cartId: cart.id,
    providerId,
    mode: "standard",
  }
}

function hasAddress(cart: HttpTypes.StoreCart) {
  return Boolean(
    !validateEmail(cart.email ?? "") &&
      cart.shipping_address?.first_name &&
      cart.shipping_address?.last_name &&
      cart.shipping_address?.address_1 &&
      cart.shipping_address?.city &&
      !validateSriLankanPostalCode(cart.shipping_address?.postal_code ?? "") &&
      !validateSriLankanPhone(cart.shipping_address?.phone ?? "")
  )
}

export default function CbaCheckoutTemplate({
  cart,
  customer,
  shippingMethods,
  paymentMethods,
  webxpayBranding = null,
  kokoBranding = null,
}: CbaCheckoutTemplateProps) {
  const activeSession = selectedPaymentSession(cart)
  const fulfillmentPlan = useMemo(
    () => buildFulfillmentPlan(cart, shippingMethods),
    [cart, shippingMethods]
  )
  const [selectedPaymentMethod, setSelectedPaymentMethod] = useState(
    selectedCheckoutPaymentMethod(cart, paymentMethods)
  )
  const [selectedInstallment, setSelectedInstallment] = useState(
    selectedInstallmentSnapshot(cart)
  )
  const [paymentPromotionNote, setPaymentPromotionNote] = useState<string | null>(
    null
  )
  const [cardComplete, setCardComplete] = useState(false)
  const addressFormRef = useRef<HTMLFormElement>(null)
  const [isSavingCheckoutDetails, setIsSavingCheckoutDetails] = useState(false)
  const [termsAccepted, setTermsAccepted] = useState(false)
  const [addressFieldErrors, setAddressFieldErrors] =
    useState<CheckoutAddressFieldErrors>({})
  const [addressFormError, setAddressFormError] = useState<string | null>(null)
  const [checkoutValidationPopup, setCheckoutValidationPopup] =
    useState<CheckoutValidationPopupState | null>(null)
  const [paymentPromotionPopup, setPaymentPromotionPopup] = useState<
    string | null
  >(null)

  // Shown only after the customer picks a payment method that drops a coupon.
  // Missing-field validation takes priority so two modals never stack.
  const showPaymentPromotionPopup = useCallback((message: string | null) => {
    const text = String(message ?? "").trim()
    setPaymentPromotionPopup(text || null)
  }, [])

  const metaCheckoutLines = useMemo(
    () => linesFromCartLikeItems(cart.items),
    [cart.items]
  )

  const validateAddressField = useCallback(
    (
      field: CheckoutAddressFieldName,
      event?: FormEvent<
        HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
      >
    ) => {
      const form = addressFormRef.current
      if (!form) return

      if (event?.currentTarget) {
        const input = event.currentTarget
        const sanitized = sanitizeCheckoutInput(field, input.value)
        if (sanitized !== input.value) {
          input.value = sanitized
        }
      }

      const validation = validateCheckoutAddressFormData(new FormData(form))
      const fieldError = validation.ok
        ? null
        : validation.fieldErrors[field] ?? null

      setAddressFieldErrors((current) => {
        const next = { ...current }
        if (fieldError) {
          next[field] = fieldError
        } else {
          delete next[field]
        }

        if (Object.keys(next).length === 0) {
          setAddressFormError(null)
        }

        return next
      })
    },
    []
  )

  const focusAddressField = useCallback(
    (field: CheckoutAddressFieldName | null) => {
      if (!field) return
      const element = addressFormRef.current?.querySelector<HTMLElement>(
        `[data-phone-input-for="${field}"], [name="${field}"]`
      )
      if (element instanceof HTMLElement) {
        element.focus()
        element.scrollIntoView({ block: "center", behavior: "smooth" })
      }
    },
    []
  )

  const showCheckoutValidationPopup = useCallback(
    (fieldErrors: CheckoutAddressFieldErrors) => {
      notify.dismiss("checkout-details")
      setCheckoutValidationPopup({
        message: checkoutAddressErrorSummary(fieldErrors),
        firstField: firstCheckoutAddressErrorField(fieldErrors),
      })
    },
    []
  )

  const reviewCheckoutValidationFields = useCallback(() => {
    const firstField = checkoutValidationPopup?.firstField ?? null
    setCheckoutValidationPopup(null)
    if (firstField) {
      window.requestAnimationFrame(() => focusAddressField(firstField))
    }
  }, [checkoutValidationPopup, focusAddressField])

  const saveCurrentCheckoutDetails = useCallback(async () => {
    const form = addressFormRef.current
    if (!form) {
      const message = "Delivery details are not ready."
      notify.error(message, message, { id: "checkout-details" })
      return message
    }

    const clientValidation = validateCheckoutAddressFormData(new FormData(form))
    if (!clientValidation.ok) {
      setAddressFieldErrors(clientValidation.fieldErrors)
      setAddressFormError(clientValidation.formError)
      showCheckoutValidationPopup(clientValidation.fieldErrors)
      return clientValidation.formError
    }

    setAddressFieldErrors({})
    setAddressFormError(null)
    setIsSavingCheckoutDetails(true)

    let result: Awaited<ReturnType<typeof saveCheckoutDetailsDetailed>>
    try {
      result = await saveCheckoutDetailsDetailed(null, new FormData(form))
    } catch (err) {
      result = {
        success: false,
        error:
          err instanceof Error
            ? err.message
            : "Could not save delivery details.",
      }
    } finally {
      setIsSavingCheckoutDetails(false)
    }

    if (!result.success) {
      if (result.fieldErrors && Object.keys(result.fieldErrors).length) {
        setAddressFieldErrors(result.fieldErrors)
        setAddressFormError(result.error)
        showCheckoutValidationPopup(result.fieldErrors)
      } else {
        notify.error(result.error, "Could not save delivery details.", {
          id: "checkout-details",
        })
      }
      return result.error
    }

    setAddressFieldErrors({})
    setAddressFormError(null)
    setCheckoutValidationPopup(null)
    if (result.addressSaveWarning) {
      notify.warning(result.addressSaveWarning, { id: "checkout-address-save" })
    } else {
      notify.dismiss("checkout-address-save")
    }
    notify.dismiss("checkout-details")
    return null
  }, [showCheckoutValidationPopup])

  return (
    <div className="content-container py-10 small:py-12">
      <MetaInitiateCheckout
        cartId={cart.id}
        currency={cart.currency_code}
        value={cart.total}
        lines={metaCheckoutLines}
      />
      <h1 className="text-center text-[32px] small:text-[36px] font-bold leading-tight text-[#111111]">
        Checkout
      </h1>
      <CartProgress currentStep={2} />

      <div className="mt-10 grid grid-cols-1 gap-6 small:grid-cols-[minmax(0,1fr)_360px] medium:grid-cols-[minmax(0,1fr)_400px]">
        <section className="rounded-md border border-gray-100 bg-white p-5 shadow-sm small:p-7">
          <ShippingInformationForm
            cart={cart}
            customer={customer}
            formRef={addressFormRef}
            isSaving={isSavingCheckoutDetails}
            saveCurrentCheckoutDetails={saveCurrentCheckoutDetails}
            fieldErrors={addressFieldErrors}
            formError={addressFormError}
            onFieldChange={validateAddressField}
            pickupOnly={fulfillmentPlan.mode === "pickup-only"}
          />
          <DeliveryMethodSelector
            cart={cart}
            plan={fulfillmentPlan}
            isSavingCheckoutDetails={isSavingCheckoutDetails}
            saveCurrentCheckoutDetails={saveCurrentCheckoutDetails}
          />
          <PaymentMethodSelector
            cart={cart}
            paymentMethods={paymentMethods}
            selectedPaymentMethod={selectedPaymentMethod}
            setSelectedPaymentMethod={setSelectedPaymentMethod}
            setSelectedInstallment={setSelectedInstallment}
            setCardComplete={setCardComplete}
            setPaymentPromotionNote={setPaymentPromotionNote}
            onPaymentPromotionRemoved={showPaymentPromotionPopup}
            isSavingCheckoutDetails={isSavingCheckoutDetails}
            saveCurrentCheckoutDetails={saveCurrentCheckoutDetails}
            webxpayBranding={webxpayBranding}
            kokoBranding={kokoBranding}
            fulfillmentReady={fulfillmentPlan.isComplete}
          />
          <div className="hidden small:block">
            <PlaceOrderControl
              cart={cart}
              selectedPaymentMethod={selectedPaymentMethod}
              cardComplete={cardComplete}
              isSavingCheckoutDetails={isSavingCheckoutDetails}
              saveCurrentCheckoutDetails={saveCurrentCheckoutDetails}
              termsAccepted={termsAccepted}
              setTermsAccepted={setTermsAccepted}
              webxpayBranding={webxpayBranding}
              kokoBranding={kokoBranding}
              fulfillmentReady={fulfillmentPlan.isComplete}
              fulfillmentMode={fulfillmentPlan.mode}
            />
          </div>
        </section>

        <aside className="flex flex-col gap-4 small:sticky small:top-24 small:self-start">
          <CheckoutOrderSummary
            cart={cart as CbaCheckoutCart}
            cardComplete={cardComplete}
            selectedPaymentMethod={selectedPaymentMethod}
            isSavingCheckoutDetails={isSavingCheckoutDetails}
            saveCurrentCheckoutDetails={saveCurrentCheckoutDetails}
            termsAccepted={termsAccepted}
            setTermsAccepted={setTermsAccepted}
            webxpayBranding={webxpayBranding}
            kokoBranding={kokoBranding}
            fulfillmentPlan={fulfillmentPlan}
            selectedInstallment={selectedInstallment}
            paymentPromotionNote={paymentPromotionNote}
          />
        </aside>
      </div>
      {checkoutValidationPopup && (
        <CheckoutValidationPopup
          message={checkoutValidationPopup.message}
          onReview={reviewCheckoutValidationFields}
        />
      )}
      {paymentPromotionPopup && !checkoutValidationPopup && (
        <CheckoutValidationPopup
          idPrefix="checkout-payment-promotion"
          title="Promotion not available"
          buttonLabel="Got it"
          message={paymentPromotionPopup}
          onReview={() => setPaymentPromotionPopup(null)}
        />
      )}
    </div>
  )
}

function CheckoutValidationPopup({
  message,
  onReview,
  title = "Complete the required details",
  buttonLabel = "Review fields",
  idPrefix = "checkout-validation",
}: {
  message: string
  onReview: () => void
  title?: string
  buttonLabel?: string
  idPrefix?: string
}) {
  const [isVisible, setIsVisible] = useState(false)
  const closeTimerRef = useRef<number | null>(null)

  useEffect(() => {
    const animationFrame = window.requestAnimationFrame(() => setIsVisible(true))

    return () => {
      window.cancelAnimationFrame(animationFrame)
      if (closeTimerRef.current) window.clearTimeout(closeTimerRef.current)
    }
  }, [])

  const closePopup = () => {
    if (closeTimerRef.current) return
    setIsVisible(false)
    closeTimerRef.current = window.setTimeout(onReview, 200)
  }

  return (
    <div
      className={`fixed inset-0 z-[100] flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px] transition-opacity duration-200 ease-out motion-reduce:transition-none ${
        isVisible ? "opacity-100" : "opacity-0"
      }`}
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) closePopup()
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${idPrefix}-title`}
        aria-describedby={`${idPrefix}-description`}
        onKeyDown={(event) => {
          if (event.key === "Escape") closePopup()
          if (event.key === "Tab") {
            event.preventDefault()
            event.currentTarget.querySelector<HTMLButtonElement>("button")?.focus()
          }
        }}
        className={`w-[calc(100vw-2.5rem)] max-w-md rounded-xl border border-rose-100 bg-white p-5 shadow-[0_24px_70px_rgba(17,24,39,0.28)] transition-[opacity,transform] duration-200 ease-out motion-reduce:transform-none motion-reduce:transition-none small:w-full small:p-6 ${
          isVisible
            ? "translate-y-0 scale-100 opacity-100"
            : "translate-y-2 scale-[0.97] opacity-0"
        }`}
      >
        <div className="flex items-start gap-3">
          <span
            aria-hidden="true"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-rose-50 text-lg font-black text-rose-600"
          >
            !
          </span>
          <div className="min-w-0">
            <h2
              id={`${idPrefix}-title`}
              className="text-lg font-bold text-[#252a33]"
            >
              {title}
            </h2>
            <p
              id={`${idPrefix}-description`}
              className="mt-2 text-sm leading-6 text-[#5f6878]"
            >
              {message}
            </p>
          </div>
        </div>
        <button
          type="button"
          autoFocus
          onClick={closePopup}
          className="mt-5 flex h-11 w-full items-center justify-center rounded-md bg-brand px-4 text-sm font-bold text-white transition-colors hover:bg-brand-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-brand/35 focus-visible:ring-offset-2"
        >
          {buttonLabel}
        </button>
      </div>
    </div>
  )
}

function ShippingInformationForm({
  cart,
  customer,
  formRef,
  isSaving,
  saveCurrentCheckoutDetails,
  fieldErrors,
  formError,
  onFieldChange,
  pickupOnly,
}: {
  cart: HttpTypes.StoreCart
  customer: HttpTypes.StoreCustomer | null
  formRef: RefObject<HTMLFormElement | null>
  isSaving: boolean
  saveCurrentCheckoutDetails: () => Promise<string | null>
  fieldErrors: CheckoutAddressFieldErrors
  formError: string | null
  onFieldChange: (
    field: CheckoutAddressFieldName,
    event?: FormEvent<
      HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
    >
  ) => void
  pickupOnly: boolean
}) {
  const defaultShippingAddress = customer?.addresses?.find(
    (address) => address.is_default_shipping
  )
  const defaultBillingAddress = customer?.addresses?.find(
    (address) => address.is_default_billing
  )
  // Account defaults are the checkout starting point. A cart retains an
  // address snapshot from earlier visits, which may be a stale manual address
  // and must not mask a newer default selected in the Address Book.
  const shippingAddress = defaultShippingAddress ?? cart.shipping_address
  const billingAddress = cart.billing_address?.address_1
    ? cart.billing_address
    : defaultBillingAddress
  const [selectedBillingAddressId, setSelectedBillingAddressId] = useState(
    billingAddress?.id ?? ""
  )
  // An empty selection is an explicit request for a new billing address, not
  // a fallback to the previously selected/default address.
  const selectedBillingAddress = selectedBillingAddressId
    ? customer?.addresses?.find(
        (address) => address.id === selectedBillingAddressId
      )
    : undefined
  // Billing normally follows shipping. Customers may opt out explicitly when
  // they need a different invoice address.
  const [sameAsShipping, setSameAsShipping] = useState(true)
  const initialFullName = [
    shippingAddress?.first_name,
    shippingAddress?.last_name,
  ]
    .filter(Boolean)
    .join(" ")
  const [isPending, startTransition] = useTransition()

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    startTransition(async () => {
      await saveCurrentCheckoutDetails()
    })
  }

  return (
    <form
      ref={formRef}
      onSubmit={handleSubmit}
      className="border-b border-gray-100 pb-6"
    >
      <SectionTitle
        icon={<MapPin className="text-brand" />}
        title={
          pickupOnly ? "Customer & Billing Information" : "Shipping Information"
        }
        subtitle={
          pickupOnly
            ? "Enter your contact and billing address for this pickup order"
            : "Enter your delivery details"
        }
      />
      {formError && (
        <p
          role="alert"
          className="mt-4 rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-[13px] font-semibold text-rose-700"
        >
          {formError}
        </p>
      )}
      <input type="hidden" name="shipping_address.country_code" value="lk" />
      <div className="mt-4 grid grid-cols-1 gap-4 medium:grid-cols-2">
        <Field
          label="Full Name"
          name="full_name"
          placeholder="Enter your full name"
          defaultValue={initialFullName || customer?.first_name || ""}
          required
          error={fieldErrors.full_name}
          onChange={(event) => onFieldChange("full_name", event)}
          onBlur={(event) => onFieldChange("full_name", event)}
        />
        <SriLankanPhoneInput
          label="Phone Number"
          name="shipping_address.phone"
          defaultValue={checkoutDeliveryPhone(customer, cart)}
          required
          error={fieldErrors["shipping_address.phone"]}
          onValueChange={(internationalValue) =>
            onFieldChange("shipping_address.phone", {
              currentTarget: { value: internationalValue },
            } as FormEvent<HTMLInputElement>)
          }
          onValueBlur={(internationalValue) =>
            onFieldChange("shipping_address.phone", {
              currentTarget: { value: internationalValue },
            } as FormEvent<HTMLInputElement>)
          }
        />
        <Field
          label="Email Address"
          name="email"
          type="email"
          placeholder="Enter your email address"
          defaultValue={cart.email ?? customer?.email ?? ""}
          required
          className="medium:col-span-2"
          icon={<Envelope />}
          error={fieldErrors.email}
          onChange={(event) => onFieldChange("email", event)}
          onBlur={(event) => onFieldChange("email", event)}
        />
        <Field
          label="Street Address"
          name="shipping_address.address_1"
          placeholder="Enter your street address"
          defaultValue={shippingAddress?.address_1 ?? ""}
          required
          className="medium:col-span-2"
          error={fieldErrors["shipping_address.address_1"]}
          onChange={(event) =>
            onFieldChange("shipping_address.address_1", event)
          }
          onBlur={(event) => onFieldChange("shipping_address.address_1", event)}
        />
        <Field
          label="Apartment, suite, unit, etc. (optional)"
          name="shipping_address.address_2"
          placeholder="Enter apartment, suite, unit, etc."
          defaultValue={shippingAddress?.address_2 ?? ""}
          className="medium:col-span-2"
        />
        <Field
          label="City"
          name="shipping_address.city"
          placeholder="Select city"
          defaultValue={shippingAddress?.city ?? ""}
          required
          error={fieldErrors["shipping_address.city"]}
          onChange={(event) => onFieldChange("shipping_address.city", event)}
          onBlur={(event) => onFieldChange("shipping_address.city", event)}
        />
        <DistrictSelect
          label="District"
          name="shipping_address.province"
          defaultValue={shippingAddress?.province ?? ""}
          required
          error={fieldErrors["shipping_address.province"]}
          onChange={(event) =>
            onFieldChange("shipping_address.province", event)
          }
          onBlur={(event) => onFieldChange("shipping_address.province", event)}
        />
        <Field
          label="Postal Code"
          name="shipping_address.postal_code"
          placeholder="Enter postal code"
          defaultValue={shippingAddress?.postal_code ?? ""}
          required
          maxLength={5}
          inputMode="numeric"
          error={fieldErrors["shipping_address.postal_code"]}
          onChange={(event) =>
            onFieldChange("shipping_address.postal_code", event)
          }
          onBlur={(event) =>
            onFieldChange("shipping_address.postal_code", event)
          }
        />
        <label className="flex flex-col gap-1.5 medium:col-span-2">
          <span className="text-[12px] font-semibold text-[#252a33]">
            Delivery Instructions (optional)
          </span>
          <textarea
            name="delivery_instructions"
            defaultValue={String(
              (cart as CbaCheckoutCart).metadata?.cba_delivery_instructions ??
                ""
            )}
            rows={3}
            maxLength={500}
            placeholder="Add delivery notes (e.g. gate code, landmark, preferred time)"
            aria-invalid={Boolean(fieldErrors.delivery_instructions)}
            aria-describedby={
              fieldErrors.delivery_instructions
                ? "delivery_instructions-error"
                : undefined
            }
            onChange={(event) => onFieldChange("delivery_instructions", event)}
            onBlur={(event) => onFieldChange("delivery_instructions", event)}
            className={`min-h-[64px] rounded-md border px-4 py-3 text-[13px] outline-none transition placeholder:text-[#9aa1af] focus:border-brand ${
              fieldErrors.delivery_instructions
                ? "border-rose-300 bg-rose-50/40"
                : "border-gray-200"
            }`}
          />
          {fieldErrors.delivery_instructions && (
            <span
              id="delivery_instructions-error"
              className="text-[12px] font-medium text-rose-600"
            >
              {fieldErrors.delivery_instructions}
            </span>
          )}
        </label>
      </div>
      <div className="mt-6 border-t border-gray-100 pt-5">
        <label className="flex items-center gap-2 text-[13px] font-medium text-[#4b5260]">
          <input
            type="checkbox"
            name="same_as_billing"
            checked={sameAsShipping}
            onChange={(event) => setSameAsShipping(event.currentTarget.checked)}
            className="h-4 w-4 rounded border-gray-300 accent-brand"
          />
          Billing address is the same as shipping address
        </label>
        {!sameAsShipping && (
          <div
            key={selectedBillingAddressId || "manual-billing-address"}
            className="mt-4 grid grid-cols-1 gap-4 medium:grid-cols-2"
          >
            <input type="hidden" name="billing_address.country_code" value="lk" />
            {customer && customer.addresses.length > 0 && (
              <label className="flex flex-col gap-1.5 medium:col-span-2">
                <span className="text-[12px] font-semibold text-[#252a33]">Use a saved billing address</span>
                <select
                  name="billing_address_id"
                  value={selectedBillingAddressId}
                  onChange={(event) => setSelectedBillingAddressId(event.currentTarget.value)}
                  className="h-11 rounded-md border border-gray-200 bg-white px-3 text-[13px] outline-none focus:border-brand"
                >
                  <option value="">Enter a different billing address below</option>
                  {customer.addresses.map((address) => (
                    <option key={address.id} value={address.id}>
                      {address.first_name} {address.last_name} — {address.address_1}, {address.city}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <Field label="Billing first name" name="billing_address.first_name" placeholder="Enter first name" defaultValue={selectedBillingAddress?.first_name ?? ""} required />
            <Field label="Billing last name" name="billing_address.last_name" placeholder="Enter last name" defaultValue={selectedBillingAddress?.last_name ?? ""} required />
            <Field label="Billing street address" name="billing_address.address_1" placeholder="Enter street address" defaultValue={selectedBillingAddress?.address_1 ?? ""} required className="medium:col-span-2" />
            <Field label="Apartment, suite, unit, etc. (optional)" name="billing_address.address_2" placeholder="Enter apartment, suite, unit, etc." defaultValue={selectedBillingAddress?.address_2 ?? ""} className="medium:col-span-2" />
            <Field label="Billing city" name="billing_address.city" placeholder="Enter city" defaultValue={selectedBillingAddress?.city ?? ""} required />
            <DistrictSelect
              label="Billing district"
              name="billing_address.province"
              defaultValue={selectedBillingAddress?.province ?? ""}
              required
            />
            <Field label="Billing company (optional)" name="billing_address.company" placeholder="Enter company" defaultValue={selectedBillingAddress?.company ?? ""} />
            <Field label="Billing postal code" name="billing_address.postal_code" placeholder="Enter postal code" defaultValue={selectedBillingAddress?.postal_code ?? ""} required maxLength={5} inputMode="numeric" />
            <SriLankanPhoneInput label="Billing phone number" name="billing_address.phone" defaultValue={selectedBillingAddress?.phone ?? ""} required />
          </div>
        )}
      </div>
      <div className="mt-4 flex flex-col gap-3 small:flex-row small:items-center small:justify-between">
        {customer && (
          <label className="flex items-center gap-2 text-[13px] font-medium text-[#4b5260]">
            <input
              type="checkbox"
              name="save_address"
              className="h-4 w-4 rounded border-gray-300 accent-brand"
            />
            Save this address for future orders
          </label>
        )}
        {(isSaving || isPending) && (
          <span className="text-[13px] font-semibold text-[#6b7280]">
            Saving delivery details...
          </span>
        )}
      </div>
    </form>
  )
}

function Field({
  label,
  name,
  placeholder,
  defaultValue,
  type = "text",
  required,
  className = "",
  icon,
  error,
  onChange,
  onBlur,
  maxLength,
  inputMode,
}: {
  label: string
  name: string
  placeholder: string
  defaultValue?: string
  type?: string
  required?: boolean
  className?: string
  icon?: ReactNode
  error?: string
  onChange?: (event: FormEvent<HTMLInputElement>) => void
  onBlur?: (event: FormEvent<HTMLInputElement>) => void
  maxLength?: number
  inputMode?:
    | "none"
    | "text"
    | "tel"
    | "url"
    | "email"
    | "numeric"
    | "decimal"
    | "search"
}) {
  const errorId = `${name.replace(/[^A-Za-z0-9_-]+/g, "-")}-error`
  return (
    <label className={`flex flex-col gap-1.5 ${className}`}>
      <span className="text-[12px] font-semibold text-[#252a33]">
        {label} {required && <span className="text-brand">*</span>}
      </span>
      <span className="relative">
        {icon && (
          <span className="absolute left-3 top-1/2 flex h-4 w-4 -translate-y-1/2 items-center justify-center text-[#8b93a3]">
            {icon}
          </span>
        )}
        <input
          type={type}
          name={name}
          defaultValue={defaultValue}
          required={required}
          placeholder={placeholder}
          maxLength={maxLength}
          inputMode={inputMode}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? errorId : undefined}
          onChange={onChange}
          onBlur={onBlur}
          className={`h-10 w-full rounded-md border px-4 text-[13px] outline-none transition placeholder:text-[#9aa1af] focus:border-brand ${
            icon ? "pl-10" : ""
          } ${error ? "border-rose-300 bg-rose-50/40" : "border-gray-200"}`}
        />
      </span>
      {error && (
        <span id={errorId} className="text-[12px] font-medium text-rose-600">
          {error}
        </span>
      )}
    </label>
  )
}

function DistrictSelect({
  label,
  name,
  defaultValue,
  required,
  className = "",
  error,
  onChange,
  onBlur,
}: {
  label: string
  name: string
  defaultValue?: string
  required?: boolean
  className?: string
  error?: string
  onChange?: (event: FormEvent<HTMLSelectElement>) => void
  onBlur?: (event: FormEvent<HTMLSelectElement>) => void
}) {
  const errorId = `${name.replace(/[^A-Za-z0-9_-]+/g, "-")}-error`
  const selectedDistrict = normalizeSriLankanDistrict(defaultValue) ?? ""

  return (
    <label className={`flex flex-col gap-1.5 ${className}`}>
      <span className="text-[12px] font-semibold text-[#252a33]">
        {label} {required && <span className="text-brand">*</span>}
      </span>
      <select
        name={name}
        defaultValue={selectedDistrict}
        required={required}
        aria-invalid={Boolean(error)}
        aria-describedby={error ? errorId : undefined}
        onChange={onChange}
        onBlur={onBlur}
        className={`h-10 w-full rounded-md border bg-white px-3 text-[13px] text-[#252a33] outline-none transition focus:border-brand ${
          error ? "border-rose-300 bg-rose-50/40" : "border-gray-200"
        }`}
      >
        <option value="" disabled>
          Select district
        </option>
        {SRI_LANKA_DISTRICTS.map((district) => (
          <option key={district} value={district}>
            {district}
          </option>
        ))}
      </select>
      {error && (
        <span id={errorId} className="text-[12px] font-medium text-rose-600">
          {error}
        </span>
      )}
    </label>
  )
}

function sanitizeCheckoutInput(field: CheckoutAddressFieldName, value: string) {
  if (field === "full_name") return sanitizePersonNameInput(value)
  if (
    field === "shipping_address.city" ||
    field === "shipping_address.province"
  ) {
    return sanitizePlaceNameInput(value)
  }
  if (field === "shipping_address.phone") {
    return sanitizeSriLankanPhoneInput(value)
  }
  if (field === "shipping_address.postal_code") {
    return value.replace(/\D/g, "").slice(0, 5)
  }
  return value
}

function DeliveryMethodSelector({
  cart,
  plan,
  isSavingCheckoutDetails,
  saveCurrentCheckoutDetails,
}: {
  cart: HttpTypes.StoreCart
  plan: FulfillmentPlan
  isSavingCheckoutDetails: boolean
  saveCurrentCheckoutDetails: () => Promise<string | null>
}) {
  const router = useRouter()
  const searchParams = useSearchParams()
  const deliverySectionRef = useRef<HTMLDivElement>(null)
  const [isPending, startTransition] = useTransition()
  const [selectedByProfile, setSelectedByProfile] = useState<
    Record<string, string>
  >(() =>
    Object.fromEntries(
      plan.groups.map((group) => [
        group.profileId,
        group.selectedOption?.id ?? "",
      ])
    )
  )
  const [actionError, setActionError] = useState<string | null>(null)
  const [calculatedPrices, setCalculatedPrices] = useState<
    Record<string, number>
  >({})

  useEffect(() => {
    setSelectedByProfile(
      Object.fromEntries(
        plan.groups.map((group) => [
          group.profileId,
          group.selectedOption?.id ?? "",
        ])
      )
    )
  }, [plan])

  useEffect(() => {
    const calculatedMethods = plan.groups.flatMap((group) =>
      group.eligibleOptions.filter(
        (method) => method.price_type === "calculated"
      )
    )
    if (!calculatedMethods.length) {
      setCalculatedPrices({})
      return
    }

    let active = true
    Promise.allSettled(
      calculatedMethods.map((method) =>
        calculatePriceForShippingOption(method.id, cart.id)
      )
    ).then((results) => {
      if (!active) return
      const prices: Record<string, number> = {}
      results.forEach((result, index) => {
        if (
          result.status === "fulfilled" &&
          typeof result.value?.amount === "number"
        ) {
          prices[calculatedMethods[index].id] = result.value.amount
        }
      })
      setCalculatedPrices(prices)
    })

    return () => {
      active = false
    }
  }, [cart.id, plan])

  useEffect(() => {
    if (
      searchParams.get("section") !== "delivery" &&
      window.location.hash !== "#delivery-methods"
    ) {
      return
    }

    const frame = window.requestAnimationFrame(() => {
      deliverySectionRef.current?.scrollIntoView({
        behavior: "smooth",
        block: "start",
      })
      deliverySectionRef.current?.focus({ preventScroll: true })
    })

    return () => window.cancelAnimationFrame(frame)
  }, [searchParams])

  const selectMethod = (profileId: string, methodId: string) => {
    const previous = selectedByProfile[profileId] ?? ""
    // Re-clicking the active option must not trigger redundant cart mutations.
    if (previous === methodId) return
    setActionError(null)
    setSelectedByProfile((current) => ({ ...current, [profileId]: methodId }))
    startTransition(async () => {
      try {
        const checkoutDetailsError = await saveCurrentCheckoutDetails()
        if (checkoutDetailsError) {
          setSelectedByProfile((current) => ({
            ...current,
            [profileId]: previous,
          }))
          setActionError("Complete the highlighted delivery details first.")
          return
        }

        await setShippingMethod({ cartId: cart.id, shippingMethodId: methodId })
        router.refresh()
      } catch (err) {
        setSelectedByProfile((current) => ({
          ...current,
          [profileId]: previous,
        }))
        const message =
          err instanceof Error && err.message
            ? err.message
            : "Could not set fulfillment method. Please try again."
        setActionError(message)
        notify.error(err, "Could not set fulfillment method.", {
          id: "checkout-shipping",
        })
      }
    })
  }

  const hasPickupOnlyGroup = plan.groups.some((group) => group.kind === "pickup")
  const hasFlexiblePickupSelected = plan.groups.some(
    (group) => group.kind === "flexible" && group.selectedKind === "pickup"
  )

  return (
    <div
      id="delivery-methods"
      ref={deliverySectionRef}
      tabIndex={-1}
      aria-label="Fulfillment Method"
      className="scroll-mt-24 border-b border-gray-100 py-6 outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
    >
      <SectionTitle
        icon={<ShoppingBag className="text-brand" />}
        title="Fulfillment Method"
        subtitle={
          plan.mode === "pickup-only"
            ? "Confirm where you will collect your order"
            : plan.mode === "mixed"
            ? hasPickupOnlyGroup
              ? "Your order requires delivery and store pickup"
              : "Review how each part of your order will be fulfilled"
            : plan.mode === "flexible"
            ? "Choose home delivery or store pickup"
            : "Select your preferred delivery option"
        }
      />
      {hasPickupOnlyGroup && (
        <div className="mt-4 rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-[13px] text-amber-900">
          <p className="font-bold">
            {plan.groups.some((group) => group.kind !== "pickup")
              ? "This order will be fulfilled in two parts."
              : "This order is not eligible for delivery."}
          </p>
          <p className="mt-1 font-medium">
            Pickup-only products must be collected from the selected CBA
            location. Collection and transport are the customer&apos;s
            responsibility.
          </p>
          <p className="mt-1 font-bold">{PICKUP_NEXT_DAY_NOTICE}</p>
        </div>
      )}
      {hasFlexiblePickupSelected && !hasPickupOnlyGroup && (
        <div
          role="status"
          className="mt-4 rounded-md border border-sky-200 bg-sky-50 px-4 py-3 text-[13px] font-medium text-sky-900"
        >
          <p>
            You chose store pickup. Collection and transport are the
            customer&apos;s responsibility.
          </p>
          <p className="mt-1 font-bold">{PICKUP_NEXT_DAY_NOTICE}</p>
        </div>
      )}
      <div className="mt-4 flex flex-col gap-5">
        {plan.groups.map((group) => (
          <div key={group.profileId}>
            <div className="mb-3">
              <p className="text-[13px] font-bold text-[#252a33]">
                {group.kind === "pickup"
                  ? "Store pickup"
                  : group.kind === "flexible"
                  ? "Home delivery or store pickup"
                  : "Domex delivery"}
              </p>
              <ul className="mt-1 list-inside list-disc text-[12px] text-[#6b7280]">
                {group.items.map((item) => (
                  <li key={item.id}>
                    {item.product_title ?? item.title} × {item.quantity}
                  </li>
                ))}
              </ul>
            </div>
            <div
              role="radiogroup"
              aria-label={
                group.kind === "pickup"
                  ? "Pickup location"
                  : group.kind === "flexible"
                  ? "Delivery or pickup method"
                  : "Delivery method"
              }
              className="grid grid-cols-1 gap-3 medium:grid-cols-2"
            >
              {group.options.map((method, index) => {
                const checked = selectedByProfile[group.profileId] === method.id
                const price =
                  method.price_type === "flat"
                    ? method.amount ?? 0
                    : calculatedPrices[method.id]
                const isPickup = optionKindFor(method) === "pickup"
                const isFree = !isPickup && Number(price ?? 0) <= 0
                const isTestDelivery = isTestDeliveryOption(method)
                const calculationUnavailable =
                  method.price_type === "calculated" &&
                  typeof price !== "number"
                const isEligible = group.eligibleOptions.some(
                  (option) => option.id === method.id
                )
                const address = isPickup ? formatPickupAddress(method) : ""

                return (
                  <button
                    key={method.id}
                    type="button"
                    role="radio"
                    aria-checked={checked}
                    onClick={() => selectMethod(group.profileId, method.id)}
                    disabled={
                      isPending ||
                      isSavingCheckoutDetails ||
                      !isEligible ||
                      calculationUnavailable
                    }
                    className={`flex min-h-[76px] items-center gap-3 rounded-md border px-4 py-2.5 text-left xsmall:gap-4 transition ${
                      checked
                        ? "border-brand bg-brand/5"
                        : "border-gray-200 hover:border-brand/60"
                    } disabled:cursor-not-allowed disabled:opacity-60`}
                  >
                    <Radio checked={checked} />
                    <span className="flex h-9 w-6 shrink-0 items-center justify-center text-[#7b8493] xsmall:w-9">
                      {isPickup ? (
                        <MapPin />
                      ) : index === 0 ? (
                        <ShoppingBag />
                      ) : (
                        <Bolt />
                      )}
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col gap-1 xsmall:flex-row xsmall:items-center xsmall:gap-4">
                      <span className="min-w-0 xsmall:flex-1">
                        <span className="block text-[13px] font-bold text-[#252a33]">
                          {method.name}
                        </span>
                        <span className="block text-[12px] text-[#6b7280]">
                          {isPickup ? (
                            address ? (
                              <>
                                {address}
                                <span className="hidden xsmall:inline">
                                  {" "}
                                  ·{" "}
                                </span>
                                <span className="block xsmall:inline">
                                  {PICKUP_NEXT_DAY_SHORT}
                                </span>
                              </>
                            ) : (
                              "Pickup address unavailable"
                            )
                          ) : isTestDelivery ? (
                            "Test delivery option"
                          ) : (
                            "Delivered by Domex"
                          )}
                        </span>
                      </span>
                      <span
                        className={`text-[12px] font-bold ${
                          isFree ? "text-[#25a244]" : "text-[#252a33]"
                        }`}
                      >
                        {isPickup
                          ? "SELF COLLECTION"
                          : price === undefined
                          ? "Unavailable"
                          : isFree
                          ? "FREE"
                          : money(price, cart.currency_code)}
                      </span>
                    </span>
                  </button>
                )
              })}
            </div>
            {group.configurationError && (
              <p
                className="mt-3 rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-[13px] font-semibold text-rose-700"
                role="alert"
              >
                {group.configurationError}
              </p>
            )}
          </div>
        ))}
      </div>
      {actionError && (
        <p
          role="status"
          aria-live="polite"
          className="mt-3 rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-[13px] font-semibold text-rose-700"
        >
          {actionError}
        </p>
      )}
    </div>
  )
}

function PaymentMethodSelector({
  cart,
  paymentMethods,
  selectedPaymentMethod,
  setSelectedPaymentMethod,
  setSelectedInstallment,
  setCardComplete,
  setPaymentPromotionNote,
  onPaymentPromotionRemoved,
  isSavingCheckoutDetails,
  saveCurrentCheckoutDetails,
  webxpayBranding,
  kokoBranding,
  fulfillmentReady,
}: {
  cart: HttpTypes.StoreCart
  paymentMethods: HttpTypes.StorePaymentProvider[]
  selectedPaymentMethod: string
  setSelectedPaymentMethod: (method: string) => void
  setSelectedInstallment: (plan: SelectedInstallmentPlanSnapshot | null) => void
  setCardComplete: (complete: boolean) => void
  setPaymentPromotionNote: (message: string | null) => void
  /** Called with the backend message when a coupon was dropped (or null to clear). */
  onPaymentPromotionRemoved: (message: string | null) => void
  isSavingCheckoutDetails: boolean
  saveCurrentCheckoutDetails: () => Promise<string | null>
  webxpayBranding?: WebxpayCheckoutBranding | null
  kokoBranding?: KokoCheckoutBranding | null
  fulfillmentReady: boolean
}) {
  const router = useRouter()
  const activeSession = selectedPaymentSession(cart)
  const [isPending, startTransition] = useTransition()
  const [installmentPlans, setInstallmentPlans] = useState<
    StoreInstallmentPlan[]
  >([])
  const [installmentEligible, setInstallmentEligible] = useState(false)
  const [installmentLoadError, setInstallmentLoadError] = useState("")
  const [actionError, setActionError] = useState<string | null>(null)
  const [cardError, setCardError] = useState<string | null>(null)
  const paymentMutationRef = useRef(false)
  const [selectedPlanId, setSelectedPlanId] = useState(
    selectedInstallmentPlanId(cart)
  )
  const webxpayMethod = paymentMethods.find((method) => isWebxpay(method.id))
  const showInstallments =
    Boolean(webxpayMethod) && installmentEligible && installmentPlans.length > 0
  const hasSelectedDelivery = fulfillmentReady

  useEffect(() => {
    let alive = true
    listInstallmentPlans({
      cartId: cart.id,
      cartTotal: cart.total,
    })
      .then((result) => {
        if (!alive) return
        setInstallmentPlans(result.installment_plans)
        setInstallmentEligible(result.cart_eligibility?.eligible ?? false)
        setInstallmentLoadError(
          result.cart_eligibility?.eligible === false
            ? result.cart_eligibility.reason ?? ""
            : ""
        )
      })
      .catch((error) => {
        if (!alive) return
        setInstallmentPlans([])
        setInstallmentEligible(false)
        setInstallmentLoadError(
          error instanceof Error
            ? error.message
            : "Installment plans could not be loaded."
        )
      })
    return () => {
      alive = false
    }
  }, [
    cart.id,
    cart.total,
    cart.shipping_total,
    cart.discount_total,
  ])

  useEffect(() => {
    setSelectedPlanId(selectedInstallmentPlanId(cart))
  }, [cart])

  const selectPayment = (providerId: string) => {
    if (paymentMutationRef.current || isPending || isSavingCheckoutDetails) return
    paymentMutationRef.current = true
    const previousMethod = selectedPaymentMethod
    const previousPlanId = selectedPlanId
    const previousInstallment = selectedInstallmentSnapshot(cart)
    setActionError(null)
    setCardComplete(false)
    setSelectedPaymentMethod(providerId)
    setSelectedPlanId("")
    setSelectedInstallment(null)
    startTransition(async () => {
      try {
        const checkoutDetailsError = await saveCurrentCheckoutDetails()
        if (checkoutDetailsError) {
          setActionError("Complete the highlighted delivery details first.")
          return
        }
        if (!hasSelectedDelivery) {
          setActionError(
            "Select a method for every fulfillment group before choosing payment."
          )
          return
        }

        const result = await selectCheckoutPayment({
          cartId: cart.id,
          providerId,
          mode: "standard",
        })
        setSelectedPaymentMethod(result.provider_id)
        setSelectedPlanId("")
        setSelectedInstallment(null)
        const promoMessage =
          result.removed_promotion_codes?.length
            ? result.promotion_message ??
              "A coupon was removed because it does not apply to this payment method."
            : null
        setPaymentPromotionNote(promoMessage)
        onPaymentPromotionRemoved(promoMessage)
        router.refresh()
      } catch (err) {
        setSelectedPaymentMethod(previousMethod)
        setSelectedPlanId(previousPlanId)
        setSelectedInstallment(previousInstallment)
        setActionError("Could not set payment method. Please try again.")
        notify.error(err, "Could not set payment method.", {
          id: "checkout-payment",
        })
      } finally {
        paymentMutationRef.current = false
      }
    })
  }

  const selectInstallmentPayment = () => {
    if (isPending || isSavingCheckoutDetails) return
    setActionError(null)
    setCardComplete(false)
    setSelectedPaymentMethod(CBA_INSTALLMENT_METHOD_ID)
  }

  const selectPlan = (planId: string) => {
    if (paymentMutationRef.current || isPending || isSavingCheckoutDetails || !webxpayMethod) return
    paymentMutationRef.current = true
    const previousPlanId = selectedPlanId
    const previousMethod = selectedPaymentMethod
    const previousInstallment = selectedInstallmentSnapshot(cart)
    setActionError(null)
    setSelectedPlanId(planId)
    setSelectedPaymentMethod(CBA_INSTALLMENT_METHOD_ID)
    startTransition(async () => {
      try {
        const checkoutDetailsError = await saveCurrentCheckoutDetails()
        if (checkoutDetailsError) {
          setSelectedPlanId(previousPlanId)
          setActionError("Complete the highlighted delivery details first.")
          return
        }
        if (!hasSelectedDelivery) {
          setActionError(
            "Select a method for every fulfillment group before choosing an installment plan."
          )
          return
        }

        const result = await selectCheckoutPayment({
          cartId: cart.id,
          providerId: webxpayMethod.id,
          mode: "installment",
          installmentPlanId: planId,
        })
        setSelectedPlanId(result.selected_installment_plan?.plan_id ?? "")
        setSelectedInstallment(result.selected_installment_plan)
        setSelectedPaymentMethod(CBA_INSTALLMENT_METHOD_ID)
        const promoMessage =
          result.removed_promotion_codes?.length
            ? result.promotion_message ??
              "A coupon was removed because it does not apply to this payment method."
            : null
        setPaymentPromotionNote(promoMessage)
        onPaymentPromotionRemoved(promoMessage)
        router.refresh()
      } catch (err) {
        setSelectedPlanId(previousPlanId)
        setSelectedPaymentMethod(previousMethod)
        setSelectedInstallment(previousInstallment)
        setActionError("Could not select installment plan. Please try again.")
        notify.error(err, "Could not select installment plan.", {
          id: "checkout-payment",
        })
      } finally {
        paymentMutationRef.current = false
      }
    })
  }

  return (
    <div className="pt-6">
      <SectionTitle
        icon={<CreditCard className="text-brand" />}
        title="Payment Method"
        subtitle="Choose a secure payment option"
      />
      <div
        role="radiogroup"
        aria-label="Payment method"
        className="mt-4 flex flex-nowrap justify-center gap-2 small:gap-3"
      >
        {paymentMethods.map((method) => {
          const checked = selectedPaymentMethod === method.id
          const title = paymentTitle(method.id, webxpayBranding, kokoBranding)
          return (
            <div key={method.id} className="contents">
              <PaymentMethodTile
                label={title}
                checked={checked}
                onClick={() => selectPayment(method.id)}
                disabled={isPending || isSavingCheckoutDetails}
                icon={paymentIcon(method.id, webxpayBranding, kokoBranding)}
              />
              {isWebxpay(method.id) && showInstallments && (
                <PaymentMethodTile
                  label="Installment Plans"
                  checked={isInstallmentMethod(selectedPaymentMethod)}
                  disabled={isPending || isSavingCheckoutDetails}
                  onClick={selectInstallmentPayment}
                  icon={<CreditCard />}
                  showLabel
                />
              )}
            </div>
          )
        })}
      </div>

      {isStripeLike(selectedPaymentMethod) &&
        activeSession?.provider_id === selectedPaymentMethod && (
          <div className="mt-3 rounded-md border border-gray-200 bg-white px-4 py-4">
            <CardElement
              options={{
                style: {
                  base: {
                    fontFamily: "var(--font-body), sans-serif",
                    color: "#252a33",
                    "::placeholder": { color: "#9aa1af" },
                  },
                },
                classes: {
                  base: "rounded-md border border-gray-200 px-4 py-3",
                },
              }}
              onChange={(event) => {
                setCardComplete(event.complete)
                if (event.error?.message) {
                  setCardError(event.error.message)
                } else {
                  setCardError(null)
                }
              }}
            />
            {cardError && (
              <p
                role="status"
                aria-live="polite"
                className="mt-2 text-[12px] font-medium text-rose-600"
              >
                {cardError}
              </p>
            )}
          </div>
        )}

      {isInstallmentMethod(selectedPaymentMethod) && showInstallments && (
        <InstallmentPlanSelector
          plans={installmentPlans}
          selectedPlanId={selectedPlanId}
          currencyCode={cart.currency_code}
          disabled={isPending || isSavingCheckoutDetails}
          onSelectPlan={selectPlan}
        />
      )}

      {!showInstallments && installmentLoadError ? (
        <div className="mt-3 rounded-md border border-gray-200 px-4 py-3 text-[12px] font-medium text-[#7b8493]">
          Installment Plans unavailable for this cart.
        </div>
      ) : null}
      {actionError && (
        <p
          role="status"
          aria-live="polite"
          className="mt-3 rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-[13px] font-semibold text-rose-700"
        >
          {actionError}
        </p>
      )}
    </div>
  )
}

function PaymentMethodTile({
  label,
  checked,
  disabled,
  onClick,
  icon,
  showLabel = false,
}: {
  label: string
  checked: boolean
  disabled: boolean
  onClick: () => void
  icon: ReactNode
  showLabel?: boolean
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-label={label}
      aria-checked={checked}
      title={label}
      onClick={onClick}
      disabled={disabled}
      className={`relative flex min-h-[60px] min-w-0 max-w-[160px] flex-1 basis-[68px] items-center justify-center rounded-md border px-2 py-2 transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-brand/35 focus-visible:ring-offset-2 small:min-h-[72px] small:rounded-lg small:px-4 small:py-3 ${
        showLabel ? "flex-col gap-0.5" : ""
      } ${
        checked
          ? "border-brand bg-brand/5 shadow-[0_5px_16px_rgba(255,92,14,0.12)] ring-1 ring-inset ring-brand"
          : "border-gray-200 bg-white hover:border-brand/40 hover:bg-gray-50"
      } disabled:cursor-not-allowed disabled:opacity-60`}
    >
      <span className="absolute right-0.5 top-0.5 scale-75 small:right-2 small:top-2 small:scale-90">
        <Radio checked={checked} />
      </span>
      <span
        aria-hidden="true"
        className="flex h-8 min-w-0 w-full items-center justify-center text-[#4b5563] small:h-10 [&>img]:h-7 [&>img]:w-full [&>img]:max-w-[76px] [&>img]:object-contain small:[&>img]:h-9 small:[&>img]:max-w-[112px] [&>svg]:h-5 [&>svg]:w-5 small:[&>svg]:h-7 small:[&>svg]:w-7"
      >
        {icon}
      </span>
      {showLabel && (
        <span className="max-w-full text-center text-[9px] font-bold leading-[11px] text-[#252a33] xsmall:text-[10px] xsmall:leading-3">
          {label}
        </span>
      )}
      <span className="sr-only">{label}</span>
    </button>
  )
}

function InstallmentPlanSelector({
  plans,
  selectedPlanId,
  currencyCode,
  disabled,
  onSelectPlan,
}: {
  plans: StoreInstallmentPlan[]
  selectedPlanId: string
  currencyCode: string
  disabled: boolean
  onSelectPlan: (planId: string) => void
}) {
  return (
    <div
      role="radiogroup"
      aria-label="Installment plan"
      className="mt-3 max-h-[360px] overflow-y-auto rounded-md border border-gray-200 bg-white px-4 py-2"
    >
      {plans.map((plan) => (
        <button
          key={plan.id}
          type="button"
          role="radio"
          aria-checked={selectedPlanId === plan.id}
          onClick={() => onSelectPlan(plan.id)}
          disabled={disabled}
          className={`grid min-h-[50px] w-full grid-cols-[22px_minmax(0,1fr)_82px] items-center gap-3 border-b border-gray-100 py-2 text-left last:border-b-0 ${
            selectedPlanId === plan.id ? "text-brand" : "text-[#4b5260]"
          } disabled:cursor-not-allowed disabled:opacity-60`}
        >
          <Radio checked={selectedPlanId === plan.id} />
          <span className="min-w-0">
            <span className="block truncate text-[13px] font-bold">
              {plan.tenor_months} Months
              {plan.installment_charge_amount !== undefined
                ? ` (${installmentMoney(
                    plan.installment_charge_amount,
                    currencyCode
                  )})`
                : ""}{" "}
              {formatInstallmentRate(plan.fee_percentage)}
            </span>
            <span className="block text-[11px] font-medium text-[#8b93a3]">
              {plan.bank_name}
            </span>
          </span>
          {plan.logo_path ? (
            <span className="relative h-8 w-[82px] justify-self-end rounded bg-white">
              <Image
                src={plan.logo_path}
                alt={plan.bank_name}
                fill
                sizes="82px"
                className="object-contain"
              />
            </span>
          ) : (
            <span className="justify-self-end text-[11px] font-bold">
              {plan.bank_code.toUpperCase()}
            </span>
          )}
        </button>
      ))}
    </div>
  )
}

function CheckoutOrderSummary({
  cart,
  selectedPaymentMethod,
  cardComplete,
  isSavingCheckoutDetails,
  saveCurrentCheckoutDetails,
  termsAccepted,
  setTermsAccepted,
  webxpayBranding,
  kokoBranding,
  fulfillmentPlan,
  selectedInstallment,
  paymentPromotionNote = null,
}: {
  cart: CbaCheckoutCart
  selectedPaymentMethod: string
  cardComplete: boolean
  isSavingCheckoutDetails: boolean
  saveCurrentCheckoutDetails: () => Promise<string | null>
  termsAccepted: boolean
  setTermsAccepted: (accepted: boolean) => void
  webxpayBranding?: WebxpayCheckoutBranding | null
  kokoBranding?: KokoCheckoutBranding | null
  fulfillmentPlan: FulfillmentPlan
  selectedInstallment: SelectedInstallmentPlanSnapshot | null
  paymentPromotionNote?: string | null
}) {
  const router = useRouter()
  const [isRefreshingTotals, setIsRefreshingTotals] = useState(false)
  const itemCount =
    cart.items?.reduce((sum, item) => sum + item.quantity, 0) ?? 0
  const automaticPromotions = hasAutomaticPromotions(cart.promotions)
  // Delivery and flexible groups both need an explicit choice before totals are final.
  const requiredDeliveryGroups = fulfillmentPlan.groups.filter(
    (group) => group.kind !== "pickup"
  )
  const shippingSelectionValid =
    requiredDeliveryGroups.length > 0
      ? requiredDeliveryGroups.every((group) => Boolean(group.selectedOption))
      : fulfillmentPlan.groups.every((group) => Boolean(group.selectedOption))
  const selectedFulfillmentNames = fulfillmentPlan.groups
    .map((group) => group.selectedOption?.name)
    .filter((name): name is string => Boolean(name))
  const mapped = mapAuthoritativeTotals(cart, {
    itemCount,
    automaticPromotionApplied: automaticPromotions,
    fulfillmentMode: fulfillmentPlan.mode,
    shippingSelectionValid,
  })
  const subtotalRow = mapped.rows.find((row) => row.key === "subtotal")
  const discountRow = mapped.rows.find((row) => row.key === "discount")
  const taxRows = mapped.rows.filter((row) => row.key === "tax")
  const activeInstallment = isInstallmentMethod(selectedPaymentMethod)
    ? selectedInstallment
    : null
  const installmentPricing = activeInstallment
    ? calculateCartInstallmentPricing({
        baseAmount: Number(cart.total ?? 0),
        feePercentage: Number(activeInstallment.fee_percentage),
        tenorMonths: Number(activeInstallment.tenor_months),
      })
    : null
  const installmentTotal = installmentPricing?.installment_charge_amount ?? null
  const installmentFee = installmentPricing?.installment_fee_amount ?? null

  const applyCheckoutCoupon = async (code: string) => {
    const result = await applyPromotionsSafe(
      manualCodesWithNewCoupon(cart.promotions, code, cart.metadata)
    )
    if (!result.success) {
      return { error: result.error }
    }
    router.refresh()
    return { error: null, message: result.message }
  }

  const refreshTotals = async () => {
    setIsRefreshingTotals(true)
    try {
      await calculateCartTaxes(cart.id)
      notify.dismiss("checkout-totals")
      router.refresh()
    } catch (error) {
      notify.error(error, "Could not refresh totals.", {
        id: "checkout-totals",
      })
    } finally {
      setIsRefreshingTotals(false)
    }
  }

  return (
    <>
      <section className="rounded-md border border-gray-100 bg-white p-6 shadow-sm">
        <div className="flex items-center justify-between gap-4">
          <h2 className="flex items-center gap-3 text-[20px] font-bold text-[#111111]">
            <ShoppingBag />
            Order Summary
          </h2>
          <span className="text-[13px] font-semibold text-[#7b8493]">
            {itemCount} items
          </span>
        </div>

        <div className="mt-5 flex max-h-[360px] flex-col overflow-y-auto">
          {(cart.items ?? []).map((item) => (
            <SummaryItem
              key={item.id}
              item={item}
              currencyCode={cart.currency_code}
            />
          ))}
        </div>

        <div className="mt-4 border-t border-gray-100 pt-4">
          <CartCouponForm
            promotions={cart.promotions ?? []}
            metadata={cart.metadata}
            onApply={applyCheckoutCoupon}
            disabled={isSavingCheckoutDetails}
            variant="checkout"
            paymentPromotionNote={paymentPromotionNote}
          />
        </div>

        <div className="mt-4 border-t border-gray-100 pt-5 text-[14px]">
          <SummaryLine
            label="Subtotal"
            value={
              subtotalRow?.display ??
              money(cart.item_subtotal ?? cart.subtotal, cart.currency_code)
            }
          />
          {discountRow && (
            <SummaryLine
              label={discountRow.label}
              value={`- ${discountRow.display}`}
              accent="green"
            />
          )}
          {mapped.shippingVisible && (
            <SummaryLine
              label={mapped.shippingLabel}
              value={
                mapped.shippingBeforeDiscountDisplay ? (
                  <span className="text-right">
                    <span className="block text-[12px] font-semibold text-[#8b90a0] line-through">
                      {mapped.shippingBeforeDiscountDisplay}
                    </span>
                    <span>{mapped.shippingDisplay}</span>
                  </span>
                ) : (
                  mapped.shippingDisplay
                )
              }
              accent={
                mapped.shippingIsFree || mapped.shippingBeforeDiscountDisplay
                  ? "green"
                  : undefined
              }
            />
          )}
          {mapped.shippingIsPending && (
            <SummaryLine
              label={
                fulfillmentPlan.mode === "pickup-only"
                  ? "Collection"
                  : "Delivery Fee"
              }
              value={
                fulfillmentPlan.mode === "pickup-only"
                  ? "Select a pickup location"
                  : fulfillmentPlan.mode === "flexible"
                  ? "Select delivery or pickup"
                  : "Select a delivery method"
              }
            />
          )}
          {fulfillmentPlan.mode === "mixed" &&
            selectedFulfillmentNames.length > 0 && (
              <SummaryLine
                label="Fulfillment"
                value={selectedFulfillmentNames.join(" + ")}
              />
            )}
          {taxRows.map((row) => (
            <SummaryLine key={row.key} label={row.label} value={row.display} />
          ))}
          {installmentFee !== null && (
            <SummaryLine
              label={`Installment fee (${formatInstallmentRate(
                activeInstallment!.fee_percentage
              )})`}
              value={installmentMoney(installmentFee, cart.currency_code)}
            />
          )}
        </div>

        <div className="mt-5 border-t border-gray-100 pt-5">
          <div className="flex items-start justify-between gap-4">
            <span className="text-[20px] font-bold text-[#111111]">
              {activeInstallment
                ? "Installment total"
                : fulfillmentPlan.isComplete
                  ? "Total"
                  : "Estimated total"}
            </span>
            <span className="text-right">
              <span className="block text-[24px] font-bold text-brand">
                {installmentTotal === null
                  ? mapped.total.display
                  : installmentMoney(installmentTotal, cart.currency_code)}
              </span>
              {mapped.taxNote && (
                <span
                  className="text-[12px] font-semibold text-[#7b8493]"
                  aria-live="polite"
                >
                  {mapped.taxNote}
                </span>
              )}
              {!fulfillmentPlan.isComplete && (
                <span className="mt-1 block max-w-[210px] text-[12px] font-medium leading-4 text-[#7b8493]">
                  Fulfillment charges are confirmed after all required methods
                  are selected.
                </span>
              )}
            </span>
          </div>
          {(mapped.states.includes("tax_pending") ||
            mapped.states.includes("configuration_unavailable") ||
            mapped.states.includes("calculation_failed")) && (
            <div className="mt-4 rounded-md border border-brand/20 bg-brand/5 px-3 py-3">
              <p
                className="text-[12px] font-semibold text-[#626978]"
                aria-live="polite"
              >
                {mapped.taxNote}
              </p>
              <button
                type="button"
                onClick={refreshTotals}
                disabled={isRefreshingTotals}
                className="mt-3 inline-flex h-9 items-center justify-center rounded-md border border-brand px-4 text-[13px] font-bold text-brand transition hover:bg-brand hover:text-white disabled:cursor-not-allowed disabled:opacity-60"
              >
                {isRefreshingTotals ? "Refreshing..." : "Retry totals"}
              </button>
            </div>
          )}
          <div className="small:hidden">
            <PlaceOrderControl
              cart={cart}
              selectedPaymentMethod={selectedPaymentMethod}
              cardComplete={cardComplete}
              isSavingCheckoutDetails={isSavingCheckoutDetails}
              saveCurrentCheckoutDetails={saveCurrentCheckoutDetails}
              termsAccepted={termsAccepted}
              setTermsAccepted={setTermsAccepted}
              webxpayBranding={webxpayBranding}
              kokoBranding={kokoBranding}
              fulfillmentReady={fulfillmentPlan.isComplete}
              fulfillmentMode={fulfillmentPlan.mode}
            />
          </div>
        </div>
      </section>
      <SecureCheckoutPanel />
    </>
  )
}

function SummaryItem({
  item,
  currencyCode,
}: {
  item: HttpTypes.StoreCartLineItem
  currencyCode: string
}) {
  const image = item.thumbnail || item.variant?.product?.images?.[0]?.url
  return (
    <div className="grid grid-cols-[74px_minmax(0,1fr)] gap-4 border-b border-gray-100 py-4 last:border-b-0">
      <div className="relative flex aspect-square items-center justify-center overflow-hidden">
        {image ? (
          <Image
            src={image}
            alt={item.product_title ?? "Product image"}
            fill
            sizes="74px"
            className="object-contain"
          />
        ) : (
          <PlaceholderImage size={24} />
        )}
      </div>
      <div className="min-w-0">
        <p className="line-clamp-2 text-[13px] font-bold leading-5 text-[#252a33]">
          {item.product_title}
        </p>
        <div className="mt-3 flex items-center justify-between gap-3">
          <span className="text-[13px] font-bold text-[#252a33]">
            Qty: {item.quantity}
          </span>
          <span className="text-[14px] font-bold text-[#111111]">
            {lineTotal(item, currencyCode)}
          </span>
        </div>
      </div>
    </div>
  )
}

function SummaryLine({
  label,
  value,
  accent,
}: {
  label: string
  value: ReactNode
  accent?: "green"
}) {
  return (
    <div className="mb-4 flex items-center justify-between gap-4 last:mb-0">
      <span className="font-semibold text-[#252a33]">{label}</span>
      <span
        className={`font-bold ${
          accent === "green" ? "text-[#25a244]" : "text-[#111111]"
        }`}
      >
        {value}
      </span>
    </div>
  )
}

function PlaceOrderControl({
  cart,
  selectedPaymentMethod,
  cardComplete,
  isSavingCheckoutDetails,
  saveCurrentCheckoutDetails,
  termsAccepted,
  setTermsAccepted,
  webxpayBranding,
  kokoBranding,
  fulfillmentReady,
  fulfillmentMode,
}: {
  cart: HttpTypes.StoreCart
  selectedPaymentMethod: string
  cardComplete: boolean
  isSavingCheckoutDetails: boolean
  saveCurrentCheckoutDetails: () => Promise<string | null>
  termsAccepted: boolean
  setTermsAccepted: (accepted: boolean) => void
  webxpayBranding?: WebxpayCheckoutBranding | null
  kokoBranding?: KokoCheckoutBranding | null
  fulfillmentReady: boolean
  fulfillmentMode: FulfillmentMode
}) {
  const activeSession = selectedPaymentSession(cart)
  const totals = mapAuthoritativeTotals(cart, {
    fulfillmentMode,
    shippingSelectionValid: fulfillmentReady,
  })
  const totalsReady = !totals.states.some((state) =>
    [
      "tax_pending",
      "configuration_unavailable",
      "calculation_failed",
      "review_required",
    ].includes(state)
  )
  const baseReady =
    hasAddress(cart) &&
    Boolean(cart.billing_address) &&
    fulfillmentReady &&
    Boolean(activeSession) &&
    totalsReady &&
    termsAccepted
  const installmentPlanRequired = isInstallmentMethod(selectedPaymentMethod)
  const installmentPlanReady =
    !installmentPlanRequired || Boolean(selectedInstallmentPlanId(cart))

  const termsControl = (
    <label className="mt-5 flex items-start gap-3 rounded-md border border-gray-100 p-3 text-[12px] font-semibold text-[#4b5260]">
      <input
        type="checkbox"
        checked={termsAccepted}
        onChange={(event) => setTermsAccepted(event.target.checked)}
        className="mt-0.5 h-4 w-4 rounded border-gray-300 accent-brand"
      />
      <span>
        I agree to the terms and conditions and confirm the checkout details are
        correct.
      </span>
    </label>
  )

  if (isStripeLike(activeSession?.provider_id)) {
    return (
      <>
        {termsControl}
        <StripePlaceOrderButton
          cart={cart}
          providerId={activeSession?.provider_id}
          disabled={!baseReady || !cardComplete || isSavingCheckoutDetails}
          saveCurrentCheckoutDetails={saveCurrentCheckoutDetails}
          termsAccepted={termsAccepted}
        />
      </>
    )
  }

  if (isWebxpay(activeSession?.provider_id)) {
    return (
      <>
        {termsControl}
        <WebxPayPlaceOrderButton
          cart={cart}
          disabled={
            !baseReady || !installmentPlanReady || isSavingCheckoutDetails
          }
          saveCurrentCheckoutDetails={saveCurrentCheckoutDetails}
          label={
            installmentPlanRequired
              ? "Pay with Installment Plans"
              : webxpayBranding?.label || "Pay with WEBXPAY"
          }
        />
      </>
    )
  }

  if (isKoko(activeSession?.provider_id)) {
    return (
      <>
        {termsControl}
        <KokoPlaceOrderButton
          cart={cart}
          disabled={!baseReady || isSavingCheckoutDetails}
          saveCurrentCheckoutDetails={saveCurrentCheckoutDetails}
          label={kokoBranding?.label || "Pay with Koko"}
        />
      </>
    )
  }

  if (isManual(activeSession?.provider_id) || activeSession?.provider_id) {
    return (
      <>
        {termsControl}
        <ManualPlaceOrderButton
          providerId={activeSession?.provider_id}
          disabled={!baseReady || isSavingCheckoutDetails}
          saveCurrentCheckoutDetails={saveCurrentCheckoutDetails}
          termsAccepted={termsAccepted}
        />
      </>
    )
  }

  return (
    <button
      type="button"
      disabled
      className="mt-6 inline-flex h-12 w-full cursor-not-allowed items-center justify-center gap-3 rounded-md bg-brand px-5 text-[16px] font-bold text-white opacity-60"
      title={
        selectedPaymentMethod
          ? totalsReady
            ? "Save checkout details and payment method first"
            : "Refresh checkout totals before placing the order"
          : "Select a payment method"
      }
    >
      Place Order
      <ArrowRight />
    </button>
  )
}

function StripePlaceOrderButton({
  cart,
  providerId,
  disabled,
  saveCurrentCheckoutDetails,
  termsAccepted,
}: {
  cart: HttpTypes.StoreCart
  providerId?: string
  disabled: boolean
  saveCurrentCheckoutDetails: () => Promise<string | null>
  termsAccepted: boolean
}) {
  const stripe = useStripe()
  const elements = useElements()
  const [isPending, setIsPending] = useState(false)
  const submittingRef = useRef(false)
  const session = cart.payment_collection?.payment_sessions?.find(
    (item) => item.status === "pending"
  )

  const submit = async () => {
    if (submittingRef.current) {
      return
    }
    submittingRef.current = true
    setIsPending(true)
    notify.loading("Placing order...", { id: "place-order" })

    const checkoutDetailsError = await saveCurrentCheckoutDetails()
    if (checkoutDetailsError) {
      notify.dismiss("place-order")
      setIsPending(false)
      submittingRef.current = false
      return
    }

    const card = elements?.getElement("card")
    if (!stripe || !elements || !card || !session?.data.client_secret) {
      notify.error(
        "Payment details are not ready.",
        "Payment details are not ready.",
        {
          id: "place-order",
        }
      )
      setIsPending(false)
      submittingRef.current = false
      return
    }

    const result = await stripe.confirmCardPayment(
      session.data.client_secret as string,
      {
        payment_method: {
          card,
          billing_details: {
            name: `${cart.billing_address?.first_name ?? ""} ${
              cart.billing_address?.last_name ?? ""
            }`.trim(),
            email: cart.email,
            phone: cart.billing_address?.phone ?? undefined,
            address: {
              city: cart.billing_address?.city ?? undefined,
              country: cart.billing_address?.country_code ?? undefined,
              line1: cart.billing_address?.address_1 ?? undefined,
              line2: cart.billing_address?.address_2 ?? undefined,
              postal_code: cart.billing_address?.postal_code ?? undefined,
              state: cart.billing_address?.province ?? undefined,
            },
          },
        },
      }
    )

    if (result.error) {
      notify.error(
        result.error.message ?? "Payment could not be confirmed.",
        "Payment could not be confirmed.",
        { id: "place-order" }
      )
      setIsPending(false)
      submittingRef.current = false
      return
    }

    await placeOrder({ providerId, termsAccepted }).catch((err) => {
      notify.error(err, "Could not place order.", { id: "place-order" })
      setIsPending(false)
      submittingRef.current = false
    })
  }

  return (
    <button
      type="button"
      onClick={submit}
      disabled={disabled || isPending}
      aria-busy={isPending}
      className="mt-6 inline-flex h-12 w-full items-center justify-center gap-3 rounded-md bg-brand px-5 text-[16px] font-bold text-white transition hover:bg-brand-hover disabled:cursor-not-allowed disabled:opacity-60"
    >
      {isPending ? "Placing Order..." : "Place Order"}
      <ArrowRight />
    </button>
  )
}

function WebxPayPlaceOrderButton({
  cart,
  disabled,
  saveCurrentCheckoutDetails,
  label,
}: {
  cart: HttpTypes.StoreCart
  disabled: boolean
  saveCurrentCheckoutDetails: () => Promise<string | null>
  label: string
}) {
  const router = useRouter()
  const [isPending, setIsPending] = useState(false)
  const submittingRef = useRef(false)

  const submit = async () => {
    if (submittingRef.current) {
      return
    }
    submittingRef.current = true
    setIsPending(true)
    notify.loading("Continuing to WEBXPAY...", { id: "place-order" })

    const checkoutDetailsError = await saveCurrentCheckoutDetails()
    if (checkoutDetailsError) {
      notify.dismiss("place-order")
      setIsPending(false)
      submittingRef.current = false
      return
    }

    // Saving checkout details can refresh the payment collection and drop the
    // gateway session. Re-select WEBXPAY so the redirect page finds a pending session.
    try {
      const selection = resolveCheckoutPaymentReselect(cart, "webxpay")
      if (!selection) {
        throw new Error("WEBXPAY is not selected. Choose WEBXPAY and try again.")
      }
      await selectCheckoutPayment(selection)
    } catch (err) {
      notify.error(err, "Could not prepare WEBXPAY. Please select it again.", {
        id: "place-order",
      })
      setIsPending(false)
      submittingRef.current = false
      return
    }

    const countryCode = getStoreCountryCode(
      cart.shipping_address?.country_code ?? cart.region?.countries?.[0]?.iso_2
    )
    // Public URLs omit /{countryCode}; middleware restores [countryCode] routes.
    // Absolute /checkout/webxpay-redirect — never relative "webxpay-redirect"
    // which incorrectly resolves to /webxpay-redirect and 404s.
    const target = localizedPath(`/${countryCode}/checkout/webxpay-redirect`)
    if (process.env.NODE_ENV !== "production") {
      console.info("[webxpay] navigating to redirect page", {
        target,
        cart_id: cart.id,
        provider_id: selectedPaymentSession(cart)?.provider_id ?? null,
      })
    }
    notify.dismiss("place-order")
    router.push(target)
  }

  return (
    <button
      type="button"
      onClick={() => void submit()}
      disabled={disabled || isPending}
      aria-busy={isPending}
      className="mt-6 inline-flex h-12 w-full items-center justify-center gap-3 rounded-md bg-brand px-5 text-[16px] font-bold text-white transition hover:bg-brand-hover disabled:cursor-not-allowed disabled:opacity-60"
    >
      {isPending ? "Continuing to WEBXPAY..." : label}
      <ArrowRight />
    </button>
  )
}

function KokoPlaceOrderButton({
  cart,
  disabled,
  saveCurrentCheckoutDetails,
  label,
}: {
  cart: HttpTypes.StoreCart
  disabled: boolean
  saveCurrentCheckoutDetails: () => Promise<string | null>
  label: string
}) {
  const router = useRouter()
  const [isPending, setIsPending] = useState(false)
  const submittingRef = useRef(false)

  const submit = async () => {
    if (submittingRef.current) return
    submittingRef.current = true
    setIsPending(true)
    notify.loading("Continuing to Koko...", { id: "place-order" })

    const checkoutDetailsError = await saveCurrentCheckoutDetails()
    if (checkoutDetailsError) {
      notify.dismiss("place-order")
      setIsPending(false)
      submittingRef.current = false
      return
    }

    try {
      const selection = resolveCheckoutPaymentReselect(cart, "koko")
      if (!selection) {
        throw new Error("Koko is not selected. Choose Koko and try again.")
      }
      await selectCheckoutPayment(selection)
    } catch (err) {
      notify.error(err, "Could not prepare Koko. Please select it again.", {
        id: "place-order",
      })
      setIsPending(false)
      submittingRef.current = false
      return
    }

    const countryCode = getStoreCountryCode(
      cart.shipping_address?.country_code ?? cart.region?.countries?.[0]?.iso_2
    )
    const target = localizedPath(`/${countryCode}/checkout/koko-redirect`)
    notify.dismiss("place-order")
    router.push(target)
  }

  return (
    <button
      type="button"
      onClick={() => void submit()}
      disabled={disabled || isPending}
      aria-busy={isPending}
      className="mt-6 inline-flex h-12 w-full items-center justify-center gap-3 rounded-md bg-brand px-5 text-[16px] font-bold text-white transition hover:bg-brand-hover disabled:cursor-not-allowed disabled:opacity-60"
    >
      {isPending ? "Continuing to Koko..." : label}
      <ArrowRight />
    </button>
  )
}

function ManualPlaceOrderButton({
  providerId,
  disabled,
  saveCurrentCheckoutDetails,
  termsAccepted,
}: {
  providerId?: string
  disabled: boolean
  saveCurrentCheckoutDetails: () => Promise<string | null>
  termsAccepted: boolean
}) {
  const [isPending, setIsPending] = useState(false)
  const submittingRef = useRef(false)

  const submit = async () => {
    if (submittingRef.current) {
      return
    }
    submittingRef.current = true
    setIsPending(true)
    notify.loading("Placing order...", { id: "place-order" })

    const checkoutDetailsError = await saveCurrentCheckoutDetails()
    if (checkoutDetailsError) {
      notify.dismiss("place-order")
      setIsPending(false)
      submittingRef.current = false
      return
    }

    await placeOrder({ providerId, termsAccepted }).catch((err) => {
      notify.error(err, "Could not place order.", { id: "place-order" })
      setIsPending(false)
      submittingRef.current = false
    })
  }

  return (
    <button
      type="button"
      onClick={submit}
      disabled={disabled || isPending}
      className="mt-6 inline-flex h-12 w-full items-center justify-center gap-3 rounded-md bg-brand px-5 text-[16px] font-bold text-white transition hover:bg-brand-hover disabled:cursor-not-allowed disabled:opacity-60"
      aria-busy={isPending}
    >
      {isPending ? "Placing Order..." : "Place Order"}
      <ArrowRight />
    </button>
  )
}

function SecureCheckoutPanel() {
  const items = [
    { label: "100% Secure Payments", icon: <LockClosedSolid /> },
    { label: "Easy Returns & Refunds", icon: <Clock /> },
    { label: "Genuine Products", icon: <ShieldCheck /> },
    { label: "Dedicated Support", icon: <MapPin /> },
  ]

  return (
    <section className="rounded-md border border-gray-100 bg-white p-5 shadow-sm">
      <div className="flex gap-4 rounded-md border border-gray-100 p-4">
        <div className="text-[#20a63a]">
          <ShieldCheck />
        </div>
        <div>
          <h3 className="text-[14px] font-bold text-[#111111]">
            Secure Checkout
          </h3>
          <p className="mt-1 text-[12px] leading-5 text-[#626978]">
            Your personal information is encrypted and safe with us.
          </p>
        </div>
      </div>
      <div className="mt-4 grid grid-cols-2 gap-3 medium:grid-cols-4">
        {items.map((item) => (
          <div
            key={item.label}
            className="flex min-h-[78px] flex-col items-center justify-center gap-2 rounded-md border border-gray-100 p-2 text-center"
          >
            <span className="text-[#252a33]">{item.icon}</span>
            <span className="text-[11px] font-bold leading-4 text-[#252a33]">
              {item.label}
            </span>
          </div>
        ))}
      </div>
    </section>
  )
}

function SectionTitle({
  icon,
  title,
  subtitle,
}: {
  icon: ReactNode
  title: string
  subtitle: string
}) {
  return (
    <div className="flex items-start gap-3">
      <span className="mt-0.5 flex h-8 w-8 items-center justify-center text-brand">
        {icon}
      </span>
      <div>
        <h2 className="text-[20px] font-bold leading-6 text-[#111111]">
          {title}
        </h2>
        <p className="mt-1 text-[13px] text-[#626978]">{subtitle}</p>
      </div>
    </div>
  )
}
