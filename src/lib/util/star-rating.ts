export const STAR_COUNT = 5

/**
 * How much of each star to fill, from 0 to 1.
 * Products without reviews intentionally show every star filled.
 */
export function getStarFills(
  average: number | null | undefined,
  count: number | null | undefined
): number[] {
  const hasReviews =
    typeof average === "number" && Number.isFinite(average) && (count ?? 0) > 0
  const value = hasReviews
    ? Math.max(0, Math.min(STAR_COUNT, average))
    : STAR_COUNT

  return Array.from({ length: STAR_COUNT }, (_, index) => {
    const fill = Math.max(0, Math.min(1, value - index))
    return Math.round(fill * 100) / 100
  })
}
