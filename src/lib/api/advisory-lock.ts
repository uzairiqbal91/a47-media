import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * Advisory-lock helper for in-flight LLM generate routes (B4 / rel-003 +
 * post-review rewrite for rel-v-001 / adv-01).
 *
 * Why this exists: every `generate-*` route under
 * `src/app/api/clients/[workspaceId]/.../generate*` runs a long (60-280s)
 * LLM orchestrator then inserts a new row. A double-click (or a network
 * retry on a 502) can fire two concurrent runs that both:
 *   1. Pay 280s of LLM time
 *   2. Race to insert into `*_versions`
 *   3. One wins, one loses to a UNIQUE-partial-index 23505
 * The losing run burned its tokens for nothing AND the AM sees a flash of
 * "duplicate version" state before the saver retries.
 *
 * Fix: wrap the long-running operation in a row-level lease backed by the
 * `api_lease_locks` table (migration 20260513_replace_advisory_lock_with_lease.sql).
 * If a second call arrives while the lease is held, `try_acquire_api_lease`
 * returns false and the route layer maps to 409
 * `{error: 'generate_in_progress'}` BEFORE spending any LLM time.
 *
 * ─── Why row-lease instead of pg_advisory_lock ───
 *
 * The first version of this helper used pg_try_advisory_lock + the
 * try_advisory_lock / advisory_unlock RPCs. Those primitives are
 * SESSION-scoped: pg_advisory_unlock only releases on the same backend
 * that acquired the lock. Supabase JS calls reach Postgres through
 * PostgREST (and in production, PgBouncer) which has NO session affinity
 * between separate rpc() calls. Result: the acquire RPC landed on backend
 * A (lock held there), the unlock RPC landed on backend B (silently
 * returned false), and the lock leaked on backend A until the backend
 * recycled. Over weeks of staff use, leaked locks DoS'd every generate
 * route. See post-PR-222 ce-code-review (rel-v-001 / adv-01).
 *
 * The row-lease implementation INSERTs a row into a shared table to
 * acquire and DELETEs it to release. PostgREST routing is irrelevant —
 * every call hits the same shared table regardless of which backend
 * handles it. Stale leases (worker crashes, Vercel function kills) recover
 * via the TTL takeover path inside `try_acquire_api_lease`.
 *
 * ─── Critical guardrails ───
 *
 * 1. The lease has a TTL (default 360s, longer than the 280s max LLM call)
 *    so a worker crash that skips `release_api_lease` doesn't permanently
 *    block the scope. The next acquire after the TTL takes the lease over.
 *
 * 2. Release is best-effort — if the release RPC fails (network blip), the
 *    lease auto-expires within the TTL window. `withAdvisoryLock`
 *    therefore puts the release in its own `try/finally`, separate from
 *    the work fn's error handling.
 *
 * 3. The lease key is a stringified hash (see `hashLockKey`). Collision
 *    rate with 64-bit hash output and v1 workspace counts (~10k) is
 *    negligible; v2 may namespace by op-prefix if needed.
 */

/**
 * Hash a string to a positive 53-bit integer suitable for use as a lease
 * scope key. Uses the cyrb53 algorithm — a lightweight non-cryptographic
 * hash with 53-bit output that stays inside JavaScript's safe-integer
 * range. The lease scope itself is the stringified output; we keep this
 * function as `number`-returning for source compatibility with call sites
 * that pass `lockKey` into `withAdvisoryLock`.
 *
 * Why cyrb53 instead of FNV-1a: cyrb53 uses only `Math.imul` + number
 * arithmetic, no BigInt literals (the codebase targets ES2017 — see
 * tsconfig.json). The output distribution is comparable for this
 * use-case (workspace-id hash, ~10k distinct inputs).
 *
 * Pure function — no side effects, deterministic across processes, safe
 * to call from any context (route layer, tests).
 *
 * @see https://stackoverflow.com/a/52171480 — original cyrb53 publication
 */
export function hashLockKey(input: string, seed: number = 0): number {
  let h1 = 0xdeadbeef ^ seed
  let h2 = 0x41c6ce57 ^ seed
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i)
    h1 = Math.imul(h1 ^ ch, 2654435761)
    h2 = Math.imul(h2 ^ ch, 1597334677)
  }
  h1 =
    Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^
    Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 =
    Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^
    Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  // 53-bit output: low 32 bits of h2 + low 21 bits of h1 shifted into
  // the upper half. >>> 0 forces unsigned interpretation; the ladder
  // produces a non-negative int53 — perfect entropy for our scope key
  // stringification.
  return 4294967296 * (2097151 & h2) + (h1 >>> 0)
}

/**
 * Default lease TTL in seconds. Longer than the 280s max LLM call so a
 * worker crash that skips release doesn't permanently block the scope.
 * Stale-lease takeover inside `try_acquire_api_lease` recovers
 * automatically after this window.
 */
const LEASE_TTL_SECONDS = 360

/**
 * Acquire a row-level lease for the duration of `work`. If the lease is
 * already held by another in-flight call (within the TTL window), returns
 * `{ acquired: false }`; the route layer should map that to a 409.
 *
 * Release is best-effort — if the release RPC fails, the lease auto-expires
 * within the TTL window (no permanent leak).
 *
 * The `key` parameter is retained as `number` for source compatibility with
 * existing call sites that pass `hashLockKey(...)` output. Internally we
 * stringify it for the `api_lease_locks.scope` PRIMARY KEY.
 *
 * @param client Supabase service client (RLS bypassed — must already be
 *   verified at the route boundary).
 * @param key Hash output from `hashLockKey(...)`.
 * @param work Async function to run while holding the lease. Errors are
 *   re-thrown after the release runs.
 */
export async function withAdvisoryLock<T>(
  client: SupabaseClient,
  key: number,
  work: () => Promise<T>,
): Promise<{ acquired: true; result: T } | { acquired: false; reason: 'held' | 'rpc_error' }> {
  const scope = String(key)

  const { data: acquired, error: tryErr } = await client.rpc(
    'try_acquire_api_lease',
    { p_scope: scope, p_ttl_seconds: LEASE_TTL_SECONDS },
  )
  if (tryErr) {
    // Treat infra failure on the acquire RPC as "lease not acquired" —
    // better to 409 the AM than to silently run unprotected. Log so the
    // on-call can see flakiness if it spikes.
    console.error(
      '[advisory-lock] try_acquire_api_lease RPC failed; treating as not-acquired',
      tryErr,
    )
    return { acquired: false, reason: 'rpc_error' }
  }
  if (acquired !== true) {
    return { acquired: false, reason: 'held' }
  }

  try {
    const result = await work()
    return { acquired: true, result }
  } finally {
    // Release no matter what — even if `work` threw. Errors here are
    // logged but don't surface to the route, because we've already
    // committed to whatever response the work fn produced (success or
    // throw). A failed release means the lease is held until the TTL
    // window expires — a bounded, self-recovering condition (unlike the
    // old session-scoped advisory_unlock leak).
    const { error: releaseErr } = await client.rpc('release_api_lease', {
      p_scope: scope,
    })
    if (releaseErr) {
      console.error(
        '[advisory-lock] release_api_lease RPC failed — lease will auto-expire',
        { scope, ttlSeconds: LEASE_TTL_SECONDS, error: releaseErr },
      )
    }
  }
}
