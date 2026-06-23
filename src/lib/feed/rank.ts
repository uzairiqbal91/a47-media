/**
 * Feed idea ranking (Phase C / U8, R11/R12).
 *
 * Pure, deterministic compositing of an idea's four 0..1 rank factors into a
 * single score, plus a stable sorter. No DB, no clock, no randomness — the same
 * input always yields the same order, so the daily-rebuild upsert is reproducible
 * and the ordering is unit-testable.
 *
 * Composite score = clientRelevance · brandFit · timeliness · sourceCredibility.
 * Multiplicative (not additive) on purpose: a zero on ANY axis zeroes the score
 * (an off-brand or stale idea should not float up on the strength of one factor),
 * and the product stays in 0..1 so the persisted `score` column is comparable
 * across workspaces.
 *
 * Tiebreak (deterministic, applied when composite scores are within EPSILON):
 *   1. sourceCredibility desc  — trust the more-credible source first;
 *   2. recency desc            — fresher story first (publishedAt, ms epoch);
 *   3. id asc                  — final stable key so sort order never depends on
 *                                input array order (Array.prototype.sort is only
 *                                guaranteed stable per-spec, never rely on it for
 *                                a *meaningful* tiebreak).
 */

/** The four rank factors, each clamped to 0..1. */
export interface RankFactors {
  /** How relevant the story is to this client's beat/sector (0..1). */
  clientRelevance: number
  /** How well the angle fits the client's brand voice/posture (0..1). */
  brandFit: number
  /** Freshness / trend-velocity signal (0..1). */
  timeliness: number
  /** Per-source credibility prior (0..1). */
  sourceCredibility: number
}

/** A rankable idea: its factors plus the deterministic tiebreak inputs. */
export interface RankableIdea extends RankFactors {
  /** Stable identifier (cluster id) — final tiebreak key. */
  id: string
  /** Story recency as ms since epoch; null/undefined sorts last. */
  publishedAtMs?: number | null
}

/** Floating-point tolerance for "equal" composite scores in the tiebreak. */
const EPSILON = 1e-9

/** Clamp a possibly-dirty numeric factor into 0..1 (NaN → 0). */
export function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0
  if (n < 0) return 0
  if (n > 1) return 1
  return n
}

/**
 * Composite rank score in 0..1. Multiplicative across the four factors so any
 * single zeroed axis sinks the idea. Pure — inputs are clamped, never mutated.
 */
export function scoreIdea(factors: RankFactors): number {
  const r = clamp01(factors.clientRelevance)
  const b = clamp01(factors.brandFit)
  const t = clamp01(factors.timeliness)
  const c = clamp01(factors.sourceCredibility)
  return r * b * t * c
}

/**
 * Deterministic comparator: composite score desc, then the credibility →
 * recency → id tiebreak chain. Exported for callers that sort in place against
 * a richer row shape (project the row onto RankableIdea first).
 */
export function compareIdeas(a: RankableIdea, b: RankableIdea): number {
  const sa = scoreIdea(a)
  const sb = scoreIdea(b)
  if (Math.abs(sa - sb) > EPSILON) return sb - sa // higher score first

  const ca = clamp01(a.sourceCredibility)
  const cb = clamp01(b.sourceCredibility)
  if (ca !== cb) return cb - ca // more credible first

  // Missing recency sorts last; never let NaN poison the comparator.
  const ra = Number.isFinite(a.publishedAtMs as number) ? (a.publishedAtMs as number) : -Infinity
  const rb = Number.isFinite(b.publishedAtMs as number) ? (b.publishedAtMs as number) : -Infinity
  if (ra !== rb) return rb - ra // fresher first

  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0 // final stable key
}

/**
 * Rank a list of ideas highest-first. Returns a NEW sorted array (the input is
 * not mutated) so callers can keep their original ordering.
 */
export function rankIdeas<T extends RankableIdea>(ideas: T[]): T[] {
  return [...ideas].sort(compareIdeas)
}
