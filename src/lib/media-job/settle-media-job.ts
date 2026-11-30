import type { SupabaseClient } from '@supabase/supabase-js'
import { refundImageCredits } from '@/lib/credits/refund-image-credits'
import { refundVoiceCredits } from '@/lib/credits/refund-voice-credits'
import { reportOpsAlert } from '@/lib/ops/report-ops-alert'

/**
 * ENG-2487 — the one place an image or voice generation's usage is settled once it ends.
 *
 * The START of a generation (claim, charge, row) stays with each type: they charge in different,
 * already-tested shapes. What every type must agree on is the END, and this is it:
 *   - `completed` → kept. A delivered result is never refunded.
 *   - `failed` (the caller knows nothing was delivered: a provider failure, a cancel, a stranded
 *     row it is about to close) → refunded once, through the table's own refund RPC, which flips
 *     that row's `credits_refunded` so a second settle (route, sweep, cancel) refunds nothing.
 *     A row that READS `completed` is never refunded: a "failure" reported after the result landed
 *     (a lost reply on the completion write) is escalated instead.
 *   - `unknown` (the caller cannot tell whether it delivered) → never refunded and never written:
 *     a staff alert only (critical invariants: indeterminate is not failed).
 *
 * Callers keep their own order: the stranded sweeps still refund BEFORE they mark a row failed,
 * so a refund that fails stays in their own selection for the next tick.
 *
 * Video is not here yet; its settle moves in its own ticket.
 */
export type MediaJobKind = 'image' | 'voice'

export type MediaJobOutcome =
  | { kind: 'completed' }
  | { kind: 'failed'; reason: string }
  | { kind: 'unknown'; reason: string }

export interface MediaJobRow {
  id: string
  publisherId: string
  /** The usage (US cents) this row was charged; the refund amount. */
  amount: number
  /**
   * The status the caller just read or wrote, when it has one. Without it the row is read back.
   * Only `completed` changes anything: it blocks a refund.
   */
  status?: string | null
}

/**
 * `kept`: nothing to give back (delivered, or a failure reported after delivery).
 * `refunded`: this call gave the usage back.
 * `not_refunded`: a failure whose refund did not apply now — already refunded, nothing charged,
 *   or the RPC failed (that one has raised its own `refund_failure` alert).
 * `escalated`: an unknown outcome, alerted, never refunded.
 */
export type SettleResult = 'kept' | 'refunded' | 'not_refunded' | 'escalated'

export const MEDIA_OUTCOME_UNKNOWN_KIND = 'media_outcome_unknown'

const TABLES: Record<MediaJobKind, 'ai_image_generations' | 'ai_voice_generations'> = {
  image: 'ai_image_generations',
  voice: 'ai_voice_generations',
}

export interface SettleDeps {
  refund: Record<MediaJobKind, typeof refundImageCredits>
  alert: typeof reportOpsAlert
}

const defaultDeps: SettleDeps = {
  refund: { image: refundImageCredits, voice: refundVoiceCredits },
  alert: reportOpsAlert,
}

export async function settleMediaJob(
  client: SupabaseClient,
  kind: MediaJobKind,
  row: MediaJobRow,
  outcome: MediaJobOutcome,
  deps: SettleDeps = defaultDeps,
): Promise<SettleResult> {
  if (outcome.kind === 'completed') return 'kept'

  if (outcome.kind === 'unknown') {
    await escalate(client, deps, kind, row, `outcome unknown — ${outcome.reason}`)
    return 'escalated'
  }

  const status = row.status !== undefined ? row.status : await readStatus(client, kind, row.id)
  if (status === 'completed') {
    await escalate(client, deps, kind, row, `failure reported after it completed — ${outcome.reason}`)
    return 'kept'
  }
  return (await deps.refund[kind](client, row.id, row.publisherId, row.amount, outcome.reason))
    ? 'refunded'
    : 'not_refunded'
}

/**
 * The same settle for a caller that only needs "was it refunded?" — the boolean the refund
 * wrappers have always answered, so it drops into their call sites (and `CancelDeps`) unchanged.
 */
export function settleFailed(kind: MediaJobKind, deps?: SettleDeps): typeof refundImageCredits {
  return async (client, id, publisherId, amount, reason) =>
    (await settleMediaJob(client, kind, { id, publisherId, amount }, { kind: 'failed', reason }, deps)) === 'refunded'
}

/** A read that fails is not evidence of delivery: the caller's own evidence of failure stands. */
async function readStatus(client: SupabaseClient, kind: MediaJobKind, id: string): Promise<string | null> {
  try {
    const { data, error } = await client.from(TABLES[kind]).select('status').eq('id', id).maybeSingle()
    if (error) {
      console.error(`[settleMediaJob] ${kind} ${id} status read failed:`, error.message)
      return null
    }
    return (data as { status?: string | null } | null)?.status ?? null
  } catch (error) {
    console.error(`[settleMediaJob] ${kind} ${id} status read threw:`, error)
    return null
  }
}

async function escalate(client: SupabaseClient, deps: SettleDeps, kind: MediaJobKind, row: MediaJobRow, why: string) {
  console.error(`[settleMediaJob] ${kind} ${row.id}: ${why}; not refunded`)
  await deps.alert(client, {
    kind: MEDIA_OUTCOME_UNKNOWN_KIND,
    dedupeKey: row.id,
    message: `${kind === 'image' ? 'AI Image' : 'AI Voice'} ${row.id}: ${why}. Not refunded; check it by hand.`,
    context: { table: TABLES[kind], publisherId: row.publisherId, amount: row.amount },
  })
}
