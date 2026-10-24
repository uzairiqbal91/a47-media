/**
 * Content classification (U5 / R14, R21) — the internal signal the Phase-2 publish gate keys off.
 *
 * A `content_outputs` row's class records what the piece EXPECTS, derived from SERVER-SIDE state and
 * never from the length of its source array or a model-supplied argument:
 *
 *  - `creative`            — no research step backed this piece. Never gated; nothing is rendered to
 *                            the reader (R15) — the class is internal only.
 *  - `factual`             — research ran and produced verified sources. Gated: must carry them.
 *  - `factual_unverified`  — research ran but produced NO verified sources. A BLOCK state, never
 *                            creative (AE6) — this is the case the whole feature exists to catch.
 *  - `own_copy`            — ENG-893: the brand's own copy (an operator's storytelling / opinion
 *                            draft), grounded on a server-created `operator_copy` article. Cites the
 *                            supporting sources research found; needs none when it found none.
 *  - `own_copy_unsupported` — the same, but the draft makes a specific claim (a figure, a name, a
 *                            date, a scale word) no found source supports. Never removed from the
 *                            piece; the claim is flagged per slide, and the piece is never
 *                            plan-approved or published by an unattended routine until a human
 *                            approves it.
 *  - `pasted_video`        — ENG-1383 (Andre, 18 Oct): a highlight reel OF a video the operator pasted,
 *                            whose only source is that video (no independent source was found). It
 *                            posts with the video as its source and the caption always carries the
 *                            plain line "From @creator's own footage." Written ONLY by the styled-video
 *                            maker from its server-owned request (`pastedVideoIsTheSource`), never from
 *                            a request field; a news reel, a searched clip, a carousel or any other
 *                            piece with no verified source stays `factual_unverified` and blocked.
 *                            ENG-1599 (Andre, 23 Oct): a reel of that pasted video whose own topic
 *                            found nothing dated is one too, its words written from the clip only.
 *
 * The class is written at every `content_outputs` insert site (the automation pipeline funnel + the
 * two agent media-bridge sites) and read at every publish/gate select. A NULL class on a row created
 * after the U4 migration is treated as unverified by the gate (KTD6) — this module only derives a
 * value; the grandfather lives in the gate.
 */
import { isSocialHost } from '@/lib/net/social-hosts'
import { isVideoSourceClass } from '@/lib/content/sources'

export const CONTENT_CLASSES = [
  'creative',
  'factual',
  'factual_unverified',
  'own_copy',
  'own_copy_unsupported',
  'pasted_video',
] as const

export type ContentClass = (typeof CONTENT_CLASSES)[number]

/** A stored class, or null for anything else — a reader must never widen an unknown string. */
export function isContentClass(value: unknown): value is ContentClass {
  return typeof value === 'string' && (CONTENT_CLASSES as readonly string[]).includes(value)
}

/**
 * ENG-893 — `news.source_type` of the grounding article the server creates for an own-copy carousel.
 * `news` has no client write policy, so only server code can mint a row of this type; the class
 * below is derived from it, never from a request field or `runs.metadata`.
 */
export const OPERATOR_COPY_SOURCE_TYPE = 'operator_copy'

/**
 * `news.source_type` values where a per-run research step was EXPECTED to produce sources (the user
 * asked a question / searched a topic / pasted a URL), as opposed to the curated editorial feed. An
 * empty source set on one of these means research ran and found nothing verifiable → the block state.
 *
 * `user_url` (ENG-176 KTD19) is registered in the SAME change that introduced it. An unregistered
 * value takes the `creative` arm below — a source-less run publishing UNGATED — so the two must never
 * be separated: adding a `source_type` without adding it here is a fail-open, and it is a quiet one,
 * because the row looks perfectly normal.
 */
const RESEARCH_SOURCE_TYPES: ReadonlySet<string> = new Set([
  'user_topic',
  'user_search',
  'user_url',
  // ENG-336. `library_url` is `user_url` by another name — a research run whose sources were pinned
  // rather than searched — and is registered HERE, in the same change that introduces it, exactly as
  // the warning above requires. It differs from `user_url` only in WHERE the pinned links came from
  // (a library article the agent chose, rather than a link the operator pasted), which is a
  // provenance question, never a gating one. Both must gate identically: a pinned run that ends with
  // no surviving sources is unverified, not creative.
  'library_url',
])

/**
 * Derive the class for the AUTOMATION / cron pipeline path (`generateContentForRun`). This path is NOT
 * model-steerable, so the class comes from the run's research linkage — the backing `news` article's
 * `source_type` — plus whether any source survived, never from `sources.length` alone:
 *
 *  - sources present                       → `factual`            (unchanged from prior gate behavior)
 *  - no sources, research source_type      → `factual_unverified` (the fix: research ran, nothing survived — BLOCK)
 *  - no sources, editorial / no linkage    → `creative`           (curated feed publishes freely, as today)
 *
 * The block direction is the safe one: any run whose backing article came from a research source
 * (`user_topic` / `user_search`) but carries no sources is treated as unverified, never creative.
 */
export function derivePipelineContentClass(
  sourceType: string | null | undefined,
  hasSources: boolean,
  /**
   * ENG-176 U8 / KTD8 — whether the cited set holds at least one NON-social source.
   *
   * Omitted (the pre-ENG-176 call shape) means "not evaluated", which keeps every existing caller's
   * behaviour byte-identical: a run whose sources were never checked for social-only-ness is treated
   * exactly as it was. Only a caller that has actually looked passes `false`.
   *
   * The rule binds SOCIAL PASTES ONLY, and asymmetrically on purpose. A pasted news article is
   * exactly as good a source as a searched one, so requiring corroboration for it would make "write
   * from this Reuters piece" harder than "research this topic" — the wrong incentive, and it would
   * punish the operator for being specific. A social POST is different: it is one account's
   * assertion, and a piece whose only evidence is a post must not ship as verified fact. Following
   * the post's own outbound link (U3) usually satisfies this for free, which is why the two units
   * land together.
   */
  hasNonSocialSource?: boolean,
  /**
   * ENG-893 — for a run grounded on an `operator_copy` article: how many specific claims in the
   * operator's draft no found source supports. Omitted means "not counted", which reads as needing
   * review — never as clean.
   */
  ownCopy?: { unsupportedClaims: number },
): ContentClass {
  // ENG-893 — the brand's own copy is never `factual` (its claims are flagged for a reviewer, not
  // judged against the sources) and never `creative` (a flagged claim must reach a human).
  if (sourceType === OPERATOR_COPY_SOURCE_TYPE) {
    const counted = typeof ownCopy?.unsupportedClaims === 'number' && Number.isFinite(ownCopy.unsupportedClaims)
    // A supporting set that is only social posts supports nothing — review, as for a flagged claim.
    const socialOnlySupport = hasSources && hasNonSocialSource === false
    return counted && ownCopy!.unsupportedClaims === 0 && !socialOnlySupport ? 'own_copy' : 'own_copy_unsupported'
  }
  // A social-only cited set BLOCKS. Never `creative` — the sources exist, they are just all posts,
  // and dropping to creative would publish it ungated, which is the fail-open direction.
  if (hasSources && hasNonSocialSource === false) return 'factual_unverified'
  if (hasSources) return 'factual'
  if (sourceType != null && RESEARCH_SOURCE_TYPES.has(sourceType)) return 'factual_unverified'
  return 'creative'
}

/**
 * True when at least one cited source is NOT on a social host (ENG-176 U8 / R23).
 *
 * Reads the SAME suffix list as the verifier's search-path rejection, so one list governs both — a
 * host that one side calls social and the other does not is the gap either rule exists to close. A
 * destination reached by following a post's outbound link is an ordinary source here: if it is
 * non-social, it corroborates, which is exactly what makes the common "post pointing at a Reuters
 * article" case classify `factual` (AE3).
 */
export function hasNonSocialSource(
  sources: ReadonlyArray<{ url?: string | null; source_class?: string | null }>,
): boolean {
  return sources.some((s) => (
    // ENG-568 — a TRANSCRIPT never corroborates, whatever host it came from.
    //
    // This is not a widening of the gate; it closes a hole the video adapter would otherwise open.
    // `SOCIAL_HOST_SUFFIXES` covers tiktok.com and instagram.com but NOT youtube.com — deliberately,
    // because a YouTube link found by search is an ordinary web page. Until now that was harmless:
    // no path could turn a video into a source at all. Now that a pasted video CAN be cited, the
    // same list would have let a piece sourced only to one YouTube video publish as verified, while
    // the identical piece sourced to one TikTok stayed unverified — the rule holding or not by
    // accident of which platform the operator pasted.
    //
    // Andre's D10 (2026-09-07) is that a video-only piece is NOT corroborated. The label is the
    // honest thing to key on: it is set only by the operator-pinned video adapter, so it says "this
    // text came out of a video" rather than guessing from a hostname.
    //
    // ENG-577 — `isVideoSourceClass`, NEVER a bare `!== 'video'`. A silent reel now cites as
    // `video_captions`, and the old comparison would have called that string "not a video" and let
    // a piece sourced to one silent clip publish as corroborated. The set is the guard: a new video
    // class joins it in one place instead of having to be remembered at every comparison.
    !isVideoSourceClass(s.source_class) && isCorroboratingUrl(s.url)
  ))
}

/**
 * A source URL counts as corroboration only if it is a REAL http(s) URL that is not social.
 *
 * The parse check is the fail-closed half and it is not theoretical: `isSocialHost` answers "not
 * social" for anything it cannot parse (its own contract — a bad URL is not a social host), so
 * without this a garbage entry like `"not-a-url"` would satisfy the corroboration requirement and let
 * a social-only piece classify `factual`. Corroboration has to be something we could actually have
 * read, not merely something that failed to look like a post.
 */
function isCorroboratingUrl(url: string | null | undefined): boolean {
  if (typeof url !== 'string' || !url) return false
  try {
    const { protocol } = new URL(url)
    if (protocol !== 'http:' && protocol !== 'https:') return false
  } catch {
    return false
  }
  return !isSocialHost(url)
}

/**
 * Derive the class for the AGENT media path (`generate_video`), from U10's
 * server-side per-turn research outcome — never from a model-supplied `article_id`:
 *
 *  - outcome `'factual'`    → `factual`
 *  - outcome `'unverified'` → `factual_unverified`
 *  - no outcome this turn   → mirror `researchDerived`: an article-backed cross-message write (sources
 *                             present → researchDerived true) stays `factual` so the class never
 *                             disagrees with `research_derived` in a fail-open direction; a genuinely
 *                             source-less write is `creative`.
 *
 * `researchDerived` here is the value {@link resolveArticleSources} already computed — when an outcome
 * was recorded this turn it is always `true`, so the outcome branches decide those cases; the fallback
 * only governs the same-turn-boundary case where no research ran in THIS turn.
 */
export function deriveMediaContentClass(
  outcome: 'factual' | 'unverified' | null | undefined,
  researchDerived: boolean,
): ContentClass {
  if (outcome === 'unverified') return 'factual_unverified'
  if (outcome === 'factual') return 'factual'
  return researchDerived ? 'factual' : 'creative'
}
