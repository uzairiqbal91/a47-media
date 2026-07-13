/**
 * Lightweight per-user, in-memory sliding-window rate limiter for the unmetered LLM front-door
 * routes (`/api/reels/from-url`, `/api/reels/plan`) — issue #295. Those run OpenRouter calls with
 * no credit charge, so an authenticated user could loop them to burn provider budget.
 *
 * Deliberately IN-MEMORY (module scope), matching the codebase's existing best-effort guards (the
 * `inFlight` Sets in submit-reel / process-paper-explainer).
 *
 * CAVEAT — state is PER SERVERLESS INSTANCE: it caps burst on a warm instance (Vercel keeps a
 * caller's rapid sequential requests on the same warm lambda) and is a real, proportionate
 * mitigation, but it is NOT a strict global limit — a determined caller could parallelize across
 * cold instances. A strict cross-instance limit would need Redis/DB; this is the no-new-infra
 * guard the issue accepts (it lists "rate limit … or an in-flight guard"). Combined with the
 * multi-second latency of each guarded call, the real-world abuse ceiling is low.
 */

/** Ascending call timestamps (ms) for one key. */
type Bucket = number[]

const buckets = new Map<string, Bucket>()

/** Sweep stale buckets when the map grows past this, so a long-lived instance with many one-time
 *  callers doesn't leak memory (buckets are otherwise only pruned when their own key is hit). */
const SWEEP_THRESHOLD = 5000

export interface RateLimitResult {
  allowed: boolean
  /** seconds until the oldest in-window call ages out (>=1 when blocked; 0 when allowed) */
  retryAfterSec: number
}

/**
 * Record a call against `key` and decide whether it is within `maxInWindow` calls per `windowMs`.
 * A blocked call is NOT recorded (so the window can drain), and reports when to retry.
 */
export function checkRateLimit(key: string, maxInWindow: number, windowMs: number): RateLimitResult {
  const now = Date.now()
  const cutoff = now - windowMs

  if (buckets.size > SWEEP_THRESHOLD) sweep(cutoff)

  const recent = (buckets.get(key) ?? []).filter((t) => t > cutoff)

  if (recent.length >= maxInWindow) {
    // Keep the pruned window so the caller isn't penalised for the blocked attempt.
    buckets.set(key, recent)
    const oldest = recent[0]
    return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((oldest + windowMs - now) / 1000)) }
  }

  recent.push(now)
  buckets.set(key, recent)
  return { allowed: true, retryAfterSec: 0 }
}

/** Drop buckets whose newest timestamp is already outside the window (fully stale). */
function sweep(cutoff: number): void {
  for (const [k, ts] of buckets) {
    if (ts.length === 0 || ts[ts.length - 1] <= cutoff) buckets.delete(k)
  }
}

/** Test-only: reset all in-memory buckets. */
export function __resetRateLimitForTests(): void {
  buckets.clear()
}
