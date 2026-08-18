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
}>

/**
 * R7 — one weighted score per searched survivor, with the weights supplied by research posture.
 *
 * News leans hard on recency because that is the whole point of a news window; evergreen zeroes it,
 * because a durable explainer's best source is frequently the oldest authoritative one. Evergreen's
 * measured score floor (the ticket's D7) is deliberately absent: it needs `general`-mode score
 * distribution measurement first, and until then depth and authority carry evergreen quality.
 *
 * The three weights sum to 1 for every posture, which is what makes a total score comparable across
 * postures and gives ENG-338 a meaningful scale. There is a test on that sum.
 */
export const RESEARCH_RANKING_WEIGHTS: Readonly<Record<ResearchPosture, RankingWeights>> = Object.freeze({
  current_news: Object.freeze({ recency: 0.6, authority: 0.3, depth: 0.1 }),
  evergreen: Object.freeze({ recency: 0, authority: 0.5, depth: 0.5 }),
})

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

