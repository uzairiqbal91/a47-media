import type { SupabaseClient } from '@supabase/supabase-js'
import type { RateLimitResult } from '@/lib/api/rate-limit'
import { RESEARCH_TOPIC_CALLS_PER_MINUTE, RESEARCH_TOPIC_WINDOW_MS } from '@/lib/ai/research-rate-limit'
import { AgentEffectExecutorError } from '@/lib/agent/effects/executor'

/**
 * ENG-573 — the research budget's COUNTER for the durable path, kept in the database so every
 * function instance sees the same number.
 *
 * Measured on production 2026-09-17 08:00 MYT, the first turn after #979 shipped: one chat step
 * issued six `research_topic` calls inside 2.3 seconds and ALL SIX ran. The in-memory limiter in
 * `rate-limit.ts` is a per-process Map, and the durable executor serves parallel calls from
 * whichever warm instances pick them up, so a burst is exactly the case it cannot see.
 *
 * The counting and the recording happen in ONE locked step inside the database function
 * `public.claim_research_call` (migration `20260917_01_claim_research_call.sql`): an advisory lock
 * per operator, a count of the operator's calls in the window, and one `agent_task_events` row
 * per attempt with the decision in its `event_type` — `research_call_claimed` occupies a slot,
 * `research_call_refused` occupies none, so a retrying model cannot lock its operator out. The
 * row is keyed on the tool call id, so a durable replay of the same call gets its own decision
 * back and is not counted twice.
 *
 * The number and the window are REQUIRED arguments of the function and are passed from
 * `research-rate-limit.ts`, so the budget stays owned in one TypeScript module.
 */

export type ResearchCallLedgerClient = Pick<SupabaseClient, 'rpc'>

/**
 * Is this the database being AWAY, as opposed to the call being WRONG? Away is retryable (the
 * executor settles the operation `pending` and the step re-sends); wrong is terminal. The
 * allowlist is the retryable side on purpose: a missing function, a missing grant, a bad
 * argument or a code the function raised itself must fail at once, not burn three delayed
 * retries per research call while looking like an outage.
 *
 *   no code          — the request never reached PostgREST (fetch threw, timeout, reset)
 *   PGRST00x         — PostgREST could not reach the database / connection pool
 *   08xxx            — connection exception
 *   40001 / 40P01    — serialization failure / deadlock
 *   53xxx            — insufficient resources
 *   57Pxx            — operator intervention (admin shutdown, crash shutdown)
 */
function isDatabaseUnavailable(error: { code?: string | null; message: string }): boolean {
  const code = (error.code ?? '').trim()
  if (code.length === 0) return true
  return /^PGRST00\d$/.test(code) || /^(08|53)/.test(code) || code === '40001' || code === '40P01' || /^57P/.test(code)
}

/** Record this research call for the task's operator and say whether it is within the budget. */
export async function claimResearchCall(
  client: ResearchCallLedgerClient,
  input: { taskId: string; toolCallId: string; effectId: string },
): Promise<RateLimitResult> {
  const { data, error } = await client.rpc('claim_research_call', {
    p_task_id: input.taskId,
    p_tool_call_id: input.toolCallId,
    p_effect_id: input.effectId,
    p_max_calls: RESEARCH_TOPIC_CALLS_PER_MINUTE,
    p_window_seconds: Math.round(RESEARCH_TOPIC_WINDOW_MS / 1000),
  })
  if (error) {
    // Without this distinction every hiccup on the counter would fail the research call for good —
    // the one way this module makes the live research path newly dependent on a database round-trip.
    if (isDatabaseUnavailable(error)) {
      throw new AgentEffectExecutorError(
        'DATABASE_UNAVAILABLE',
        503,
        undefined,
        `The research budget could not be checked: ${error.message}`,
      )
    }
    throw new Error(`claim research call: ${error.message}`)
  }
  const row = Array.isArray(data) ? data[0] : data
  if (!row || typeof row.allowed !== 'boolean') throw new Error('claim research call: no decision returned')
  // The function owns the wait, including its one-second floor on a refusal.
  return { allowed: row.allowed, retryAfterSec: row.allowed ? 0 : Number(row.retry_after_sec) }
}
