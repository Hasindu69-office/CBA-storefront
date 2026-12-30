import NotFoundPage from "@modules/common/components/not-found-page"
import { Metadata } from "next"

export const metadata: Metadata = {
  title: "Page not found",
  description: "The page you tried to access does not exist.",
}

export default function NotFound() {
  return <NotFoundPage showLogo />
}
