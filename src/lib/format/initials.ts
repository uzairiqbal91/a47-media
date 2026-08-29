/**
 * Two-letter initials for an avatar fallback (DESIGN.md §6.2).
 *
 * `.filter(Boolean)` is the part worth keeping: `' Acme Media'.split(/\s+/)` yields a leading empty
 * string, and `''[0]` is `undefined`, so an unfiltered version renders "UM" — or "undefined" sliced
 * to two characters — for any name with a leading space. Three near-copies of this existed before
 * ENG-436 and only some of them had the filter.
 *
 * Returns `''` for a name that is empty or entirely whitespace; callers render the empty avatar
 * rather than a placeholder letter, because a wrong initial is worse than none.
 */
export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => word[0])
    .join('')
    .toUpperCase()
    .slice(0, 2)
}
