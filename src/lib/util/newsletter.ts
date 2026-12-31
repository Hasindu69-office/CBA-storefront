/** Mirrors the `result` codes of POST /store/cba/v1/newsletter/subscriptions. */
export type NewsletterSubscribeResult =
  | "accepted"
  | "already_subscribed"
  | "confirmation_sent"
  | "confirmation_resent"
