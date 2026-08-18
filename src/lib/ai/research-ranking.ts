/**
 * ENG-335 U4 — one posture-weighted ordering of the SEARCHED survivors, applied strictly before the
 * single citation cut.
 *
 * ── Where this runs, and why the position is load-bearing ──
 * `selectCitedSurvivors(searched, pinned)` is the ONE cut: the array it returns is what the writer
 * drafts from AND what `news.sources` persists, and since #601 the writer's `[n]` and the reader's
 * `n.` both number by that array's index. So ranking happens on the searched array BEFORE the cut and
 * nothing may reorder, re-filter or re-cap after it — a post-cut reorder would reopen the exact
 * writer/reader divergence ENG-287 closed. Pinned sources never enter here at all: an operator's
 * pasted URL keeps its paste order and its priority by construction (R11), not by a rule this module
 * has to remember to honour.
 *
 * ── Why it is a standalone pure module ──
 * ENG-338's ranking-validation study has to import the EXACT production scoring rather than a copy of
 * it (`a-harness-that-mirrors-production-inherits-the-bug-it-measures`), and its unit tests have to
 * run without the research pipeline's fetch/judge mocks. Everything here is a pure function of a
 * `VerifiedSource` and a clock.
 *
 * ── What the score is made of (R7, R8, KTD5) ──
 * Three components, each in [0,1], combined by posture weights that sum to 1:
 *   recency   — how far inside the effective window the publish date falls
 *   authority — STRUCTURAL signals only: a machine-readable date, a press-release wire, an
 *               aggregator, a primary/official domain. No outlet tier list of any kind (KD3).
 *   depth     — how much judged text the source actually yielded, on a log curve
 * Every component is persisted alongside the window record (R10) so any citation's position can be
 * audited after the fact.
 */

import { EXCERPT_MAX_CHARS, MIN_EXCERPT_CHARS } from '@/lib/content/source-budget'
import { EXCERPT_VERSION } from '@/lib/ai/verify-sources'
import { YEAR_WINDOW_DAYS, type WindowDays } from '@/lib/ai/recency-window'
import {
  AGGREGATOR_HOSTS,
  AGGREGATOR_PATH_HINTS,
  AUTHORITY_BASE,
  AUTHORITY_SIGNAL_WEIGHTS,
  PRESS_RELEASE_HOSTS,
  PRIMARY_SOURCE_SECOND_LEVELS,
  PRIMARY_SOURCE_SUFFIXES,
  RESEARCH_RANKING_WEIGHTS,
  UNDATED_DROP_MAX_WINDOW_DAYS,
} from '@/lib/ai/research-ranking-config'
import type { SearchedSource } from '@/lib/ai/research-topic'
import type { ResearchPosture } from '@/lib/lens/writer-constraints'

const MS_PER_DAY = 24 * 60 * 60 * 1000

export type RankingComponents = Readonly<{
  recency: number
  authority: number
  depth: number
  total: number
  /** No usable publish date at all — the fact R9's partition and drop key off. */
  undated: boolean
}>

export interface RankedSource extends SearchedSource {
  ranking: RankingComponents
}

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value))

/** The publish instant, or null when the provider gave none or gave something unparseable. */
function publishedAt(source: SearchedSource): number | null {
  const raw = source.candidate.published_date
  if (!raw) return null
  const parsed = Date.parse(raw)
  return Number.isNaN(parsed) ? null : parsed
}

/**
 * How far inside the window this source sits, 1 at "just published" down to 0 at the window's edge.
 *
 * An UNBOUNDED window still needs a scale or every source scores identically, so it is normalised
 * against a year — the ladder's last bounded rung, i.e. the widest span this product ever treats as
 * "news at all". A source older than the span floors at 0 rather than going negative: it is out of
 * the window, and how far out is not a thing to rank on.
 */
export function recencyScore(source: SearchedSource, effectiveDays: WindowDays, now: Date): number {
  const published = publishedAt(source)
  if (published === null) return 0
  const ageDays = Math.max(0, (now.getTime() - published) / MS_PER_DAY)
  const span = effectiveDays ?? YEAR_WINDOW_DAYS
  return clamp01(1 - ageDays / span)
}

function hostOf(source: SearchedSource): { host: string; path: string } {
  try {
    const url = new URL(source.finalUrl || source.candidate.url)
    return { host: url.hostname.toLowerCase(), path: url.pathname.toLowerCase() }
  } catch {
    return { host: '', path: '' }
  }
}

const matchesHost = (host: string, list: readonly string[]): boolean =>
  list.some((entry) => host === entry || host.endsWith(`.${entry}`))

/**
 * A national government / academic domain — `.gov.my`, `.gov.ae`, `.go.id`, `.ac.uk`, `.gob.es`.
 *
 * Matched on the SECOND level rather than by enumerating ccTLDs, because the home markets' official
 * sources all sit under one, and a rule that only knew `.gov` would score a Malaysian ministry as an
 * unknown blog while crediting any US city council.
 */
function isNationalOfficialHost(host: string): boolean {
  const labels = host.split('.')
  if (labels.length < 3) return false
  const secondLevel = labels[labels.length - 2]
  const tld = labels[labels.length - 1]
  return PRIMARY_SOURCE_SECOND_LEVELS.includes(secondLevel) && tld.length === 2
}

/**
 * R8 — structural authority. Additive onto a neutral base and clamped, so an outlet that trips no
 * signal is neither rewarded nor punished for being one this codebase has never heard of.
 */
export function authorityScore(source: SearchedSource): number {
  const { host, path } = hostOf(source)
  let score = AUTHORITY_BASE
  if (publishedAt(source) !== null) score += AUTHORITY_SIGNAL_WEIGHTS.hasMachineReadableDate
  if (matchesHost(host, PRESS_RELEASE_HOSTS)) score += AUTHORITY_SIGNAL_WEIGHTS.pressReleaseWire
  if (
    matchesHost(host, AGGREGATOR_HOSTS)
    || AGGREGATOR_PATH_HINTS.some((hint) => path.includes(hint))
  ) {
    score += AUTHORITY_SIGNAL_WEIGHTS.aggregator
  }
  if (
    PRIMARY_SOURCE_SUFFIXES.some((suffix) => host === suffix.slice(1) || host.endsWith(suffix))
    || isNationalOfficialHost(host)
  ) {
    score += AUTHORITY_SIGNAL_WEIGHTS.primarySource
  }
  return clamp01(score)
}

/**
 * How much JUDGED text the source actually yielded, as a log curve anchored on the two budget
 * constants rather than on numbers of its own.
 *
 * `MIN_EXCERPT_CHARS` is the curve's unit and `EXCERPT_MAX_CHARS / MIN_EXCERPT_CHARS` its span, which
 * puts the steep part of the curve BELOW the thin line: the gap between a 400-character stub and a
 * full 2,000-character read is worth far more than the gap between 3,000 and 4,000, where both are
 * simply "the whole article". Moving either constant moves this curve with it, which is the point.
 *
 * A pre-ENG-135 excerpt (`excerptVersion` below the current contract) scores 0 — a head-500 slice of
 * page chrome is not depth of evidence, it is navigation text, and crediting it would let the oldest
 * rows in the corpus outrank real reads.
 */
export function depthScore(source: SearchedSource): number {
  if (source.excerptVersion < EXCERPT_VERSION) return 0
  const length = source.excerpt?.length ?? 0
  if (length <= 0) return 0
  const span = Math.log(1 + EXCERPT_MAX_CHARS / MIN_EXCERPT_CHARS)
  return clamp01(Math.log(1 + length / MIN_EXCERPT_CHARS) / span)
}

export function scoreSearchedSource(
  source: SearchedSource,
  posture: ResearchPosture,
  effectiveDays: WindowDays,
  now: Date,
): RankingComponents {
  const weights = RESEARCH_RANKING_WEIGHTS[posture]
  const recency = recencyScore(source, effectiveDays, now)
  const authority = authorityScore(source)
  const depth = depthScore(source)
  return {
    recency,
    authority,
    depth,
    total: recency * weights.recency + authority * weights.authority + depth * weights.depth,
    undated: publishedAt(source) === null,
  }
}

/**
 * R9 — is this survivor DROPPED rather than merely ranked last?
 *
 * Only when all four hold: the window is a news window, it is 48 hours or tighter, the source came
 * from the PRIMARY provider, and it carries no date. At that tightness an undated page cannot be
 * shown to satisfy what the operator asked for, and citing it anyway is the silent staleness this
 * ticket exists to close. Every other case keeps the source — an operator's pasted URL never reaches
 * this function at all, evergreen research has no window to be outside of, and the fallback provider
 * returns almost nothing dated, so dropping its undated results would delete the fallback.
 */
function isDroppedUndated(
  source: SearchedSource,
  components: RankingComponents,
  posture: ResearchPosture,
  effectiveDays: WindowDays,
): boolean {
  return components.undated
    && posture === 'current_news'
    && source.provider === 'tavily'
    && effectiveDays !== null
    && effectiveDays <= UNDATED_DROP_MAX_WINDOW_DAYS
}

/**
 * R7/R9 — the one ordering, applied to searched survivors only.
 *
 * Sort key, in order: the undated partition, then the weighted total descending, then the provider's
 * own index. That last tiebreak is what makes reruns reproducible — equal scores keep provider order
 * rather than depending on the sort's internal behaviour, so a re-run of the same inputs cites the
 * same sources in the same positions and ENG-338 can compare like with like.
 */
export function rankSearchedSurvivors(
  sources: readonly SearchedSource[],
  options: { posture: ResearchPosture; effectiveDays: WindowDays; now: Date },
): RankedSource[] {
  const { posture, effectiveDays, now } = options
  const scored: RankedSource[] = []
  for (const source of sources) {
    const ranking = scoreSearchedSource(source, posture, effectiveDays, now)
    if (isDroppedUndated(source, ranking, posture, effectiveDays)) continue
    scored.push({ ...source, ranking })
  }

  // The partition binds only the primary provider under a news window (R9); everywhere else the
  // score alone decides, so `partition` is 0 for every entry and the sort collapses to score order.
  const partition = (source: RankedSource): number =>
    source.ranking.undated && posture === 'current_news' && source.provider === 'tavily' && effectiveDays !== null
      ? 1
      : 0

  return scored.sort((a, b) => (
    partition(a) - partition(b)
    || b.ranking.total - a.ranking.total
    || a.providerIndex - b.providerIndex
  ))
}

/** One persisted audit row per ranked source (R10 / KTD6's `sources` array). */
export type ResearchRecencySourceRecord = Readonly<{
  url: string
  provider: 'tavily' | 'grok'
  provider_index: number
  recency: number
  authority: number
  depth: number
  total: number
  undated: boolean
}>

/** Round to four places: enough to compare two rankings, short enough to keep the jsonb small. */
const round4 = (value: number): number => Math.round(value * 10_000) / 10_000

export function researchRecencySourceRecords(
  ranked: readonly RankedSource[],
): ResearchRecencySourceRecord[] {
  return ranked.map((source) => ({
    url: source.finalUrl || source.candidate.url,
    provider: source.provider,
    provider_index: source.providerIndex,
    recency: round4(source.ranking.recency),
    authority: round4(source.ranking.authority),
    depth: round4(source.ranking.depth),
    total: round4(source.ranking.total),
    undated: source.ranking.undated,
  }))
}
