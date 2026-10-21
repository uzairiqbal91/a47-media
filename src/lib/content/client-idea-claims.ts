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
 *   - the idea's own unbacked claims.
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
  const written = input.written.trim()
  const known = [...(input.ideaClaims ?? []), ...(input.writtenClaims ?? [])]
  if (!written) {
    return { version: 1, origin: 'knowledge_idea', status: 'unchecked', claims: [...new Set(known)].slice(0, CLIENT_IDEA_CLAIMS_SHOWN) }
  }
  const support = { sources: input.sources, operatorTexts: [input.supportingResearch, input.confirmedFacts], brandNames: input.brandNames, ownCopy: true }
  const figures = inventedFigures({ caption: written }, buildNumberPool(support), allowedYearsAt(input.now), buildClaimWordPool(support))
    .map((figure) => figure.surface)
  const claims = [...new Set([...known, ...figures])]
  return { version: 1, origin: 'knowledge_idea', status: claims.length > 0 ? 'flagged' : 'review', claims: claims.slice(0, CLIENT_IDEA_CLAIMS_SHOWN) }
}
