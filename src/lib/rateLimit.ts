/**
 * Minimal in-memory per-key rate limiter for Next.js route handlers.
 *
 * Not distributed — each serverless instance keeps its own bucket. That's
 * acceptable for the AI-generation endpoints where we mainly want to stop a
 * single user from looping a request in a tab; the cap is conservative enough
 * that a user hitting multiple instances still burns at most a few calls per
 * minute before any one instance pushes back.
 */

type Bucket = { count: number; resetAt: number }

const buckets = new Map<string, Bucket>()

export interface RateLimitResult {
  allowed: boolean
  remaining: number
  retryAfterSeconds: number
}

/**
 * Consume one token from a named bucket.
 *
 * @param key     unique key — typically `${route}:${userId}`
 * @param limit   max requests allowed in the window
 * @param windowMs window length in milliseconds
 */
export function consumeRateLimit(
  key: string,
  limit: number,
  windowMs: number,
): RateLimitResult {
  const now = Date.now()
  const existing = buckets.get(key)

  if (!existing || existing.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs })
    return { allowed: true, remaining: limit - 1, retryAfterSeconds: 0 }
  }

  if (existing.count >= limit) {
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds: Math.ceil((existing.resetAt - now) / 1000),
    }
  }

  existing.count += 1
  return {
    allowed: true,
    remaining: limit - existing.count,
    retryAfterSeconds: 0,
  }
}

/**
 * Clear all buckets. Test-only.
 */
export function __resetRateLimits(): void {
  buckets.clear()
}
