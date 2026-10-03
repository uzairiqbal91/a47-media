/**
 * ENG-893 — `carousel_copy.own_copy_claims`, read back. Every specific claim in the operator's draft
 * that no found source backs (`unsupported`), and the ones no slide carries because the slides
 * reworded or dropped them (`off_slides`). The per-slide `copy_policy.operator_claim_unsupported`
 * flags cover the rest.
 *
 * NO IMPORTS, on purpose: the review panel (a client component) reads it, and a lib chain that
 * reaches a server-only module from a client file builds clean locally and fails on Vercel.
 */

/** One claim as shown: a token, clipped. */
export const OWN_COPY_CLAIM_MAX_CHARS = 60
/** A bound on what is read back, far above any real draft (a 6,000-character draft). */
const OWN_COPY_CLAIMS_READ_MAX = 500

/** A stored claim list, clamped: strings only, trimmed, clipped, de-duplicated. Never truncated silently. */
export function readClaimList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const claims: string[] = []
  for (const claim of raw.slice(0, OWN_COPY_CLAIMS_READ_MAX)) {
    if (typeof claim !== 'string') continue
    const text = claim.replace(/\s+/g, ' ').trim()
    const clipped = text.length <= OWN_COPY_CLAIM_MAX_CHARS ? text : `${text.slice(0, OWN_COPY_CLAIM_MAX_CHARS - 1).trimEnd()}…`
    if (clipped && !claims.includes(clipped)) claims.push(clipped)
  }
  return claims
}

/**
 * `carousel_copy.own_copy_claims` as stored, clamped (`carousel_copy` is edited from the browser).
 * Null when the piece is not own copy.
 */
export function readOwnCopyClaims(carouselCopy: unknown): { unsupported: string[]; offSlides: string[] } | null {
  const record = carouselCopy && typeof carouselCopy === 'object' && !Array.isArray(carouselCopy)
    ? (carouselCopy as Record<string, unknown>).own_copy_claims
    : null
  if (!record || typeof record !== 'object' || Array.isArray(record)) return null
  const claims = record as Record<string, unknown>
  return { unsupported: readClaimList(claims.unsupported), offSlides: readClaimList(claims.off_slides) }
}

/**
 * The first `limit` claims named, and how many more there are — so a long list is shortened out loud,
 * never silently: "hundreds, Bursa, Malaysia and 17 more".
 */
export function nameClaims(claims: readonly string[], limit: number): string {
  const named = claims.slice(0, limit).join(', ')
  const more = claims.length - Math.min(claims.length, limit)
  return more > 0 ? `${named} and ${more} more` : named
}

/**
 * ENG-977 — the operator's own FIGURES that the slides carry and no source backs, for the review note.
 * A whole-slide render shows no per-slide copy trace, so without this the reviewer was told only what
 * the slides dropped. Claims with a digit are the figures; the rest stay flagged on the slides' copy.
 */
export function ownCopyFiguresOnSlides(claims: { unsupported: string[]; offSlides: string[] } | null): string[] {
  if (!claims) return []
  return claims.unsupported.filter((claim) => /\d/.test(claim) && !claims.offSlides.includes(claim))
}
