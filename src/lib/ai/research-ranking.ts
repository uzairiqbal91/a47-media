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
 * ── What the score is made of (R7, R8, KTD5; ENG-276 R4/KTD6) ──
 * Four components, each in [0,1], combined by posture weights that sum to 1:
 *   recency   — how far inside the effective window the publish date falls
 *   authority — STRUCTURAL signals only: a machine-readable date, a press-release wire, an
 *               aggregator, a primary/official domain. No outlet tier list of any kind (KD3).
 *   depth     — how much judged text the source actually yielded, on a log curve
 *   relevance — ENG-276: whether the page is ABOUT the topic or merely mentions it. NULLABLE, and
 *               that is the whole subtlety: a source whose relevance judge did not complete is
 *               scored on the other three with their weights renormalized, never on a substituted
 *               zero, because an outage on our side must not sink evidence that already cleared the
 *               fail-closed substantiation gate (KTD5).
 * Every component is persisted alongside the window record (R10) so any citation's position can be
 * audited after the fact.
 *
 * ── What this module does NOT do (ENG-276 KD1/KTD4) ──
 * It does not BLOCK on relevance. Clearly off-topic and paid-placement sources are removed upstream,
 * in the gate that runs between verify and this call, and by the time an array reaches here every
 * entry is one we intend to keep. The only removal here is R9's undated drop, which predates this
 * ticket and is now audited by {@link undatedDropRecords}.
 */

import { isClientDeclaredOutlet } from '@/lib/ai/client-tier1-outlets'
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
  RELEVANCE_COMPONENT_SCORES,
  RESEARCH_RANKING_WEIGHTS,
  UNDATED_DROP_MAX_WINDOW_DAYS,
  relevanceWeightRenormalized,
} from '@/lib/ai/research-ranking-config'
import { RELEVANCE_JUDGE_FAILED, type DroppedSourceRecord } from '@/lib/ai/source-quality-types'
import type { SearchedSource } from '@/lib/ai/research-topic'
import type { ResearchPosture } from '@/lib/lens/writer-constraints'

const MS_PER_DAY = 24 * 60 * 60 * 1000

export type RankingComponents = Readonly<{
  recency: number
  authority: number
  depth: number
  /**
   * ENG-276 R4 — topic aboutness, or NULL when the relevance judge did not complete (KTD5).
   *
   * `null` rather than 0. A zero is a score, and a source nobody could judge has not scored zero on
   * aboutness — it has no aboutness measurement at all. The distinction is load-bearing twice: the
   * total is computed on renormalized weights when it is null, and the persisted audit record has to
   * let ENG-338 exclude unjudged sources rather than treat them as maximally off-topic.
   */
  relevance: number | null
  total: number
  /** No usable publish date at all — the fact R9's partition and drop key off. */
  undated: boolean
  /**
   * ENG-339 — did the client's CONFIRMED tier-1 list name this outlet?
   *
   * Recorded on every source, including when it is false and when the client declared nothing, so
   * the persisted audit can answer "how often does this fire, and did it change the order" without
   * a second pass. Today it is false everywhere: no workspace has confirmed a list.
   */
  clientDeclared: boolean
}>

export interface RankedSource extends SearchedSource {
  ranking: RankingComponents
}

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value))

/** ENG-339 — the default for every caller that has no client, which is all of them today. */
const EMPTY_DECLARED: ReadonlySet<string> = new Set()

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
 * ENG-276 R4 — the relevance component, or null when there is no verdict to score (KTD5).
 *
 * A pure lookup, deliberately: the verdict is a closed enum decided by the judge and this function's
 * only job is to price it. Anything that is not a scored verdict — `judge_failed` today, any future
 * addition by construction — returns null and is handled by renormalization rather than by a guessed
 * number, which is how a new enum member fails loudly instead of silently scoring 0.
 */
export function relevanceScore(source: SearchedSource): number | null {
  const verdict = source.relevance?.verdict
  if (verdict === undefined || verdict === RELEVANCE_JUDGE_FAILED) return null
  const score = (RELEVANCE_COMPONENT_SCORES as Record<string, number | undefined>)[verdict]
  return typeof score === 'number' ? score : null
}

/**
 * R8 — structural authority. Additive onto a neutral base and clamped, so an outlet that trips no
 * signal is neither rewarded nor punished for being one this codebase has never heard of.
 */
export function authorityScore(
  source: SearchedSource,
  declaredOutlets: ReadonlySet<string> = EMPTY_DECLARED,
): number {
  const { host, path } = hostOf(source)
  let score = AUTHORITY_BASE
  // ENG-339 — the client's own confirmed tier-1 outlets. Default-empty, so every existing caller
  // and ENG-338's study import score exactly as ENG-335 shipped them.
  if (isClientDeclaredOutlet(source.finalUrl || source.candidate.url, declaredOutlets)) {
    score += AUTHORITY_SIGNAL_WEIGHTS.clientDeclaredTier1
  }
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
  declaredOutlets: ReadonlySet<string> = EMPTY_DECLARED,
): RankingComponents {
  const weights = RESEARCH_RANKING_WEIGHTS[posture]
  const recency = recencyScore(source, effectiveDays, now)
  const clientDeclared = isClientDeclaredOutlet(
    source.finalUrl || source.candidate.url,
    declaredOutlets,
  )
  const authority = authorityScore(source, declaredOutlets)
  const depth = depthScore(source)
  const relevance = relevanceScore(source)

  // ENG-276 KTD6 — an unjudged source is scored on the three components that DO exist, with their
  // weights renormalized to sum to 1. Multiplying a null relevance by its weight (or substituting 0)
  // would dock the source up to a fifth of its total for an outage on our side, quietly sinking every
  // source in a run where the judge was down — which is the silent corpus-thinning KTD5 forbids.
  const w = relevance === null ? relevanceWeightRenormalized(weights) : weights
  const total = recency * w.recency
    + authority * w.authority
    + depth * w.depth
    + (relevance === null ? 0 : relevance * weights.relevance)

  return {
    recency,
    authority,
    depth,
    relevance,
    total,
    undated: publishedAt(source) === null,
    clientDeclared,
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
  options: {
    posture: ResearchPosture
    effectiveDays: WindowDays
    now: Date
    /** ENG-339 — omit for the ENG-335 behaviour this was measured under. */
    declaredOutlets?: ReadonlySet<string>
  },
): RankedSource[] {
  const { posture, effectiveDays, now, declaredOutlets = EMPTY_DECLARED } = options
  const scored: RankedSource[] = []
  for (const source of sources) {
    const ranking = scoreSearchedSource(source, posture, effectiveDays, now, declaredOutlets)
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
  /** ENG-276 — null when the relevance judge did not complete; ENG-338 must exclude, not floor. */
  relevance: number | null
  total: number
  undated: boolean
  /** ENG-339 — the client's confirmed tier-1 list named this outlet. False everywhere today. */
  client_declared: boolean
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
    relevance: source.ranking.relevance === null ? null : round4(source.ranking.relevance),
    total: round4(source.ranking.total),
    undated: source.ranking.undated,
    client_declared: source.ranking.clientDeclared,
  }))
}

/**
 * ENG-276 KTD8 — the audit records for the survivors {@link rankSearchedSurvivors} silently removes.
 *
 * R9's undated drop has always existed and has never left a trace: a source vanished between verify
 * and the cut with nothing in the persisted record to say it was ever returned, so "why is this
 * article citing only two sources?" had no answer. That blind spot is closed HERE rather than by
 * changing the ranker's return shape, because ENG-338 imports `rankSearchedSurvivors` as the exact
 * production scorer and a widened signature would fork the study's copy from production's.
 *
 * Both functions ask the SAME `isDroppedUndated` predicate — one definition, two readers — so the
 * records cannot drift from the removals they describe. A separate re-implementation of the
 * condition is the shape that goes stale silently, and this repo has shipped that twice.
 */
export function undatedDropRecords(
  sources: readonly SearchedSource[],
  options: { posture: ResearchPosture; effectiveDays: WindowDays; now: Date },
): DroppedSourceRecord[] {
  const { posture, effectiveDays, now } = options
  const records: DroppedSourceRecord[] = []
  for (const source of sources) {
    const ranking = scoreSearchedSource(source, posture, effectiveDays, now)
    if (!isDroppedUndated(source, ranking, posture, effectiveDays)) continue
    records.push({
      url: source.finalUrl || source.candidate.url,
      provider: source.provider,
      reason: 'undated',
    })
  }
  return records
}
