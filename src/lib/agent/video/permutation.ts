/**
 * A storyboard reorder payload must be a FULL permutation of the existing scene indices — every index
 * `0..length-1` present exactly once. A subset silently deletes scenes (and their render/billing state),
 * a duplicate clones one, and an out-of-range index injects an `undefined` hole. The reorder tool and
 * the reorder REST route both validate with this before applying `order.map(i => sections[i])`.
 */
export function isFullPermutation(order: unknown, length: number): order is number[] {
  if (!Array.isArray(order) || order.length !== length) return false
  const seen = new Set<number>()
  for (const idx of order) {
    if (typeof idx !== 'number' || !Number.isInteger(idx) || idx < 0 || idx >= length || seen.has(idx)) {
      return false
    }
    seen.add(idx)
  }
  return true
}
