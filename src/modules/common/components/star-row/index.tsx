import { getStarFills } from "@lib/util/star-rating"

type StarRowProps = {
  average: number | null | undefined
  count: number | null | undefined
  className?: string
  starClassName?: string
}

// The star shape spans x=2..18 of its 20-unit viewBox, so clip against the
// shape rather than the box to keep small fractions visible.
const STAR_START = 10
const STAR_WIDTH = 80

/** Decorative stars; the parent must provide the accessible rating text. */
export default function StarRow({
  average,
  count,
  className = "gap-0.5",
  starClassName = "h-3.5 w-3.5",
}: StarRowProps) {
  return (
    <span
      className={`inline-flex flex-shrink-0 items-center leading-none ${className}`}
      aria-hidden="true"
    >
      {getStarFills(average, count).map((fill, index) => (
        <span key={index} className={`relative block ${starClassName}`}>
          {fill < 1 && <StarIcon filled={false} />}
          {fill > 0 && (
            <StarIcon
              filled
              clipRight={
                fill < 1 ? 100 - (STAR_START + fill * STAR_WIDTH) : undefined
              }
            />
          )}
        </span>
      ))}
    </span>
  )
}

function StarIcon({
  filled,
  clipRight,
}: {
  filled: boolean
  clipRight?: number
}) {
  return (
    <svg
      viewBox="0 0 20 20"
      className={`absolute inset-0 h-full w-full ${
        filled ? "text-brand" : "text-[#d4d4d8]"
      }`}
      style={
        clipRight === undefined
          ? undefined
          : { clipPath: `inset(0 ${clipRight.toFixed(1)}% 0 0)` }
      }
      fill={filled ? "currentColor" : "none"}
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      focusable="false"
    >
      <path d="m10 2.5 2.2 4.5 4.9.7-3.5 3.4.8 4.9-4.4-2.3L5.6 16l.8-4.9L2.9 7.7l4.9-.7L10 2.5Z" />
    </svg>
  )
}
