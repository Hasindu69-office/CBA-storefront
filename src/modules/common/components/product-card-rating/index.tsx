import StarRow from "@modules/common/components/star-row"

type ProductCardRatingValue = {
  average: number
  count: number
} | null

type ProductCardRatingProps = {
  rating: ProductCardRatingValue
  compact?: boolean
}

export default function ProductCardRating({
  rating,
  compact = false,
}: ProductCardRatingProps) {
  const hasReviews = Boolean(rating && rating.count > 0)
  const label = hasReviews
    ? `${rating!.average.toFixed(1)} out of 5 stars from ${rating!.count} ${
        rating!.count === 1 ? "review" : "reviews"
      }`
    : "No reviews yet"

  return (
    <span
      className={[
        "flex min-w-0 flex-shrink-0 items-center gap-1",
        compact
          ? "text-[8px] leading-3 xsmall:text-[9px] medium:text-[10px] medium:leading-4"
          : "text-[10px] leading-4",
      ].join(" ")}
      role="img"
      aria-label={label}
    >
      <StarRow
        average={rating?.average}
        count={rating?.count}
        className={compact ? "h-3 gap-px medium:h-3.5" : "h-4 gap-0.5"}
        starClassName={
          compact ? "h-2.5 w-2.5 medium:h-3 medium:w-3" : "h-3.5 w-3.5"
        }
      />
      {hasReviews && (
        <>
          <span className="font-bold text-black">{rating!.average.toFixed(1)}</span>
          <span className="text-[#8a8a8f]">({rating!.count})</span>
        </>
      )}
    </span>
  )
}
