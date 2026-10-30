import { NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'

/**
 * Database-backed fixed-window rate limit (ENG-1781). Unlike `./rate-limit.ts` (in memory, per
 * serverless instance), the count lives in `rate_limit_buckets` and is shared by every instance;
 * `rate_limit_hit` increments it atomically.
 *
 * FAILS OPEN: if the database call errors or answers something unexpected, the request is allowed
 * and the problem is logged. A limiter outage must never take the feature down with it.
 */

export interface DbRateLimitWindow {
  windowSeconds: number
  max: number
}

export type DbRateLimitResult =
  | { allowed: true }
  | { allowed: false; retryAfterSec: number; window: DbRateLimitWindow }

/** Count one call against `key` in every window, in order; stops at the first window that is full. */
export async function checkDbRateLimit(key: string, windows: DbRateLimitWindow[]): Promise<DbRateLimitResult> {
  try { // rpc-trycatch-ok: fail-open boundary (client creation, network throw); { error } is checked below
    const service = await createServiceClient()
    for (const window of windows) {
      const { data, error } = await service.rpc('rate_limit_hit', {
        p_key: key,
        p_window_seconds: window.windowSeconds,
        p_max: window.max,
      })
      if (error) {
        console.error('[db-rate-limit] rate_limit_hit failed; allowing the request:', error)
        return { allowed: true }
      }
      const hit = data as { allowed?: unknown; retry_after_seconds?: unknown } | null
      if (!hit || typeof hit.allowed !== 'boolean') {
        console.error('[db-rate-limit] unexpected rate_limit_hit answer; allowing the request:', data)
        return { allowed: true }
      }
      if (!hit.allowed) {
        const retry = typeof hit.retry_after_seconds === 'number' ? hit.retry_after_seconds : window.windowSeconds
        return { allowed: false, retryAfterSec: Math.max(1, Math.ceil(retry)), window }
      }
    }
    return { allowed: true }
  } catch (error) {
    console.error('[db-rate-limit] rate limit check threw; allowing the request:', error)
    return { allowed: true }
  }
}

/** The 429 the screens show: `{ error }` in plain English, plus a Retry-After header in seconds. */
export function rateLimitedResponse(retryAfterSec: number, message: string): NextResponse {
  return NextResponse.json(
    { error: message },
    { status: 429, headers: { 'Retry-After': String(retryAfterSec) } },
  )
}
