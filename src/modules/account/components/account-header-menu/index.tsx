"use client"

import { signout } from "@lib/data/customer"
import { getStoreCountryCode } from "@lib/util/routes"
import { ArrowRightOnRectangle, CubeSolid, House, User } from "@medusajs/icons"
import AuthAwareLink from "@modules/account/components/auth-aware-link"
import LocalizedClientLink from "@modules/common/components/localized-client-link"
import { useParams, usePathname } from "next/navigation"
import { useEffect, useId, useRef, useState } from "react"

const menuLinks = [
  {
    href: "/account",
    label: "Dashboard",
    testId: "header-dashboard-link",
    icon: House,
  },
  {
    href: "/account/orders",
    label: "Orders",
    testId: "header-orders-link",
    icon: CubeSolid,
  },
  {
    href: "/account/profile",
    label: "Account Details",
    testId: "header-profile-link",
    icon: User,
  },
]

type AccountHeaderMenuProps = {
  authenticated: boolean
  className?: string
  caret?: boolean
  children: React.ReactNode
}

export default function AccountHeaderMenu({
  authenticated,
  className,
  caret = false,
  children,
}: AccountHeaderMenuProps) {
  const { countryCode } = useParams()
  const pathname = usePathname()
  const [open, setOpen] = useState(false)
  const [pending, setPending] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const menuId = useId()

  useEffect(() => {
    setOpen(false)
  }, [pathname])

  useEffect(() => {
    if (!open) {
      return
    }

    function onPointerDown(event: MouseEvent) {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false)
      }
    }

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false)
      }
    }

    document.addEventListener("mousedown", onPointerDown)
    document.addEventListener("keydown", onKeyDown)

    return () => {
      document.removeEventListener("mousedown", onPointerDown)
      document.removeEventListener("keydown", onKeyDown)
    }
  }, [open])

  if (!authenticated) {
    return (
      <AuthAwareLink href="/account" authenticated={false} className={className}>
        {children}
      </AuthAwareLink>
    )
  }

  const handleLogout = async () => {
    if (pending) {
      return
    }

    setPending(true)

    try {
      await signout(getStoreCountryCode(countryCode))
    } catch (error) {
      const digest =
        typeof error === "object" && error && "digest" in error
          ? String((error as { digest?: unknown }).digest ?? "")
          : ""

      if (digest.startsWith("NEXT_REDIRECT")) {
        throw error
      }

      setPending(false)
    }
  }

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        className={`cursor-pointer bg-transparent p-0 text-left ${className ?? ""}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        aria-label="Account menu"
        onClick={() => setOpen((value) => !value)}
      >
        {children}
        {caret ? (
          <svg
            aria-hidden="true"
            viewBox="0 0 20 20"
            className={`h-4 w-4 shrink-0 text-gray-500 transition-transform ${
              open ? "rotate-180" : ""
            }`}
          >
            <path
              d="M5.5 7.5 10 12l4.5-4.5"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        ) : null}
      </button>
      {open ? (
        <div
          id={menuId}
          role="menu"
          aria-label="Account"
          className="absolute right-0 top-[calc(100%+10px)] z-[80] w-[200px] overflow-hidden rounded-xl border border-gray-100 bg-white py-1.5 shadow-[0_16px_40px_rgba(17,24,39,0.14)]"
        >
          {menuLinks.map(({ href, label, testId, icon: Icon }) => (
            <LocalizedClientLink
              key={href}
              href={href}
              role="menuitem"
              data-testid={testId}
              className="flex items-center gap-2.5 px-3.5 py-2.5 text-[14px] font-semibold text-gray-950 transition-colors hover:bg-orange-50 hover:text-[#ff5c0e]"
              onClick={() => setOpen(false)}
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span>{label}</span>
            </LocalizedClientLink>
          ))}
          <button
            type="button"
            role="menuitem"
            data-testid="logout-button"
            disabled={pending}
            className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-[14px] font-semibold text-gray-600 transition-colors hover:bg-gray-50 hover:text-gray-950 disabled:cursor-wait disabled:opacity-60"
            onClick={handleLogout}
          >
            <ArrowRightOnRectangle className="h-4 w-4 shrink-0" />
            <span>{pending ? "Logging out..." : "Log out"}</span>
          </button>
        </div>
      ) : null}
    </div>
  )
}
