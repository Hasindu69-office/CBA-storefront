"use server"

import { sdk } from "@lib/config"
import { getClientIpHeaders } from "@lib/data/client-ip"
import { RECAPTCHA_FORM_FIELD, recaptchaHeaders } from "@lib/recaptcha"
import {
  normalizeEmail,
  normalizeText,
  validateEmail,
  validatePersonName,
  validateSafeMessageText,
  validateSriLankanPhone,
} from "@lib/util/storefront-form-validation"

export type ContactInquiryFormState = {
  status: "idle" | "success" | "error"
  message?: string
  error?: string
  fieldErrors?: Record<string, string>
}

type ContactInquiryResponse =
  | {
      success: true
      inquiry?: {
        reference?: string
        status?: string
        message?: string
      }
    }
  | {
      success: false
      error?: {
        message?: string
        fields?: Record<string, string>
        code?: string
      }
    }

const CONTACT_INQUIRY_CATEGORIES = [
  "general",
  "sales",
  "service",
  "warranty",
  "delivery",
  "billing",
  "corporate",
  "other",
] as const

const PREFERRED_CONTACT_METHODS = [
  "email",
  "phone",
  "whatsapp",
  "none",
] as const

const CATEGORY_SET = new Set<string>(CONTACT_INQUIRY_CATEGORIES)
const METHOD_SET = new Set<string>(PREFERRED_CONTACT_METHODS)

export async function submitContactInquiry(
  _prevState: ContactInquiryFormState,
  formData: FormData
): Promise<ContactInquiryFormState> {
  const values = {
    name: normalizeText(formData.get("name")),
    email: normalizeEmail(formData.get("email")),
    phone: normalizeText(formData.get("phone")),
    category: normalizeText(formData.get("category")),
    subject: normalizeText(formData.get("subject")),
    message: normalizeText(formData.get("message")),
    preferred_contact_method: normalizeText(
      formData.get("preferred_contact_method") ?? "email"
    ),
    marketing_opt_in: formData.get("marketing_opt_in") === "on",
    honeypot: normalizeText(formData.get("company_website")),
  }

  const fieldErrors = validateContactInquiry(values)
  if (Object.keys(fieldErrors).length) {
    return {
      status: "error",
      error: "Please check the highlighted fields and try again.",
      fieldErrors,
    }
  }

  const body = {
    name: values.name,
    email: values.email,
    phone: values.phone || null,
    category: values.category,
    subject: values.subject,
    message: values.message,
    preferred_contact_method: values.preferred_contact_method,
    source_page: "/contact",
    customer_consent_to_contact: true as const,
    marketing_opt_in: values.marketing_opt_in,
    honeypot: values.honeypot || null,
  }

  try {
    const response = await sdk.client.fetch<ContactInquiryResponse>(
      "/store/cba/v1/inquiries/contact",
      {
        method: "POST",
        headers: {
          ...recaptchaHeaders(formData.get(RECAPTCHA_FORM_FIELD)),
          ...(await getClientIpHeaders()),
        },
        body,
        cache: "no-store",
      }
    )

    if (!response.success) {
      return {
        status: "error",
        error:
          response.error?.message ??
          "We could not send your message. Please try again later.",
        fieldErrors: response.error?.fields,
      }
    }

    return {
      status: "success",
      message:
        response.inquiry?.message ??
        "Thank you. Your message has been received and our team will get back to you soon.",
    }
  } catch (error: any) {
    const fields = extractFieldErrors(error)
    return {
      status: "error",
      error:
        error?.message && !/^bad request$/i.test(String(error.message))
          ? String(error.message)
          : "We could not send your message. Please try again later.",
      fieldErrors: fields,
    }
  }
}

function validateContactInquiry(values: {
  name: string
  email: string
  phone: string
  category: string
  subject: string
  message: string
  preferred_contact_method: string
}): Record<string, string> {
  const errors: Record<string, string> = {}

  const nameError = validatePersonName(values.name, "Name", { max: 80 })
  if (nameError) errors.name = nameError

  const emailError = validateEmail(values.email)
  if (emailError) errors.email = emailError

  const phoneError = validateSriLankanPhone(values.phone, { required: false })
  if (phoneError) errors.phone = phoneError

  if (!CATEGORY_SET.has(values.category)) {
    errors.category = "Please select a category."
  }

  const subjectError = validateSafeMessageText(values.subject, "Subject", {
    min: 5,
    max: 120,
  })
  if (subjectError) errors.subject = subjectError

  const messageError = validateSafeMessageText(values.message, "Message", {
    min: 10,
    max: 2000,
  })
  if (messageError) errors.message = messageError

  if (!METHOD_SET.has(values.preferred_contact_method)) {
    errors.preferred_contact_method = "Please select a preferred contact method."
  }

  return errors
}

function extractFieldErrors(error: unknown): Record<string, string> | undefined {
  if (!error || typeof error !== "object") return undefined
  const candidate = error as {
    fields?: Record<string, string>
    error?: { fields?: Record<string, string> }
  }
  if (candidate.fields && typeof candidate.fields === "object") {
    return candidate.fields
  }
  if (candidate.error?.fields && typeof candidate.error.fields === "object") {
    return candidate.error.fields
  }
  return undefined
}
