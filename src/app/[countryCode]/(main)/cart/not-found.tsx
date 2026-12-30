import NotFoundPage from "@modules/common/components/not-found-page"
import { Metadata } from "next"

export const metadata: Metadata = {
  title: "Page not found",
  description: "The page you tried to access does not exist.",
}

export default function NotFound() {
  return (
    <NotFoundPage message="We couldn't load your cart. Clear your cookies and try again, or search for a product to keep shopping." />
  )
}
