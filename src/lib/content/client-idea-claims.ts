/**
 * ENG-1528 — the check on a piece written from a client's idea (knowledge shelf). PURE.
 *
 * No news research stands behind such a piece, and a clean own-copy piece with no sources would publish
 * freely (`publish-sources.ts`), with the claim judge skipping it (no excerpts). So an idea piece is
 * ALWAYS for a person to approve: this check never makes it clean, it only tells that person what to look
 * at. It lists, from the written title and body:
 *   - every figure no confirmed fact or cited source carries (`inventedFigures`, with the brand-claim
 *     words — "first", "best", "award-winning" — checked in every sentence, as for own copy);
 *   - the names, dates and scale words the own-copy check finds unbacked (`writtenClaims`, computed by
 *     the caller with `ownCopyUnsupportedClaims` against the same support);
 *   - the idea's own unbacked claims that the written piece carries (one it left out cannot mislead a
 *     reader; the idea's format words — "60-second" — would only be noise), except words of the brand's
 *     own name.
 * The brand's own names are not claims: "Torchlight 10" is a name, not a figure, so the written piece is
 * read with them blanked out ({@link withoutBrandNames}).
 * Support is the supporting research (none: there is no news search), the cited sources and the
 * confirmed facts — never the knowledge brief, the shelf or the instructions, which are background.
 */
import { allowedYearsAt, buildClaimWordPool, buildNumberPool, inventedFigures } from './source-numbers'

export interface ClientIdeaClaimsRecord {
  version: 1
  origin: 'knowledge_idea'
  /** flagged: something to check is listed. review: nothing found, still a person's call. unchecked: no text. */
  status: 'flagged' | 'review' | 'unchecked'
  claims: string[]
}

export const CLIENT_IDEA_CLAIMS_SHOWN = 40

/**
 * The text with each brand name (and its possessive: "Torchlight 10’s") blanked out, so a figure in the
 * name is never read as a claim. Longest name first; a name is matched whole, ignoring case. PURE.
 */
export function withoutBrandNames(text: string, brandNames: readonly string[] | undefined): string {
  const names = [...new Set((brandNames ?? []).map((name) => name.trim()).filter((name) => name.length >= 2))]
    .sort((a, b) => b.length - a.length)
  return names.reduce((out, name) => {
    const words = name.split(/\s+/).map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+')
    return out.replace(new RegExp(`(?<![\\p{L}\\p{N}])${words}(?:['’]s)?(?![\\p{L}\\p{N}])`, 'giu'), ' ')
  }, text)
}

/** Is this claim only words of a brand name ("10", "10’s", "Torchlight 10")? PURE. */
function isPartOfBrandName(claim: string, brandNames: readonly string[] | undefined): boolean {
  const words = claim.replace(/['’]s$/i, '').trim().toLocaleLowerCase()
  if (!words) return false
  return (brandNames ?? []).some((name) => ` ${name.trim().toLocaleLowerCase().replace(/\s+/g, ' ')} `.includes(` ${words} `))
}

export function clientIdeaClaims(input: {
  /** The written piece: its title and body. */
  written: string
  /** The idea's own unbacked claims (`ownCopyUnsupportedClaims` on the idea). */
  ideaClaims: readonly string[] | undefined
  /** The written piece's unbacked names, dates and scale words (`ownCopyUnsupportedClaims` on it). */
  writtenClaims: readonly string[] | undefined
  supportingResearch: string | null | undefined
  confirmedFacts: string | null | undefined
  sources: ReadonlyArray<{ excerpt?: string | null; title?: string | null }>
  brandNames?: readonly string[]
  now: Date
}): ClientIdeaClaimsRecord {
  const written = withoutBrandNames(input.written, input.brandNames).trim()
  if (!written) {
    const known = [...(input.ideaClaims ?? []), ...(input.writtenClaims ?? [])]
    return { version: 1, origin: 'knowledge_idea', status: 'unchecked', claims: [...new Set(known)].slice(0, CLIENT_IDEA_CLAIMS_SHOWN) }
  }
  // Read against the piece as written (a name that holds the brand's, "Torchlight 10 Foundation", is
  // kept); only a claim that is part of the brand's name ("10", "10’s") goes.
  const carried = input.written.toLocaleLowerCase()
  const known = [
    ...(input.ideaClaims ?? []).filter((claim) => carried.includes(claim.toLocaleLowerCase()) && !isPartOfBrandName(claim, input.brandNames)),
    ...(input.writtenClaims ?? []),
  ]
  const support = { sources: input.sources, operatorTexts: [input.supportingResearch, input.confirmedFacts], brandNames: input.brandNames, ownCopy: true }
  const figures = inventedFigures({ caption: written }, buildNumberPool(support), allowedYearsAt(input.now), buildClaimWordPool(support))
    .map((figure) => figure.surface)
  const claims = [...new Set([...known, ...figures])]
  return { version: 1, origin: 'knowledge_idea', status: claims.length > 0 ? 'flagged' : 'review', claims: claims.slice(0, CLIENT_IDEA_CLAIMS_SHOWN) }
}
