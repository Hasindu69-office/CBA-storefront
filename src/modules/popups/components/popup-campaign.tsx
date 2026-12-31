"use client"

import { Dialog, DialogPanel, DialogTitle, Transition, TransitionChild } from "@headlessui/react"
import { executeRecaptcha } from "@lib/recaptcha-client"
import { reportPopupEvent, StorefrontPopup, subscribeFromPopup } from "@lib/data/popups"
import { normalizeEmail, validateEmail } from "@lib/util/storefront-form-validation"
import { writePopupState } from "@lib/util/popups"
import X from "@modules/common/icons/x"
import { Fragment, useEffect, useRef, useState } from "react"

type Device = "desktop" | "tablet" | "mobile"

const NAVIGABLE_ACTIONS = new Set([
  "internal_url",
  "external_url",
  "product",
  "category",
  "collection",
  "promotion",
])

function showTextEnabled(content: StorefrontPopup["content"]) {
  return content.show_text !== false
}
function showButtonsEnabled(content: StorefrontPopup["content"]) {
  return content.show_buttons !== false
}
function popupAriaLabel(content: StorefrontPopup["content"]) {
  return String(content.title || "").trim() || String(content.image_alt || "").trim() || "Promotion"
}
function imageClickable(campaign: StorefrontPopup) {
  return !showButtonsEnabled(campaign.content) && NAVIGABLE_ACTIONS.has(campaign.action.type)
}

export default function PopupCampaignView({ campaign, device, onClose }: { campaign: StorefrontPopup; device: Device; onClose: () => void }) {
  const [email, setEmail] = useState("")
  const [error, setError] = useState("")
  const [message, setMessage] = useState("")
  const [alreadySubscribed, setAlreadySubscribed] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [closing, setClosing] = useState(false)
  const submitted = useRef(false)
  const dismissed = useRef(false)
  const modal = campaign.presentation_type === "modal" || (device === "mobile" && campaign.content.mobile_presentation === "bottom_sheet")
  const editorial = campaign.content.layout_variant === "editorial_hero"
  const label = popupAriaLabel(campaign.content)

  useEffect(() => {
    if (modal) return
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose() }
    document.addEventListener("keydown", onKey)
    return () => document.removeEventListener("keydown", onKey)
  }, [modal, onClose])

  const dismiss = () => {
    if (dismissed.current) return
    dismissed.current = true
    writePopupState(campaign.id, { dismissed_at: Date.now() })
    void reportPopupEvent(campaign, "dismiss")
    onClose()
  }
  const close = () => {
    if (modal) setClosing(true)
    else dismiss()
  }
  const action = () => {
    writePopupState(campaign.id, { clicked_at: Date.now() })
    void reportPopupEvent(campaign, "cta_click")
    if (!campaign.action.url) return
    if (campaign.action.open_in_new_tab) window.open(campaign.action.url, "_blank", "noopener,noreferrer")
    else window.location.assign(campaign.action.url)
  }
  async function subscribe(event: React.FormEvent) {
    event.preventDefault()
    const normalized = normalizeEmail(email)
    const validation = validateEmail(normalized)
    if (validation) { setError(validation); return }
    if (submitting || submitted.current) return
    setSubmitting(true); setError(""); setMessage("")
    try {
      const token = await executeRecaptcha("newsletter_subscribe")
      const response = await subscribeFromPopup(campaign, normalized, token)
      const existing = response.result === "already_subscribed"
      setMessage(response.message)
      setAlreadySubscribed(existing)
      // Existing subscribers can still try a different address.
      submitted.current = !existing
      writePopupState(campaign.id, { newsletter_submitted: true })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "We could not submit your subscription.")
    } finally { setSubmitting(false) }
  }

  const cardProps = { campaign, device, modal, onClose: close, onAction: action, email, setEmail, error, setError, message, setMessage, alreadySubscribed, submitting, onSubscribe: subscribe }
  const card = editorial ? <EditorialPopupCard {...cardProps} /> : <ClassicPopupCard {...cardProps} />

  if (!modal) return <aside role="region" aria-label={label} className="fixed bottom-[max(1.25rem,env(safe-area-inset-bottom))] right-4 z-[70] w-[min(440px,calc(100vw-2rem))] animate-in slide-in-from-right motion-reduce:animate-none small:right-5">{card}</aside>

  const bottom = device === "mobile" && campaign.content.mobile_presentation === "bottom_sheet"
  const mobileShell = device === "mobile"
  return <Transition appear show={!closing} as={Fragment} afterLeave={dismiss}>
    <Dialog as="div" className="relative z-[80]" onClose={close} aria-label={label}>
      <TransitionChild as={Fragment} enter="ease-out duration-300 motion-reduce:duration-0" enterFrom="opacity-0" enterTo="opacity-100" leave="ease-in duration-200 motion-reduce:duration-0" leaveFrom="opacity-100" leaveTo="opacity-0"><div className="fixed inset-0 bg-grey-90/75 backdrop-blur-[4px]" /></TransitionChild>
      <div className={`fixed inset-0 overflow-y-auto overscroll-contain ${mobileShell ? "overflow-x-hidden" : ""}`}>
        <div className={`flex min-h-full justify-center ${bottom ? "items-end p-0" : mobileShell ? "items-center p-3" : "items-center p-0 small:p-6"}`}>
          <TransitionChild as={Fragment} enter="ease-out duration-300 motion-reduce:duration-0" enterFrom={bottom ? "translate-y-full" : "opacity-0 scale-95"} enterTo={bottom ? "translate-y-0" : "opacity-100 scale-100"} leave="ease-in duration-200 motion-reduce:duration-0" leaveFrom={bottom ? "translate-y-0" : "opacity-100 scale-100"} leaveTo={bottom ? "translate-y-full" : "opacity-0 scale-95"}>
            <DialogPanel className={`w-full ${bottom ? "max-w-none pb-[env(safe-area-inset-bottom)]" : mobileShell ? "max-w-full" : editorial ? "max-w-[1180px]" : "max-w-3xl"}`}>{card}</DialogPanel>
          </TransitionChild>
        </div>
      </div>
    </Dialog>
  </Transition>
}

function EditorialPopupCard(props: any) {
  const { campaign, device, modal, onClose, onAction } = props
  const content = campaign.content
  const stacked = !modal || device === "mobile"
  const image = stacked ? content.mobile_image_url || content.desktop_image_url : content.desktop_image_url || content.mobile_image_url
  const light = !stacked && content.text_tone === "light"
  const showText = showTextEnabled(content)
  const showButtons = showButtonsEnabled(content)
  const clickable = imageClickable(campaign)

  if (stacked) {
    const imageOnly = !showText
    const mobileImageOnly = imageOnly && device === "mobile"
    return <div className={`relative max-h-[calc(100dvh-1rem)] overflow-y-auto overscroll-contain rounded-t-[24px] border border-grey-20 bg-grey-0 shadow-[0_24px_80px_rgba(17,24,39,.35)] small:rounded-[24px] ${device === "mobile" ? "max-w-full overflow-x-hidden" : ""}`}>
      <CloseButton onClose={onClose} />
      <div className={`relative bg-grey-10 ${mobileImageOnly ? "flex max-w-full items-center justify-center" : ""}`}>
        <PopupMedia
          src={image}
          alt={content.image_alt || ""}
          className={mobileImageOnly ? "mx-auto h-auto max-h-[min(85dvh,40rem)] w-full max-w-full object-contain" : imageOnly ? "h-[min(78dvh,36rem)] w-full object-cover" : "h-[clamp(13rem,55vw,20rem)] w-full object-cover"}
          placeholderClassName={mobileImageOnly ? "h-[min(50dvh,24rem)] w-full bg-grey-10" : imageOnly ? "h-[min(78dvh,36rem)] bg-grey-10" : "h-48 bg-grey-10"}
          clickable={clickable}
          onAction={onAction}
          label={popupAriaLabel(content)}
        />
        {imageOnly && showButtons && (
          <div className="pointer-events-none absolute inset-x-0 bottom-0 z-[1] bg-gradient-to-t from-black/75 via-black/35 to-transparent px-6 pb-7 pt-16 small:px-8">
            <div className="pointer-events-auto"><PopupActions {...props} editorial overlay /></div>
          </div>
        )}
      </div>
      {!imageOnly && <div className="bg-grey-0 px-6 py-7 small:px-8 small:py-8"><PopupCopy {...props} editorial /></div>}
      {imageOnly && !showButtons && !showText && <VisuallyHiddenTitle content={content} modal={modal} />}
    </div>
  }

  return <div className="relative h-[min(620px,calc(100dvh-3rem))] min-h-[480px] overflow-hidden rounded-[28px] border border-grey-20 bg-grey-0 shadow-[0_30px_100px_rgba(17,24,39,.38)]">
    <PopupMedia
      src={image}
      alt={content.image_alt || ""}
      className={`absolute inset-0 h-full w-full object-cover ${imagePosition(content.desktop_image_position)}`}
      placeholderClassName="absolute inset-0 bg-gradient-to-br from-orange-50 via-white to-orange-100"
      fill
      clickable={clickable}
      onAction={onAction}
      label={popupAriaLabel(content)}
    />
    <CloseButton onClose={onClose} />
    {(showText || showButtons) && (
      <div className={`relative z-[1] flex h-full ${showText ? "w-[53%] items-center px-12 py-14 large:px-16" : "w-full items-end bg-gradient-to-t from-black/70 via-black/25 to-transparent px-12 pb-12 pt-24 large:px-16"} ${showText && light ? "text-white" : showText ? "text-grey-90" : "text-white"}`}>
        <PopupCopy {...props} editorial light={light || !showText} overlay={!showText && showButtons} />
      </div>
    )}
    {!showText && !showButtons && <VisuallyHiddenTitle content={content} modal={modal} />}
  </div>
}

function ClassicPopupCard(props: any) {
  const { campaign, device, modal, onClose, onAction } = props
  const content = campaign.content
  const showText = showTextEnabled(content)
  const showButtons = showButtonsEnabled(content)
  const hasImage = Boolean(content.desktop_image_url || content.mobile_image_url)
  const clickable = imageClickable(campaign)
  const imageOnly = !showText
  const mobileImageOnly = imageOnly && device === "mobile"

  return <div className={`relative max-h-[calc(100dvh-1rem)] overflow-hidden rounded-t-large border border-grey-20 bg-grey-0 shadow-[0_24px_80px_rgba(17,24,39,.3)] small:max-h-[calc(100dvh-2rem)] small:rounded-large ${device === "mobile" ? "max-w-full overflow-x-hidden" : ""}`}>
    <CloseButton onClose={onClose} />
    {hasImage && (
      <div className={`relative overflow-hidden bg-grey-10 ${mobileImageOnly ? "flex max-w-full items-center justify-center" : imageOnly ? "" : "small:max-h-[22rem]"}`}>
        {!imageOnly && <div className="absolute inset-x-0 bottom-0 z-[1] h-24 bg-gradient-to-t from-grey-90/20 to-transparent" />}
        <PopupMedia
          src={content.desktop_image_url || content.mobile_image_url}
          mobileSrc={content.mobile_image_url || content.desktop_image_url}
          alt={content.image_alt || ""}
          className={mobileImageOnly ? "mx-auto h-auto max-h-[min(85dvh,40rem)] w-full max-w-full object-contain" : imageOnly ? "h-[min(78dvh,36rem)] w-full object-cover" : "max-h-[15rem] w-full object-cover small:max-h-[22rem]"}
          picture
          clickable={clickable}
          onAction={onAction}
          label={popupAriaLabel(content)}
        />
        {imageOnly && showButtons && (
          <div className="pointer-events-none absolute inset-x-0 bottom-0 z-[1] bg-gradient-to-t from-black/75 via-black/35 to-transparent px-6 pb-6 pt-16">
            <div className="pointer-events-auto"><PopupActions {...props} overlay /></div>
          </div>
        )}
      </div>
    )}
    {!imageOnly && (
      <div className="max-h-[calc(100dvh-16rem)] overflow-y-auto overscroll-contain p-6 small:max-h-[calc(100dvh-22rem)] small:p-8">
        <PopupCopy {...props} />
      </div>
    )}
    {imageOnly && !hasImage && showButtons && (
      <div className="p-6"><PopupActions {...props} /></div>
    )}
    {imageOnly && !showButtons && <VisuallyHiddenTitle content={content} modal={modal} />}
  </div>
}

function PopupCopy({ campaign, modal, editorial, light, overlay, onAction, email, setEmail, error, setError, message, setMessage, alreadySubscribed, submitting, onSubscribe, onClose }: any) {
  const content = campaign.content
  const showText = showTextEnabled(content)
  const showButtons = showButtonsEnabled(content)
  const titleClass = editorial
    ? `pr-10 text-[clamp(2rem,4vw,4rem)] font-semibold leading-[1.04] tracking-[-.035em] ${light || overlay ? "text-white" : "text-grey-90"}`
    : "pr-10 text-2xl font-semibold leading-[1.12] tracking-tight text-grey-90 small:text-4xl"
  const title = String(content.title || "").trim() || popupAriaLabel(content)

  return <div className={editorial ? "max-w-[34rem]" : "max-w-xl"}>
    {showText && content.eyebrow && <p className={`mb-3 text-[11px] font-bold uppercase tracking-[0.22em] ${overlay ? "text-orange-200" : "text-brand"} small:text-xs`}>{content.eyebrow}</p>}
    {showText ? (
      modal ? <DialogTitle as="h2" className={titleClass}>{content.title}</DialogTitle> : <h2 className={titleClass}>{content.title}</h2>
    ) : (
      <VisuallyHiddenTitle content={content} modal={modal} fallback={title} />
    )}
    {showText && content.description && <p className={`mt-4 text-sm leading-6 small:text-lg small:leading-7 ${light || overlay ? "text-white/80" : "text-grey-60"}`}>{content.description}</p>}
    {showButtons && <PopupActions campaign={campaign} editorial={editorial} light={light || overlay} onAction={onAction} email={email} setEmail={setEmail} error={error} setError={setError} message={message} setMessage={setMessage} alreadySubscribed={alreadySubscribed} submitting={submitting} onSubscribe={onSubscribe} onClose={onClose} />}
  </div>
}

function PopupActions({ campaign, editorial, light, overlay, onAction, email, setEmail, error, setError, message, setMessage, alreadySubscribed, submitting, onSubscribe, onClose }: any) {
  const content = campaign.content
  const locked = submitting || (Boolean(message) && !alreadySubscribed)
  const messageTone = !alreadySubscribed ? "text-emerald-700" : light || overlay ? "text-white" : "text-grey-90"
  if (campaign.action.type === "newsletter") return <form onSubmit={onSubscribe} noValidate className={overlay ? "" : "mt-7"}>
    <label htmlFor={`popup-email-${campaign.id}`} className="sr-only">Email address</label>
    <div className="flex flex-col gap-3 small:flex-row"><input id={`popup-email-${campaign.id}`} type="email" inputMode="email" autoComplete="email" maxLength={254} value={email} onChange={(event)=>{setEmail(event.target.value);if(error)setError("");if(message)setMessage("")}} placeholder="Email address" disabled={locked} aria-invalid={Boolean(error)} aria-describedby={error?`popup-error-${campaign.id}`:undefined} className="min-h-12 flex-1 rounded-[12px] border border-grey-30 bg-white px-5 text-sm text-grey-90 placeholder:text-grey-50 focus:border-brand focus:outline-none focus:ring-4 focus:ring-brand/15 disabled:opacity-60"/><button disabled={locked} className="min-h-12 rounded-[12px] bg-brand px-6 font-semibold text-white transition-colors hover:bg-brand-hover focus:outline-none focus-visible:ring-4 focus-visible:ring-brand/25 disabled:cursor-not-allowed disabled:opacity-60">{submitting?"Subscribing...":content.primary_cta_label||"Subscribe"}</button></div>
    {content.consent_text&&<p className={`mt-3 text-xs leading-5 ${light?"text-white/70":"text-grey-50"}`}>{content.consent_text}</p>}{error&&<p id={`popup-error-${campaign.id}`} role="alert" className="mt-2 text-sm font-medium text-rose-600">{error}</p>}{message&&<p role="status" className={`mt-2 text-sm font-medium ${messageTone}`}>{message}</p>}
  </form>
  if (campaign.action.type === "none" && !content.secondary_cta_label) return null
  return <div className={`${overlay ? "" : "mt-7"} flex ${editorial?"flex-col small:flex-row small:items-center":"items-center"} gap-2 small:gap-4`}>
    {campaign.action.type!=="none"&&<button type="button" onClick={onAction} className={`group flex min-h-12 items-center justify-center gap-4 rounded-[12px] bg-brand px-7 font-semibold text-white transition-all hover:bg-brand-hover focus:outline-none focus-visible:ring-4 focus-visible:ring-brand/25 ${editorial||overlay?"w-full small:w-auto small:min-w-[190px]":""}`}>{content.primary_cta_label||"Learn more"}<span aria-hidden className="text-xl transition-transform group-hover:translate-x-1">→</span></button>}
    {content.secondary_cta_label&&<button type="button" onClick={onClose} className={`min-h-12 rounded-[10px] px-4 font-medium transition-colors focus:outline-none focus-visible:ring-4 focus-visible:ring-brand/20 ${light?"text-white/80 hover:bg-white/10 hover:text-white":"text-grey-60 hover:bg-grey-10 hover:text-grey-90"}`}>{content.secondary_cta_label}</button>}
  </div>
}

function PopupMedia({
  src,
  mobileSrc,
  alt,
  className,
  placeholderClassName,
  fill,
  picture,
  clickable,
  onAction,
  label,
}: {
  src?: string
  mobileSrc?: string
  alt: string
  className: string
  placeholderClassName?: string
  fill?: boolean
  picture?: boolean
  clickable: boolean
  onAction: () => void
  label: string
}) {
  const media = !src ? (
    <div className={placeholderClassName || className} />
  ) : picture ? (
    <picture className="block max-w-full">
      <source media="(max-width: 767px)" srcSet={mobileSrc || src} />
      <img src={src} alt={alt} className={className} />
    </picture>
  ) : (
    <img src={src} alt={alt} className={className} />
  )

  if (!clickable || !src) return media

  return (
    <button
      type="button"
      onClick={onAction}
      aria-label={label}
      className={`${fill ? "absolute inset-0" : "block w-full max-w-full"} cursor-pointer border-0 bg-transparent p-0 text-left focus:outline-none focus-visible:ring-4 focus-visible:ring-brand/30`}
    >
      {media}
    </button>
  )
}

function VisuallyHiddenTitle({ content, modal, fallback }: { content: StorefrontPopup["content"]; modal?: boolean; fallback?: string }) {
  const title = fallback || popupAriaLabel(content)
  if (modal) return <DialogTitle className="sr-only">{title}</DialogTitle>
  return <h2 className="sr-only">{title}</h2>
}

function CloseButton({ onClose }: { onClose: () => void }) { return <button type="button" onClick={onClose} aria-label="Close promotion" className="absolute right-4 top-4 z-10 flex h-11 w-11 items-center justify-center rounded-circle border border-grey-20 bg-grey-0/95 text-grey-80 shadow-lg transition-colors hover:border-grey-90 hover:bg-grey-90 hover:text-white focus:outline-none focus-visible:border-grey-90 focus-visible:bg-grey-90 focus-visible:text-white focus-visible:ring-4 focus-visible:ring-brand/25"><X size="19" /></button> }
function imagePosition(value?: string) { return value === "left" ? "object-left" : value === "right" ? "object-right" : "object-center" }
