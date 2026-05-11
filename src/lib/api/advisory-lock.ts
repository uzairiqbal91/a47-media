import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * Advisory-lock helper for in-flight LLM generate routes (B4 / rel-003).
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
 * Fix: wrap the long-running operation in a Postgres advisory lock keyed
 * on the hashed (workspaceId, op) tuple. If a second call arrives while
 * the lock is held, it returns 409 `{error: 'generate_in_progress'}`
 * BEFORE spending any LLM time.
 *
 * ─── Critical guardrails ───
 *
 * 1. The lock is session-scoped. If the route layer's `finally` block
 *    fails to unlock — e.g. unhandled throw before the unlock RPC — the
 *    lock is held until the PostgREST session closes (usually fast on
 *    Vercel, but not guaranteed). `withAdvisoryLock` therefore puts the
 *    unlock in its own `try/finally`, separate from the work fn's
 *    error handling.
 *
 * 2. Hash collisions: two workspaces could hash to the same bigint and
 *    briefly serialise their generate calls. With 64-bit output and v1
 *    workspace counts (~10k), collision rate ≪ 0.001%. Acceptable for v1;
 *    v2 may namespace by op-prefix if needed.
 *
 * 3. The hash must produce a POSITIVE bigint that fits Postgres bigint
 *    range. We bit-mask the high bit off the 64-bit FNV-1a output to
 *    guarantee positivity, then return it as a `number` cast — JS numbers
 *    safely represent integers up to 2^53, comfortably wider than the
 *    signed-int53 we end up using.
 */

/**
 * Hash a string to a positive 53-bit integer suitable for use as a
 * Postgres bigint advisory-lock key. Uses the cyrb53 algorithm — a
 * lightweight non-cryptographic hash with 53-bit output that stays
 * inside JavaScript's safe-integer range AND signed Postgres bigint.
 * Collisions are possible but acceptable (see guardrail 2 above).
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
  // produces a non-negative int53 that fits a Postgres signed bigint.
  return 4294967296 * (2097151 & h2) + (h1 >>> 0)
}

/**
 * Acquire a Postgres advisory lock for the duration of `work`. If the
 * lock is already held by another in-flight call, returns
 * `{ acquired: false }`; the route layer should map that to a 409.
 *
 * The unlock is best-effort — if it fails (network blip mid-finally,
 * RPC error), the lock is held until the PostgREST session closes. That
 * is acceptable for v1: pooled sessions on Vercel close fast, and even
 * a stuck lock only blocks the next generate for the same (workspace,
 * op) tuple — other operations are unaffected.
 *
 * @param client Supabase service client (RLS bypassed — must already be
 *   verified at the route boundary).
 * @param key Hash output from `hashLockKey(...)`.
 * @param work Async function to run while holding the lock. Errors are
 *   re-thrown after the unlock runs.
 */
export async function withAdvisoryLock<T>(
  client: SupabaseClient,
  key: number,
  work: () => Promise<T>,
): Promise<{ acquired: true; result: T } | { acquired: false }> {
  const { data: acquired, error: tryErr } = await client.rpc('try_advisory_lock', {
    key,
  })
  if (tryErr) {
    // Treat infra failure on the lock RPC as "lock not acquired" — better
    // to 409 the AM than to silently run unprotected. Log so the on-call
    // can see flakiness if it spikes.
    console.error(
      '[advisory-lock] try_advisory_lock RPC failed; treating as not-acquired',
      tryErr,
    )
    return { acquired: false }
  }
  if (acquired !== true) {
    return { acquired: false }
  }

  try {
    const result = await work()
    return { acquired: true, result }
  } finally {
    // Unlock no matter what — even if `work` threw. Errors here are
    // logged but don't surface to the route, because we've already
    // committed to whatever response the work fn produced (success or
    // throw). A failed unlock means the lock is held until the
    // PostgREST session closes; that's a brief window on Vercel.
    const { error: unlockErr } = await client.rpc('advisory_unlock', { key })
    if (unlockErr) {
      console.error(
        '[advisory-lock] advisory_unlock RPC failed — lock may be held until session closes',
        { key, error: unlockErr },
      )
    }
  }
}
