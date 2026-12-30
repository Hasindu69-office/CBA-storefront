import { Metadata } from "next"

import ProfilePhone from "@modules/account//components/profile-phone"
import ProfileBillingAddress from "@modules/account/components/profile-billing-address"
import ProfileEmail from "@modules/account/components/profile-email"
import ProfileName from "@modules/account/components/profile-name"
import ProfilePassword from "@modules/account/components/profile-password"

import { notFound } from "next/navigation"
import { listRegions } from "@lib/data/regions"
import { retrieveCart } from "@lib/data/cart"
import { deliveryPhoneTarget } from "@lib/util/delivery-phone"
import { retrieveAccountSecurity, retrieveCustomer } from "@lib/data/customer"

export const metadata: Metadata = {
  title: "Profile",
  description: "View and edit your Ebiz profile.",
}

export default async function Profile({ params }: { params: Promise<{ countryCode: string }> }) {
  const { countryCode } = await params
  const [customer, regions, security, cart] = await Promise.all([
    retrieveCustomer(),
    listRegions(),
    retrieveAccountSecurity(),
    retrieveCart(undefined, "id,*shipping_address"),
  ])

  if (!customer || !regions) {
    notFound()
  }

  return (
    <div className="w-full" data-testid="profile-page-wrapper">
      <div className="mb-8 flex flex-col gap-y-4">
        <h1 className="text-2xl-semi">Profile</h1>
        <p className="text-base-regular">
          View and update your profile information, including your name, email,
          and phone number. You can also update your billing address, or change
          your password.
        </p>
      </div>
      <div className="flex flex-col gap-y-8 w-full">
        <ProfileName customer={customer} />
        <Divider />
        <ProfileEmail customer={customer} security={security} countryCode={countryCode} />
        <Divider />
        <ProfilePhone
          customer={customer}
          deliveryTarget={deliveryPhoneTarget(customer, cart)}
        />
        <Divider />
        <ProfilePassword security={security} />
        <Divider />
        <ProfileBillingAddress customer={customer} regions={regions} />
      </div>
    </div>
  )
}

const Divider = () => {
  return <div className="w-full h-px bg-gray-200" />
}
;``
