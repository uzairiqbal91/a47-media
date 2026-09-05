/**
 * ENG-335 U1 — the ranking's tunable numbers, as a named configuration rather than call-site literals.
 *
 * WHY A SEPARATE FILE FROM THE SCORER (KTD5, and `claim-check-config.ts`'s reason before it)
 * ------------------------------------------------------------------------------------------
 * ENG-338 is a pre-registered study of whether this weighting beats the provider's own relevance
 * order. A study whose configuration is produced by hand-editing the scorer is unrepeatable: nothing
 * ties a measured rate back to the numbers that produced it, and a variant that silently failed to
 * apply is indistinguishable from one that applied and did not help. Every weighting is therefore
 * reproducible from its recorded posture name alone, and the study imports THIS table rather than
 * copying it (`a-harness-that-mirrors-production-inherits-the-bug-it-measures`).
 *
 * WHAT IS DELIBERATELY NOT HERE
 * -----------------------------
 * No outlet tier list, of any kind (R8/KD3). Authority in v1 is structural only — does the page carry
 * a machine-readable publish date, is the host a press-release wire, is it an aggregator, is it a
 * primary or official source. Client-declared outlets are ENG-339 and slot in as a third input; a
 * tier list would be a standing editorial judgement about named publishers that nobody has approved.
 */

import type { ResearchPosture } from '@/lib/lens/writer-constraints'

export type RankingWeights = Readonly<{
  recency: number
  authority: number
  depth: number
  /** ENG-276 R4/KTD6 — how much of the score topic ABOUTNESS is worth. */
  relevance: number
}>

/**
 * R7 — one weighted score per searched survivor, with the weights supplied by research posture.
 *
 * News leans hard on recency because that is the whole point of a news window; evergreen zeroes it,
 * because a durable explainer's best source is frequently the oldest authoritative one. Evergreen's
 * measured score floor (the ticket's D7) is deliberately absent: it needs `general`-mode score
 * distribution measurement first, and until then depth and authority carry evergreen quality.
 *
 * The weights sum to 1 for every posture, which is what makes a total score comparable across
 * postures and gives ENG-338 a meaningful scale. There is a test on that sum.
 *
 * ── ENG-276 R4/KTD6: relevance joins as a fourth component, taking a FLAT 20% from the other three ──
 * The three shipped weights are scaled by 0.8 and relevance takes the freed 0.2. That is deliberate
 * arithmetic, not a fresh re-weighting: it leaves the RELATIVE ordering of recency, authority and
 * depth exactly as ENG-335 shipped it, so a change in a source's position is attributable to the new
 * component rather than to a silent re-tuning of the old ones — the precondition for ENG-338 being
 * able to say anything about either.
 *
 * It also makes {@link relevanceWeightRenormalized} exact rather than approximate: divide the three
 * survivors of a `judge_failed` source by 0.8 and you land back on 0.6/0.3/0.1 and 0/0.5/0.5 — the
 * shipped weights, to the digit. A source the judge could not read is scored precisely as it would
 * have been before this ticket existed, which is what KTD5's "contributes no relevance term" means.
 *
 * 0.2 is enough to matter and not enough to dominate: the gap between `on_topic` (1.0) and
 * `tangential` (0.4) is worth 0.12 of total score, which outweighs the aggregator penalty (0.048 in
 * news posture) and stays below a full day of recency decay inside a 48-hour window. Borderline
 * material sinks; it does not vanish, and nothing outranks a genuinely better source on aboutness
 * alone. Starting values, per KTD6 — configuration to be measured, not a call-site constant.
 */
export const RESEARCH_RANKING_WEIGHTS: Readonly<Record<ResearchPosture, RankingWeights>> = Object.freeze({
  current_news: Object.freeze({ recency: 0.48, authority: 0.24, depth: 0.08, relevance: 0.2 }),
  evergreen: Object.freeze({ recency: 0, authority: 0.4, depth: 0.4, relevance: 0.2 }),
})

/**
 * R4/KTD6 — what each relevance verdict is worth as a [0,1] component score.
 *
 * `judge_failed` is deliberately ABSENT rather than mapped to a number. There is no number that is
 * honest here: 0 punishes a source for an outage on our side, and 1 credits it with an aboutness
 * nobody established. The renormalization below is the only correct answer, and leaving the key out
 * of this table is what makes forgetting that a type error rather than a silent mis-score.
 */
export const RELEVANCE_COMPONENT_SCORES = Object.freeze({
  on_topic: 1,
  tangential: 0.4,
})

/**
 * The three surviving weights when a source has NO relevance verdict (KTD5).
 *
 * Renormalized, not zeroed. Zeroing the relevance term would drop a `judge_failed` source's total by
 * up to 0.2 against every judged peer — a rank penalty for OUR outage, applied to a source that
 * already cleared the fail-closed substantiation gate. Renormalizing scores it on the evidence that
 * does exist, which is the same thing "contributes no relevance term" says in prose.
 */
export function relevanceWeightRenormalized(
  weights: RankingWeights,
): Readonly<{ recency: number; authority: number; depth: number }> {
  const remaining = weights.recency + weights.authority + weights.depth
  // A posture whose non-relevance weights all round to zero cannot be renormalized; fall back to the
  // raw weights so the score is 0 rather than NaN. Not reachable with the shipped table, and a NaN
  // total would silently sort to the end of the array rather than fail.
  if (remaining <= 0) return { recency: weights.recency, authority: weights.authority, depth: weights.depth }
  return {
    recency: weights.recency / remaining,
    authority: weights.authority / remaining,
    depth: weights.depth / remaining,
  }
}

/**
 * R9 — at or below this window, an UNDATED searched source from the primary provider is dropped
 * rather than merely ranked last.
 *
 * 2 days, i.e. the "latest" window. At 48 hours or tighter an undated source cannot be shown to
 * satisfy the operator's request at all, and citing it is the exact silent staleness this ticket
 * exists to close. Above it the source is kept but partitioned below every dated one — a 30-day
 * request is loose enough that an undated page is worth carrying if nothing better exists.
 *
 * Never applies to operator-pasted sources, to evergreen research, or to fallback-provider results
 * (KTD3): a pasted URL is the operator's own choice, and the Grok fallback returns almost nothing
 * dated, so dropping its undated results would delete the fallback entirely.
 */
export const UNDATED_DROP_MAX_WINDOW_DAYS = 2

/**
 * R8's structural authority signals and what each is worth.
 *
 * Additive onto a neutral base, clamped to [0, 1] by the scorer. FAIL-NEUTRAL by construction: a host
 * that trips no signal keeps {@link AUTHORITY_BASE}, so an unrecognised outlet is never punished for
 * being unrecognised — which is what keeps this free of an implicit tier list.
 */
export const AUTHORITY_BASE = 0.5

export const AUTHORITY_SIGNAL_WEIGHTS = Object.freeze({
  /** A machine-readable publish date is the single strongest structural signal of a real news page. */
  hasMachineReadableDate: 0.2,
  /** A primary or official source — a government, regulator, court, university or IGO domain. */
  primarySource: 0.3,
  /** A press-release wire: real text, but the subject's own words carried verbatim. */
  pressReleaseWire: -0.25,
  /** An aggregator or roundup page — someone else's reporting, one hop removed. */
  aggregator: -0.2,
  /**
   * ENG-339 — the client's own CONFIRMED tier-1 outlet for their region.
   *
   * Sized between the aggregator penalty and the primary-source bonus, deliberately. In news
   * posture (authority weight 0.24) it moves total score by 0.06: more than the aggregator penalty
   * costs (0.048), less than the gap between an on-topic and a tangential source (0.12). So a
   * declared outlet outranks an undeclared one of equal quality, and never outranks a source that
   * is actually more about the topic. In evergreen (authority 0.40) it is worth 0.10, which is
   * right — evergreen zeroes recency and leans on authority to carry the ordering.
   *
   * This is NOT a masthead tier list (R8/KD3). The only outlets that can ever score it are the ones
   * a named client wrote down and a person confirmed. A workspace that has confirmed nothing scores
   * exactly as ENG-335 shipped it, which is every workspace in production as of 2026-08-31.
   */
  clientDeclaredTier1: 0.25,
})

/**
 * Press-release wires (R8). Structural, not editorial: these hosts distribute copy written by the
 * subject of the story, so the page is evidence of a claim being MADE, not of it being checked.
 */
export const PRESS_RELEASE_HOSTS: readonly string[] = Object.freeze([
  'prnewswire.com',
  'businesswire.com',
  'globenewswire.com',
  'newswire.com',
  'einpresswire.com',
  'accesswire.com',
  'prweb.com',
  'openpr.com',
  'presswire.com',
  'marketwired.com',
])

/** Aggregators and syndicators — the page is a pointer to reporting that lives elsewhere. */
export const AGGREGATOR_HOSTS: readonly string[] = Object.freeze([
  'news.google.com',
  'news.yahoo.com',
  'msn.com',
  'flipboard.com',
  'smartnews.com',
  'newsbreak.com',
  'apple.news',
  'inshorts.com',
  'allsides.com',
  'memeorandum.com',
])

/**
 * ENG-276 KTD7 — path fragments that mark a page as a company press release on ANY host.
 *
 * The wire-host list above catches the distributors; these catch the same content republished under
 * a publisher's own domain or served from a company newsroom, which is where the label is most
 * needed: a release on `prnewswire.com` at least looks like one, while the same text at
 * `example.com/press-release/q3-results` reads as reporting.
 */
export const PRESS_RELEASE_PATH_HINTS: readonly string[] = Object.freeze([
  '/press-release',
  '/press-releases',
  '/pressrelease',
  '/news-release',
  '/newsrelease',
  '/media-release',
  '/press/release',
])

/** Path fragments that mark a page as a roundup rather than a report, whatever the host. */
export const AGGREGATOR_PATH_HINTS: readonly string[] = Object.freeze([
  '/roundup',
  '/live-blog',
  '/liveblog',
  '/news-digest',
  '/whats-trending',
  '/topic/',
  '/tag/',
  '/tags/',
])

/**
 * Primary / official domain suffixes (R8), INCLUDING national ones.
 *
 * `.gov.my`, `.gov.ae`, `.gov.pk` and their siblings are the whole reason this list is suffix-based
 * rather than a US-centric `.gov` check: the home markets' official sources sit under a national
 * second level, and a rule that only knew `.gov` would score a Malaysian ministry as an unknown blog.
 */
export const PRIMARY_SOURCE_SUFFIXES: readonly string[] = Object.freeze([
  '.gov',
  '.mil',
  '.int',
  '.edu',
  '.ac.uk',
  '.edu.my',
  '.edu.au',
  '.who.int',
  '.europa.eu',
  '.un.org',
  '.imf.org',
  '.worldbank.org',
  '.oecd.org',
])

/**
 * Second-level patterns for national government and academic domains — matched as `.<label>.<cc>`.
 *
 * Kept separate from {@link PRIMARY_SOURCE_SUFFIXES} because the country code varies: one entry here
 * covers `.gov.my`, `.gov.ae`, `.gov.pk`, `.gov.sg`, `.gov.uk` and every other national government
 * without enumerating the world's ccTLDs.
 */
export const PRIMARY_SOURCE_SECOND_LEVELS: readonly string[] = Object.freeze([
  'gov',
  'go',
  'gob',
  'gouv',
  'mil',
  'ac',
  'edu',
  'parliament',
  'court',
])

