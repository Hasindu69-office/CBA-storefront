"use server"

import { MEDUSA_BACKEND_URL, sdk } from "@lib/config"
import { RECAPTCHA_FORM_FIELD, recaptchaHeaders } from "@lib/recaptcha"
import medusaError from "@lib/util/medusa-error"
import { HttpTypes } from "@medusajs/types"
import { revalidatePath, revalidateTag } from "next/cache"
import { headers as nextHeaders } from "next/headers"
import { redirect } from "next/navigation"
import { localizedPath } from "@lib/util/routes"
import {
  normalizeEmail,
  normalizeText,
  validateEmail,
  validatePersonName,
  validatePlaceName,
  validateSafeAddressText,
  validateSriLankanPhone,
  validateSriLankanPostalCode,
} from "@lib/util/storefront-form-validation"
import {
  getAuthHeaders,
  getCacheTag,
  getCartId,
  removeAuthToken,
  removeCartId,
  setAuthToken,
  setCartId,
  setAuthReturnPath,
  takeAuthReturnPath,
} from "./cookies"
import { retrieveCart, updateCart } from "./cart"
import { getClientIpHeaders } from "./client-ip"
import { safeAuthDestination } from "@lib/util/auth-modal"
import {
  ACCOUNT_PASSWORD_PROVIDERS,
  type AccountSecurity,
  passwordChangeErrorMessage,
  validatePasswordChange,
} from "@lib/util/account-password"
import {
  emailChangeErrorMessage,
  type EmailChangeFieldErrors,
  validateEmailChange,
} from "@lib/util/account-email"

const SAFE_MEDUSA_ID_PATTERN = /^[a-z]+_[A-Za-z0-9_-]+$/
const OAUTH_PROVIDERS = ["google", "facebook", "apple"] as const
type OAuthProvider = (typeof OAUTH_PROVIDERS)[number]
const CART_ID_PATTERN = /^cart_[A-Za-z0-9_-]+$/

export type CartTransferActionResult = {
  success: boolean
  status: "completed" | "not_applicable" | "partially_completed" | "failed"
  cartId?: string
  message?: string
  needsRefresh?: boolean
}

export type RetrieveCustomerOptions = {
  /**
   * `chrome` skips address-book + orders expansions used only by account/checkout.
   * Layout/nav should use this to keep authenticated homepage TTFB down.
   */
  mode?: "full" | "chrome"
}

export const retrieveCustomer = async (
  options?: RetrieveCustomerOptions
): Promise<HttpTypes.StoreCustomer | null> => {
  const mode = options?.mode ?? "full"
  const authHeaders = await getAuthHeaders()

  if (!("authorization" in authHeaders) || !authHeaders.authorization) {
    return null
  }

  return await sdk.client
    .fetch<{ customer: HttpTypes.StoreCustomer }>(`/store/customers/me`, {
      method: "GET",
      query: {
        // Explicit field selection replaces Medusa's default selection. Include
        // addresses here so account pages and checkout see addresses created by
        // the CBA address API immediately after revalidation.
        fields:
          mode === "chrome"
            ? "id,email,first_name,last_name,phone,*metadata"
            : "*addresses,*orders",
      },
      headers: authHeaders,
      cache: "no-store",
    })
    .then(async ({ customer }) => {
      if (mode === "chrome") {
        return customer
      }

      // The CBA address API is the storefront's mutation authority. Read the
      // address book from the same contract instead of depending on a
      // relation expansion on /customers/me, which can omit addresses when
      // Medusa query fields change.
      const addressBook = await sdk.client
        .fetch<{ addresses: HttpTypes.StoreCustomerAddress[] }>(
          "/store/cba/v1/account/addresses",
          {
            method: "GET",
            query: { limit: 20, offset: 0 },
            headers: authHeaders,
            cache: "no-store",
          }
        )
        .catch(() => null)

      return {
        ...customer,
        addresses: addressBook?.addresses ?? customer.addresses ?? [],
      }
    })
    .catch(() => null)
}

export const updateCustomer = async (body: HttpTypes.StoreUpdateCustomer) => {
  const validationError = validateCustomerProfileUpdate(body)
  if (validationError) {
    throw new Error(validationError)
  }

  const headers = {
    ...(await getAuthHeaders()),
  }

  const updateRes = await sdk.store.customer
    .update(body, {}, headers)
    .then(({ customer }) => customer)
    .catch(medusaError)

  const cacheTag = await getCacheTag("customers")
  revalidateTag(cacheTag)

  return updateRes
}

export type PhoneUpdateActionState = {
  success: boolean
  error: string | null
  /** The profile was saved, but the requested delivery update was not. */
  warning: string | null
  /** Whether the customer asked to update the delivery number too. */
  updateDelivery: boolean
}

export async function updateCustomerPhone(
  _currentState: PhoneUpdateActionState,
  formData: FormData
): Promise<PhoneUpdateActionState> {
  const phone = text(formData.get("phone"))
  const deliveryTarget = text(formData.get("delivery_target"))
  const updateDelivery = Boolean(deliveryTarget)

  try {
    await updateCustomer({ phone })
  } catch (error) {
    return {
      success: false,
      error:
        error instanceof Error
          ? error.message
          : "Could not update phone number.",
      warning: null,
      updateDelivery,
    }
  }

  let warning: string | null = null
  if (updateDelivery) {
    try {
      await updateDeliveryPhone(deliveryTarget, phone)
    } catch {
      warning =
        "Your phone number was updated, but your delivery number was not. Please check it at checkout."
    }
  }

  revalidatePath("/[countryCode]/account", "layout")
  return { success: true, error: null, warning, updateDelivery }
}

async function updateDeliveryPhone(target: string, phone: string) {
  const [kind, id] = target.split(":")
  if (!id || !SAFE_MEDUSA_ID_PATTERN.test(id)) {
    throw new Error("Delivery target is invalid")
  }

  if (kind === "address") {
    // The account API only updates addresses owned by this customer.
    await sdk.client.fetch(`/store/cba/v1/account/addresses/${id}`, {
      method: "PATCH",
      body: { phone },
      headers: await getAuthHeaders(),
    })
    return
  }

  // Only the visitor's active cart may be changed.
  if (kind !== "cart" || id !== (await getCartId())) {
    throw new Error("Delivery target is invalid")
  }
  const cart = await retrieveCart(id, "id,*shipping_address")
  const shipping = cart?.shipping_address
  if (!shipping) throw new Error("Cart has no delivery address")

  // Send the whole address so that no other delivery detail is lost.
  await updateCart({
    shipping_address: {
      first_name: shipping.first_name ?? "",
      last_name: shipping.last_name ?? "",
      company: shipping.company ?? "",
      address_1: shipping.address_1 ?? "",
      address_2: shipping.address_2 ?? "",
      city: shipping.city ?? "",
      postal_code: shipping.postal_code ?? "",
      province: shipping.province ?? "",
      country_code: shipping.country_code ?? "lk",
      phone,
    },
  })
}

export async function retrieveAccountSecurity(): Promise<AccountSecurity | null> {
  const authHeaders = await getAuthHeaders()
  if (!("authorization" in authHeaders) || !authHeaders.authorization) {
    return null
  }

  return sdk.client
    .fetch<{ security: { password_enabled: boolean; linked_providers: string[] } }>(
      "/store/cba/v1/account/security",
      { method: "GET", headers: authHeaders, cache: "no-store" }
    )
    .then(({ security }) => ({
      password_enabled: security.password_enabled === true,
      linked_providers: security.linked_providers.filter(
        (provider): provider is AccountSecurity["linked_providers"][number] =>
          ACCOUNT_PASSWORD_PROVIDERS.includes(
            provider as AccountSecurity["linked_providers"][number]
          )
      ),
    }))
    .catch(() => null)
}

export type PasswordChangeActionState = {
  success: boolean
  error: string | null
  fieldErrors: Record<string, string>
}

export type EmailChangeActionState = {
  success: boolean
  error: string | null
  fieldErrors: EmailChangeFieldErrors
  maskedEmail: string | null
  expiresAt: string | null
}

export async function requestCustomerEmailChange(
  currentEmail: string,
  _currentState: EmailChangeActionState,
  formData: FormData
): Promise<EmailChangeActionState> {
  const values = {
    current_email: normalizeEmail(currentEmail),
    new_email: normalizeEmail(formData.get("new_email")),
    confirm_email: normalizeEmail(formData.get("confirm_email")),
    current_password: text(formData.get("current_password")),
  }
  const fieldErrors = validateEmailChange(values)
  if (Object.keys(fieldErrors).length) {
    return {
      success: false,
      error: Object.values(fieldErrors)[0] ?? "Please check the highlighted fields.",
      fieldErrors,
      maskedEmail: null,
      expiresAt: null,
    }
  }
  const authHeaders = await getAuthHeaders()
  if (!("authorization" in authHeaders) || !authHeaders.authorization) {
    return emailChangeFailure("SESSION_REVOKED")
  }
  try {
    const response = await fetch(`${MEDUSA_BACKEND_URL}/store/cba/v1/account/email-change/request`, {
      method: "POST",
      headers: {
        ...authHeaders,
        ...(await getClientIpHeaders()),
        ...publishableKeyHeader(),
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify({
        new_email: values.new_email,
        current_password: values.current_password,
        country_code: text(formData.get("country_code")).toLowerCase() || "lk",
      }),
      cache: "no-store",
    })
    const payload = (await response.json().catch(() => null)) as
      | {
          success?: boolean
          expires_at?: string
          masked_email?: string
          error?: { code?: string }
        }
      | null
    if (!response.ok || payload?.success !== true) {
      return emailChangeFailure(payload?.error?.code)
    }
    return {
      success: true,
      error: null,
      fieldErrors: {},
      maskedEmail: payload.masked_email ?? null,
      expiresAt: payload.expires_at ?? null,
    }
  } catch {
    return emailChangeFailure("SERVICE_UNAVAILABLE")
  }
}

export type EmailChangeConfirmState = { error: string | null }

export async function confirmCustomerEmailChange(
  countryCode: string,
  _currentState: EmailChangeConfirmState,
  formData: FormData
): Promise<EmailChangeConfirmState> {
  const token = text(formData.get("token"))
  if (!/^[A-Za-z0-9_-]{20,2048}$/.test(token)) {
    return { error: emailChangeErrorMessage("EMAIL_VERIFICATION_INVALID") }
  }
  const authHeaders = await getAuthHeaders()
  if (!("authorization" in authHeaders) || !authHeaders.authorization) {
    return { error: emailChangeErrorMessage("SESSION_REVOKED") }
  }

  let code: string | undefined
  try {
    const response = await fetch(`${MEDUSA_BACKEND_URL}/store/cba/v1/account/email-change/confirm`, {
      method: "POST",
      headers: {
        ...authHeaders,
        ...(await getClientIpHeaders()),
        ...publishableKeyHeader(),
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify({ token }),
      cache: "no-store",
    })
    const payload = (await response.json().catch(() => null)) as
      | { success?: boolean; error?: { code?: string } }
      | null
    if (!response.ok || payload?.success !== true) code = payload?.error?.code
  } catch {
    code = "SERVICE_UNAVAILABLE"
  }
  if (code) return { error: emailChangeErrorMessage(code) }

  await removeAuthToken()
  const customerCacheTag = await getCacheTag("customers")
  revalidateTag(customerCacheTag)
  redirect(localizedPath(`/${countryCode}/account?email_changed=1`))
}

function emailChangeFailure(code?: string): EmailChangeActionState {
  return {
    success: false,
    error: emailChangeErrorMessage(code),
    fieldErrors: {},
    maskedEmail: null,
    expiresAt: null,
  }
}

export async function updateCustomerPassword(
  _currentState: PasswordChangeActionState,
  formData: FormData
): Promise<PasswordChangeActionState> {
  const values = {
    current_password: text(formData.get("current_password")),
    new_password: text(formData.get("new_password")),
    confirm_password: text(formData.get("confirm_password")),
  }
  const fieldErrors = validatePasswordChange(values)
  if (Object.keys(fieldErrors).length) {
    return {
      success: false,
      error: Object.values(fieldErrors)[0] ?? "Please check the highlighted fields.",
      fieldErrors,
    }
  }

  const authHeaders = await getAuthHeaders()
  if (!("authorization" in authHeaders) || !authHeaders.authorization) {
    return { success: false, error: "Please sign in again.", fieldErrors: {} }
  }

  try {
    const response = await fetch(`${MEDUSA_BACKEND_URL}/store/cba/v1/account/password`, {
      method: "POST",
      headers: {
        ...authHeaders,
        ...(await getClientIpHeaders()),
        ...publishableKeyHeader(),
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify({
        current_password: values.current_password,
        new_password: values.new_password,
      }),
      cache: "no-store",
    })
    const payload = (await response.json().catch(() => null)) as
      | { success?: boolean; error?: { code?: string } }
      | null
    if (!response.ok || payload?.success !== true) {
      return {
        success: false,
        error: passwordChangeErrorMessage(payload?.error?.code),
        fieldErrors: {},
      }
    }
    return { success: true, error: null, fieldErrors: {} }
  } catch {
    return {
      success: false,
      error: passwordChangeErrorMessage("SERVICE_UNAVAILABLE"),
      fieldErrors: {},
    }
  }
}

export type AuthActionState = {
  status: "idle" | "success" | "error"
  message: string | null
}

function authActionError(message: string): AuthActionState {
  return { status: "error", message }
}

export async function signup(_currentState: AuthActionState, formData: FormData): Promise<AuthActionState> {
  const password = text(formData.get("password"))
  const confirmPassword = text(formData.get("confirm_password"))
  const customerForm = {
    email: normalizeEmail(formData.get("email")),
    first_name: text(formData.get("first_name")),
    last_name: text(formData.get("last_name")),
    phone: text(formData.get("phone")),
  }
  const validationError = validateSignup(customerForm, password, confirmPassword, formData)
  if (validationError) {
    return authActionError(validationError)
  }

  try {
    const { token } = await sdk.client.fetch<{ token: string }>("/auth/customer/emailpass/register", {
      method: "POST", body: { email: customerForm.email, password },
      headers: { ...recaptchaHeaders(formData.get(RECAPTCHA_FORM_FIELD)), ...(await getClientIpHeaders()) }, cache: "no-store",
    })

    const headers = {
      authorization: `Bearer ${token as string}`,
    }

    const { customer: createdCustomer } = await sdk.store.customer.create(
      customerForm,
      {},
      headers
    )

    const { token: loginToken } = await sdk.client.fetch<{ token: string }>("/auth/customer/emailpass", {
      method: "POST", body: { email: customerForm.email, password },
      headers: { ...recaptchaHeaders(formData.get(`${RECAPTCHA_FORM_FIELD}_customer_login`)), ...(await getClientIpHeaders()) }, cache: "no-store",
    })

    await setAuthToken(loginToken as string)

    const customerCacheTag = await getCacheTag("customers")
    revalidateTag(customerCacheTag)

    await transferCart().catch((error) => {
      console.error("Customer signup succeeded, but cart transfer failed.", safeServerError(error))
    })

    void createdCustomer
    return { status: "success", message: null }
  } catch (error: any) {
    console.error("Customer signup failed.", safeServerError(error))
    return authActionError(authErrorMessage(error))
  }
}

export async function login(_currentState: AuthActionState, formData: FormData): Promise<AuthActionState> {
  const email = normalizeEmail(formData.get("email"))
  const password = text(formData.get("password"))

  const validationError = validateLogin(email, password)
  if (validationError) {
    return authActionError(validationError)
  }

  try {
    await sdk.client.fetch<{ token: string }>("/auth/customer/emailpass", {
      method: "POST", body: { email, password },
      headers: { ...recaptchaHeaders(formData.get(RECAPTCHA_FORM_FIELD)), ...(await getClientIpHeaders()) }, cache: "no-store",
    })
      .then(async ({ token }) => {
        await setAuthToken(token as string)
        const customerCacheTag = await getCacheTag("customers")
        revalidateTag(customerCacheTag)
      })
  } catch (error: any) {
    if (isAuthRateLimited(error)) {
      return authActionError("Too many sign-in attempts. Please wait and try again later.")
    }
    return authActionError(authErrorMessage(error))
  }

  await transferCart().catch((error) => {
    console.error("Customer login succeeded, but cart transfer failed.", safeServerError(error))
  })
  return { status: "success", message: null }
}

export async function requestPasswordReset(_currentState: AuthActionState, formData: FormData): Promise<AuthActionState> {
  const email = normalizeEmail(formData.get("email"))
  if (validateEmail(email)) {
    return authActionError("Enter a valid email address.")
  }
  try {
    await sdk.client.fetch("/auth/customer/emailpass/reset-password", {
      method: "POST",
      body: { identifier: email },
      headers: { ...recaptchaHeaders(formData.get(RECAPTCHA_FORM_FIELD)), ...(await getClientIpHeaders()) },
      cache: "no-store",
    })
  } catch (error) {
    if (isAuthRateLimited(error)) {
      return authActionError("Too many password reset requests. Please wait and try again later.")
    }
    if (isAuthServiceUnavailable(error)) {
      return authActionError("The account service is temporarily unavailable. Please try again later.")
    }
    console.error("Password reset request failed.", safeServerError(error))
  }
  return {
    status: "success",
    message: "If an account exists for this email address, a password reset link will be sent.",
  }
}

export async function resetPassword(_currentState: AuthActionState, formData: FormData): Promise<AuthActionState> {
  const token = text(formData.get("token"))
  const password = text(formData.get("password"))
  const confirmPassword = text(formData.get("confirm_password"))
  if (!/^[A-Za-z0-9._-]{20,2048}$/.test(token)) {
    return authActionError("This password reset link is invalid.")
  }
  if (!isStrongPassword(password)) {
    return authActionError("Password must be at least 8 characters and include letters and numbers.")
  }
  if (password !== confirmPassword) {
    return authActionError("Passwords do not match.")
  }
  try {
    await sdk.client.fetch("/auth/customer/emailpass/update", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, ...(await getClientIpHeaders()) },
      body: { password },
      cache: "no-store",
    })
    return { status: "success", message: "Password updated. You can sign in with your new password." }
  } catch (error) {
    if (isAuthRateLimited(error)) {
      return authActionError("Too many password reset attempts. Please wait and try again later.")
    }
    if (isAuthServiceUnavailable(error)) {
      return authActionError("The account service is temporarily unavailable. Please try again later.")
    }
    console.error("Password reset update failed.", safeServerError(error))
    return authActionError("We could not update the password. Request a new reset link and try again.")
  }
}

export async function startOAuthLogin(_currentState: unknown, formData: FormData) {
  const provider = text(formData.get("provider")) as OAuthProvider
  const countryCode = text(formData.get("country_code")) || "lk"
  const returnTo = safeAuthDestination(text(formData.get("return_to"))) ?? "/account"

  if (!OAUTH_PROVIDERS.includes(provider)) {
    return "This sign-on provider is not supported."
  }

  const callbackUrl = `${await storefrontOrigin()}/oauth/${provider}/callback`
  let location = ""

  try {
    await setAuthReturnPath(returnTo)
    // sdk.auth.login cannot send custom headers, which the per-visitor rate limit needs.
    const result = await sdk.client.fetch<{
      token?: string
      location?: string
      mfa_challenge?: unknown
      verification_required?: boolean
    }>(`/auth/customer/${provider}`, {
      method: "POST",
      body: { callback_url: callbackUrl },
      headers: await getClientIpHeaders(),
      cache: "no-store",
    })
    if (
      !result.location &&
      result.token &&
      !result.mfa_challenge &&
      !result.verification_required
    ) {
      await setAuthToken(result.token)
      await transferCart().catch((error) => {
        console.error("OAuth login succeeded, but cart transfer failed.", safeServerError(error))
      })
      redirect(localizedPath(returnTo))
    }
    if (!result.location) {
      return "This sign-on provider requires additional verification."
    }
    location = result.location
  } catch (error) {
    if (isNextRedirect(error)) {
      throw error
    }
    return authErrorMessage(error)
  }

  redirect(location)
}

export async function completeOAuthLogin({
  provider,
  query,
  countryCode,
}: {
  provider: string
  query: Record<string, string>
  countryCode: string
}) {
  void countryCode
  const returnTo = safeAuthDestination(await takeAuthReturnPath()) ?? "/account"
  if (!OAUTH_PROVIDERS.includes(provider as OAuthProvider)) {
    redirect(authErrorReturn(returnTo, "unsupported_provider"))
  }

  try {
    const tokenResult = await sdk.auth.callback("customer", provider, query)
    if (typeof tokenResult !== "string") {
      redirect(authErrorReturn(returnTo, "additional_verification_required"))
    }

    await setAuthToken(tokenResult)
    const existingCustomer = await retrieveCustomer()

    if (!existingCustomer) {
      const profile = decodeAuthProfile(tokenResult)
      if (!profile.email) {
        await removeAuthToken()
        redirect(authErrorReturn(returnTo, "missing_email"))
      }

      const headers = {
        ...(await getAuthHeaders()),
      }

      await sdk.store.customer.create(
        {
          email: profile.email,
          first_name: profile.first_name,
          last_name: profile.last_name,
        },
        {},
        headers
      )

      const refreshed = await sdk.auth.refresh(headers)
      await setAuthToken(refreshed.token)
    }

    const customerCacheTag = await getCacheTag("customers")
    revalidateTag(customerCacheTag)
    revalidatePath("/account")
    revalidatePath("/")
    await transferCart().catch((error) => {
      console.error("OAuth login succeeded, but cart transfer failed.", safeServerError(error))
    })
    redirect(localizedPath(returnTo))
  } catch (error) {
    if (isNextRedirect(error)) {
      throw error
    }
    await removeAuthToken()
    redirect(authErrorReturn(returnTo, "oauth_failed"))
  }
}

function authErrorReturn(path: string, code: string) {
  const separator = path.includes("?") ? "&" : "?"
  return localizedPath(`${path}${separator}auth_error=${encodeURIComponent(code)}`)
}

export async function signout(countryCode: string) {
  await sdk.auth.logout()

  await removeAuthToken()

  const customerCacheTag = await getCacheTag("customers")
  revalidateTag(customerCacheTag)

  await removeCartId()

  const cartCacheTag = await getCacheTag("carts")
  revalidateTag(cartCacheTag)

  redirect(localizedPath(`/${countryCode}/?signed_out=1`))
}

export async function transferCart(): Promise<CartTransferActionResult> {
  const cartId = await getCartId()

  if (!cartId) {
    return resolveCustomerCart()
  }

  if (!CART_ID_PATTERN.test(cartId)) {
    return {
      success: false,
      status: "failed",
      message: "Cart selection is invalid. Refresh your cart and try again.",
      needsRefresh: false,
    }
  }

  const headers = await getAuthHeaders()

  if (!("authorization" in headers) || !headers.authorization) {
    return {
      success: false,
      status: "failed",
      message: "Please sign in again before transferring your cart.",
      needsRefresh: false,
    }
  }

  const response = await fetch(`${MEDUSA_BACKEND_URL}/store/cba/v1/cart/transfer`, {
    method: "POST",
    headers: {
      ...headers,
      "content-type": "application/json",
      ...publishableKeyHeader(),
    },
    body: JSON.stringify({
      cart_id: cartId,
      idempotency_key: cartTransferIdempotencyKey(cartId),
    }),
    cache: "no-store",
  })

  const payload = await response.json().catch(() => ({})) as {
    transfer?: {
      status?: CartTransferActionResult["status"]
      active_cart_id?: string
      message?: string
    }
    error?: { message?: string }
  }

  if (!response.ok) {
    return {
      success: false,
      status: "failed",
      message: cartTransferMessage(payload.error?.message),
      needsRefresh: false,
    }
  }

  const transfer = payload.transfer
  const activeCartId = transfer?.active_cart_id ?? cartId
  const status = safeTransferStatus(transfer?.status)

  if (!(await verifyAndStoreCustomerCart(activeCartId, headers))) {
    return {
      success: false,
      status: "failed",
      message: CART_VERIFY_FAILED_MESSAGE,
      needsRefresh: false,
    }
  }

  const cartCacheTag = await getCacheTag("carts")
  revalidateTag(cartCacheTag)

  return {
    success: status !== "failed",
    status,
    cartId: activeCartId,
    message: cartTransferMessage(transfer?.message, status),
    needsRefresh: true,
  }
}

export async function resolveCustomerCart(): Promise<CartTransferActionResult> {
  const headers = await getAuthHeaders()

  if (!("authorization" in headers) || !headers.authorization) {
    return {
      success: false,
      status: "failed",
      message: "Please sign in again before restoring your cart.",
      needsRefresh: false,
    }
  }

  const response = await fetch(`${MEDUSA_BACKEND_URL}/store/cba/v1/cart/active`, {
    method: "GET",
    headers: {
      ...headers,
      ...publishableKeyHeader(),
    },
    cache: "no-store",
  })

  const payload = await response.json().catch(() => ({})) as {
    cart?: { id?: string } | null
    status?: CartTransferActionResult["status"]
    message?: string
    error?: { message?: string }
  }

  if (!response.ok) {
    return {
      success: false,
      status: "failed",
      message: cartTransferMessage(payload.error?.message),
      needsRefresh: false,
    }
  }

  const activeCartId = payload.cart?.id

  if (!activeCartId) {
    return {
      success: true,
      status: "not_applicable",
      message: "No account cart was available to restore.",
      needsRefresh: false,
    }
  }

  if (!(await verifyAndStoreCustomerCart(activeCartId, headers))) {
    return {
      success: false,
      status: "failed",
      message: CART_VERIFY_FAILED_MESSAGE,
      needsRefresh: false,
    }
  }

  const cartCacheTag = await getCacheTag("carts")
  revalidateTag(cartCacheTag)

  return {
    success: true,
    status: "completed",
    cartId: activeCartId,
    message: cartTransferMessage(payload.message, "completed"),
    needsRefresh: true,
  }
}

const CART_VERIFY_FAILED_MESSAGE =
  "We could not verify your account cart. Please refresh and try again."

async function verifyAndStoreCustomerCart(
  cartId: string,
  headers: Record<string, string>
) {
  if (!CART_ID_PATTERN.test(cartId)) {
    return false
  }

  const verifiedCart = await sdk.client
    .fetch<{ cart: HttpTypes.StoreCart }>(`/store/carts/${cartId}`, {
      method: "GET",
      query: { fields: "id,customer_id" },
      headers,
      cache: "no-store",
    })
    .then(({ cart }) => cart)
    .catch(() => null)

  if (!verifiedCart?.customer_id) {
    return false
  }

  await setCartId(cartId)
  return true
}

function cartTransferIdempotencyKey(cartId: string) {
  return `cart-transfer-${cartId}`.slice(0, 120)
}

function safeTransferStatus(value: unknown): CartTransferActionResult["status"] {
  if (
    value === "completed" ||
    value === "not_applicable" ||
    value === "partially_completed" ||
    value === "failed"
  ) {
    return value
  }
  return "failed"
}

function cartTransferMessage(
  message?: string,
  status: CartTransferActionResult["status"] = "failed"
) {
  const safe = String(message ?? "").trim()
  if (safe && !/sql|database|stack|node_modules|secret|token|password|redis|file|path|hash/i.test(safe)) {
    return safe
  }
  if (status === "partially_completed") {
    return "Some guest cart items could not be transferred. Please review your cart."
  }
  if (status === "completed") {
    return "Your cart was transferred."
  }
  if (status === "not_applicable") {
    return "There is no guest cart to transfer."
  }
  return "Something went wrong when we tried to transfer your cart."
}

function publishableKeyHeader(): Record<string, string> {
  const key = process.env.NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY
  return key ? { "x-publishable-api-key": key } : {}
}

function validateLogin(email: string, password: string) {
  if (validateEmail(email)) {
    return "Enter a valid email address."
  }
  if (!password) {
    return "Password is required."
  }
  return null
}

function validateSignup(
  customer: { email: string; first_name: string; last_name: string; phone: string },
  password: string,
  confirmPassword: string,
  formData: FormData
) {
  if (!customer.first_name || !customer.last_name) {
    return "First name and last name are required."
  }
  const firstNameError = validatePersonName(customer.first_name, "First name")
  if (firstNameError) return firstNameError
  const lastNameError = validatePersonName(customer.last_name, "Last name")
  if (lastNameError) return lastNameError
  if (validateEmail(customer.email)) {
    return "Enter a valid email address."
  }
  const phoneError = validateSriLankanPhone(customer.phone, { required: false })
  if (phoneError) {
    return phoneError
  }
  if (!isStrongPassword(password)) {
    return "Password must be at least 8 characters and include letters and numbers."
  }
  if (password !== confirmPassword) {
    return "Passwords do not match."
  }
  if (formData.get("terms") !== "on") {
    return "You must agree to the terms and privacy policy."
  }
  return null
}

function isStrongPassword(value: string) {
  return value.length >= 8 && /[A-Za-z]/.test(value) && /\d/.test(value)
}

function authErrorMessage(error: unknown) {
  const message = error instanceof Error ? error.message : String(error ?? "")
  if (isAuthRateLimited(error)) {
    return "Too many sign-in attempts. Please wait and try again later."
  }
  if (/email.*exist|already.*email|duplicate/i.test(message)) {
    return "An account already exists with this email address."
  }
  if (/invalid|unauthorized|password|credentials|identity/i.test(message)) {
    return "Please check your account details and try again."
  }
  if (/duplicate|already exists/i.test(message)) {
    return "An account already exists with this email address."
  }
  if (/network|fetch|ECONNREFUSED|ENOTFOUND|timeout/i.test(message)) {
    return "We could not reach the account service. Please try again."
  }
  return "We could not complete the request. Please try again."
}

function isAuthRateLimited(error: unknown) {
  const status = errorStatus(error)
  const message = errorMessage(error)
  return status === 429 || /rate.?limit|too many attempts|too many authentication/i.test(message)
}

function isAuthServiceUnavailable(error: unknown) {
  const status = errorStatus(error)
  const message = errorMessage(error)
  return status === 503 || /authentication protection|service temporarily unavailable/i.test(message)
}

function errorStatus(error: unknown) {
  if (!error || typeof error !== "object") return undefined
  const value = error as Record<string, unknown>
  const response = value.response
  if (response && typeof response === "object") {
    const responseStatus = (response as Record<string, unknown>).status
    if (typeof responseStatus === "number") return responseStatus
  }
  for (const key of ["status", "statusCode"]) {
    if (typeof value[key] === "number") return value[key] as number
  }
  return undefined
}

function errorMessage(error: unknown) {
  if (error instanceof Error) return error.message
  if (typeof error === "string") return error
  if (error && typeof error === "object") {
    const value = error as Record<string, unknown>
    if (typeof value.message === "string") return value.message
    const response = value.response
    if (response && typeof response === "object") {
      const data = (response as Record<string, unknown>).data
      if (data && typeof data === "object" && typeof (data as Record<string, unknown>).message === "string") {
        return (data as Record<string, unknown>).message as string
      }
    }
  }
  return ""
}

function safeServerError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error ?? "")
  return message.replace(/Bearer\s+[A-Za-z0-9._-]+/g, "Bearer [redacted]")
    .replace(/password[^,}\s]*/gi, "password=[redacted]")
    .slice(0, 500)
}

async function storefrontOrigin() {
  const configured =
    process.env.NEXT_PUBLIC_STOREFRONT_URL || process.env.NEXT_PUBLIC_BASE_URL
  if (configured) {
    return configured.replace(/\/+$/, "")
  }
  const headers = await nextHeaders()
  const host = headers.get("x-forwarded-host") ?? headers.get("host") ?? "localhost:8000"
  const proto = headers.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https")
  return `${proto}://${host}`
}

function decodeAuthProfile(token: string) {
  const payload = token.split(".")[1]
  if (!payload) {
    return { email: "", first_name: "", last_name: "" }
  }
  const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
    user_metadata?: Record<string, unknown>
  }
  const metadata = parsed.user_metadata ?? {}
  const name = text(metadata.name)
  const firstName = text(metadata.given_name) || name.split(" ")[0] || ""
  const lastName = text(metadata.family_name) || name.split(" ").slice(1).join(" ")
  return {
    email: text(metadata.email).toLowerCase(),
    first_name: firstName,
    last_name: lastName,
  }
}

function text(value: unknown) {
  return normalizeText(value)
}

function validateCustomerProfileUpdate(body: HttpTypes.StoreUpdateCustomer) {
  if ("first_name" in body && body.first_name) {
    const error = validatePersonName(String(body.first_name), "First name")
    if (error) return error
  }
  if ("last_name" in body && body.last_name) {
    const error = validatePersonName(String(body.last_name), "Last name")
    if (error) return error
  }
  if ("phone" in body) {
    const error = validateSriLankanPhone(String(body.phone ?? ""))
    if (error) return error
  }
  return null
}

function isNextRedirect(error: unknown) {
  return typeof (error as { digest?: unknown })?.digest === "string" &&
    String((error as { digest: string }).digest).startsWith("NEXT_REDIRECT")
}

export const addCustomerAddress = async (
  currentState: Record<string, unknown>,
  formData: FormData
): Promise<any> => {
  const isDefaultBilling = (currentState.isDefaultBilling as boolean) || false
  const isDefaultShipping = (currentState.isDefaultShipping as boolean) || false

  const address = {
    first_name: text(formData.get("first_name")),
    last_name: text(formData.get("last_name")),
    company: text(formData.get("company")),
    address_1: text(formData.get("address_1")),
    address_2: text(formData.get("address_2")),
    city: text(formData.get("city")),
    postal_code: text(formData.get("postal_code")),
    province: text(formData.get("province")),
    country_code: text(formData.get("country_code")).toLowerCase(),
    phone: text(formData.get("phone")),
    is_default_billing: isDefaultBilling,
    is_default_shipping: isDefaultShipping,
  }

  const fieldErrors = validateCustomerAddressFields(address)
  if (Object.keys(fieldErrors).length) {
    return {
      success: false,
      error: "Please check the highlighted address fields.",
      fieldErrors,
    }
  }

  const headers = {
    ...(await getAuthHeaders()),
  }

  return sdk.client
    .fetch<{ address: HttpTypes.StoreCustomerAddress }>("/store/cba/v1/account/addresses", {
      method: "POST",
      body: address,
      headers,
    })
    .then(async () => {
      const customerCacheTag = await getCacheTag("customers")
      if (customerCacheTag) revalidateTag(customerCacheTag)
      revalidatePath("/[countryCode]/account", "layout")
      return { success: true, error: null }
    })
    .catch((err) => {
      return { success: false, error: err.toString() }
    })
}

export const deleteCustomerAddress = async (
  addressId: string
): Promise<{ success: boolean; error: string | null }> => {
  if (!SAFE_MEDUSA_ID_PATTERN.test(addressId)) {
    return { success: false, error: "Address ID is invalid" }
  }

  const headers = {
    ...(await getAuthHeaders()),
  }

  return await sdk.client
    .fetch<{ id: string; deleted: boolean }>(
      `/store/cba/v1/account/addresses/${addressId}`,
      { method: "DELETE", headers }
    )
    .then(async () => {
      const customerCacheTag = await getCacheTag("customers")
      if (customerCacheTag) revalidateTag(customerCacheTag)
      revalidatePath("/[countryCode]/account", "layout")
      return { success: true, error: null }
    })
    .catch((err) => {
      return { success: false, error: err.toString() }
    })
}

export const updateCustomerAddress = async (
  currentState: Record<string, unknown>,
  formData: FormData
): Promise<any> => {
  const addressId =
    (currentState.addressId as string) || (formData.get("addressId") as string)

  if (!addressId || !SAFE_MEDUSA_ID_PATTERN.test(addressId)) {
    return { success: false, error: "Address ID is invalid" }
  }

  const address = {
    first_name: text(formData.get("first_name")),
    last_name: text(formData.get("last_name")),
    company: text(formData.get("company")),
    address_1: text(formData.get("address_1")),
    address_2: text(formData.get("address_2")),
    city: text(formData.get("city")),
    postal_code: text(formData.get("postal_code")),
    province: text(formData.get("province")),
    country_code: text(formData.get("country_code")).toLowerCase(),
  } as HttpTypes.StoreUpdateCustomerAddress

  // The Profile billing editor owns the billing role. Address Book edits do
  // not provide these values, so their defaults remain unchanged.
  if (currentState.isDefaultBilling === true) {
    address.is_default_billing = true
  }
  if (currentState.isDefaultShipping === true) {
    address.is_default_shipping = true
  }

  const phone = text(formData.get("phone"))

  if (phone) {
    address.phone = phone
  }

  const fieldErrors = validateCustomerAddressFields({
    ...address,
    phone,
  })
  if (Object.keys(fieldErrors).length) {
    return {
      success: false,
      error: "Please check the highlighted address fields.",
      fieldErrors,
    }
  }

  const headers = {
    ...(await getAuthHeaders()),
  }

  return sdk.client
    .fetch<{ address: HttpTypes.StoreCustomerAddress }>(
      `/store/cba/v1/account/addresses/${addressId}`,
      { method: "PATCH", body: address, headers }
    )
    .then(async () => {
      const customerCacheTag = await getCacheTag("customers")
      if (customerCacheTag) revalidateTag(customerCacheTag)
      revalidatePath("/[countryCode]/account", "layout")
      return { success: true, error: null }
    })
    .catch((err) => {
      return { success: false, error: err.toString() }
    })
}

function validateCustomerAddress(address: {
  first_name?: string | null
  last_name?: string | null
  address_1?: string | null
  city?: string | null
  postal_code?: string | null
  country_code?: string | null
  phone?: string | null
}) {
  const fieldErrors = validateCustomerAddressFields(address)
  return firstFieldError(fieldErrors)
}

function validateCustomerAddressFields(address: {
  first_name?: string | null
  last_name?: string | null
  address_1?: string | null
  city?: string | null
  postal_code?: string | null
  country_code?: string | null
  phone?: string | null
}) {
  const fieldErrors: Record<string, string> = {}
  if (!address.first_name || !address.last_name) {
    if (!address.first_name) fieldErrors.first_name = "First name is required."
    if (!address.last_name) fieldErrors.last_name = "Last name is required."
  }
  if (address.first_name) {
    const firstNameError = validatePersonName(address.first_name, "First name")
    if (firstNameError) fieldErrors.first_name = firstNameError
  }
  if (address.last_name) {
    const lastNameError = validatePersonName(address.last_name, "Last name")
    if (lastNameError) fieldErrors.last_name = lastNameError
  }
  const addressError = validateSafeAddressText(address.address_1 ?? "", "Street address")
  if (addressError) fieldErrors.address_1 = addressError
  const cityError = validatePlaceName(address.city ?? "", "City")
  if (cityError) fieldErrors.city = cityError
  if (!address.country_code) {
    fieldErrors.country_code = "Country is required."
  } else if (address.country_code.toLowerCase() !== "lk") {
    fieldErrors.country_code = "Country must be Sri Lanka."
  }
  const postalCodeError = validateSriLankanPostalCode(address.postal_code ?? "")
  if (postalCodeError) fieldErrors.postal_code = postalCodeError
  const phoneError = validateSriLankanPhone(address.phone ?? "")
  if (phoneError) {
    fieldErrors.phone = phoneError
  }
  return fieldErrors
}

export async function setCustomerAddressDefault(
  addressId: string,
  role: "shipping" | "billing",
  value: boolean
): Promise<{ success: boolean; error: string | null }> {
  if (!SAFE_MEDUSA_ID_PATTERN.test(addressId)) {
    return { success: false, error: "Address ID is invalid" }
  }

  try {
    const headers = await getAuthHeaders()
    await sdk.client.fetch<{ address: HttpTypes.StoreCustomerAddress }>(
      `/store/cba/v1/account/addresses/${addressId}`,
      {
        method: "PATCH",
        body: {
          [role === "shipping" ? "is_default_shipping" : "is_default_billing"]: value,
        },
        headers,
      }
    )
    const customerCacheTag = await getCacheTag("customers")
    if (customerCacheTag) revalidateTag(customerCacheTag)
    revalidatePath("/[countryCode]/account", "layout")
    return { success: true, error: null }
  } catch {
    return { success: false, error: "Could not update the address default." }
  }
}

function firstFieldError(fieldErrors: Record<string, string>) {
  return Object.values(fieldErrors)[0] ?? null
}
