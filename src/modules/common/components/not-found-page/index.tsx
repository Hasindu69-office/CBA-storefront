import LocalizedClientLink from "@modules/common/components/localized-client-link"
import {
  HeadphonesIcon,
  HomeIcon,
  StoreIcon,
} from "@modules/layout/components/cba-icons"
import CbaSearchForm from "@modules/layout/components/cba-search-form"
import Image from "next/image"

type NotFoundPageProps = {
  message?: string
  /** Set where the site header is not rendered, so the page still carries the logo. */
  showLogo?: boolean
}

const secondaryButtonClass =
  "inline-flex h-12 items-center justify-center gap-1.5 rounded-md border border-[#d4d4d8] bg-white px-2 text-[14px] xsmall:gap-2 xsmall:text-[15px] font-bold text-[#151922] transition-colors hover:border-brand hover:text-brand focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"

export default function NotFoundPage({
  message = "The page may have moved, or the link may be incorrect. Search for the product you need, or pick up from one of the pages below.",
  showLogo = false,
}: NotFoundPageProps) {
  return (
    <section
      aria-labelledby="not-found-title"
      data-testid="not-found-page"
      className={`flex flex-col bg-white ${showLogo ? "min-h-screen" : ""}`}
    >
      {showLogo && (
        <div className="border-b border-[#eeeeee]">
          <div className="content-container py-3">
            <LocalizedClientLink href="/" className="inline-block">
              <Image
                src="/images/ebizCBAlogo.png"
                alt="eBiz by Ceylon Business Appliances"
                width={150}
                height={70}
                priority
                className="h-auto w-[130px] small:w-[150px]"
              />
            </LocalizedClientLink>
          </div>
        </div>
      )}

      <div className="content-container grid flex-1 items-center gap-5 py-5 xsmall:gap-8 xsmall:py-8 small:grid-cols-2 small:gap-16 small:py-20">
        <div
          aria-hidden="true"
          className="flex select-none items-center justify-center rounded-[16px] bg-[#fff4ee] px-4 py-2 font-heading text-[96px] font-extrabold leading-none text-brand xsmall:text-[150px] small:order-2 small:py-16 small:text-[170px] large:text-[210px]"
        >
          <span>4</span>
          <Image
            src="/images/Mr.Biz.webp"
            alt=""
            width={600}
            height={600}
            priority
            sizes="(min-width: 1440px) 270px, (min-width: 1024px) 220px, 190px"
            className="-mx-3 h-auto w-[124px] xsmall:w-[190px] small:w-[220px] large:w-[270px]"
          />
          <span>4</span>
        </div>

        <div className="w-full min-w-0 text-center small:max-w-[560px] small:text-left">
          <h1
            id="not-found-title"
            className="text-[26px] font-bold xsmall:text-[30px] leading-tight text-[#151922] small:text-[42px]"
          >
            We couldn&apos;t find that page
          </h1>
          <p className="mx-auto mt-2 max-w-[520px] text-[15px] leading-6 xsmall:mt-3 xsmall:leading-7 text-[#5d6470] small:mx-0 small:text-[16px]">
            {message}
          </p>

          <div className="mt-4 text-left xsmall:mt-6">
            <CbaSearchForm
              inputId="not-found-search"
              listboxId="not-found-search-results"
            />
          </div>

          <nav
            aria-label="Helpful pages"
            className="mt-4 grid grid-cols-3 gap-2 xsmall:gap-3"
          >
            <LocalizedClientLink
              href="/"
              className="inline-flex h-12 items-center justify-center gap-1.5 rounded-md bg-brand px-2 text-[14px] xsmall:gap-2 xsmall:text-[15px] font-bold text-white transition-colors hover:bg-brand-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
            >
              <HomeIcon size={18} aria-hidden="true" />
              Home
            </LocalizedClientLink>
            <LocalizedClientLink href="/store" className={secondaryButtonClass}>
              <StoreIcon size={18} aria-hidden="true" />
              Store
            </LocalizedClientLink>
            <LocalizedClientLink
              href="/contact"
              className={secondaryButtonClass}
            >
              <HeadphonesIcon size={18} aria-hidden="true" />
              Contact
            </LocalizedClientLink>
          </nav>
        </div>
      </div>
    </section>
  )
}
