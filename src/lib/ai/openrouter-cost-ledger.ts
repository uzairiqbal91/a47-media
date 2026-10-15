import type { SupabaseClient } from '@supabase/supabase-js'

import type { OpenRouterCompletion } from './openrouter'
import type { CostAttribution } from './usage-meter'

/** ENG-1141 — the action a ledger row's spend served: a run, a plan item or an agent task. */
export type LedgerLink = Pick<CostAttribution, 'runId' | 'planItemId' | 'taskId'>

/**
 * ENG-1041 — charge one OpenRouter completion to a client in `workspace_cost_ledger`.
 *
 * `ai_call_usage` records every model call, but as a meter: it is not attributed to a client unless
 * the caller passed `workspaceId`, and nothing sums it per client. The ledger is what a per-client
 * cap reads, so a call that must count against a cap (the morning video watch, $2 per client per
 * day) is written here as well.
 *
 * `external_id` is OpenRouter's request id, per the ledger's `(provider, external_id)` unique index —
 * the provider's own id, so a retried write of the same call is a no-op, never a second charge.
 *
 * Returns what it recorded. A completion with no cost or no request id is NOT written: the ledger
 * holds what the provider charged, and a guessed figure would read as a real one. The caller gets
 * `recorded: false` back and must treat that call's cost as unknown, never as zero.
 */
export async function recordOpenRouterCost(
  service: SupabaseClient,
  row: {
    workspaceId: string
    actorUserId?: string | null
    operation: string
    completion: Pick<OpenRouterCompletion, 'costUsd' | 'requestId'>
    /** ENG-1141 — the run / plan item / task the call served. */
    runId?: string | null
    planItemId?: string | null
    taskId?: string | null
  },
): Promise<{ recorded: true; costUsd: number } | { recorded: false; reason: 'no_cost' | 'no_request_id' | 'write_failed' }> {
  const costUsd = row.completion.costUsd
  const requestId = row.completion.requestId
  if (typeof costUsd !== 'number' || !Number.isFinite(costUsd) || costUsd < 0) return { recorded: false, reason: 'no_cost' }
  if (!requestId) return { recorded: false, reason: 'no_request_id' }

  const { error } = await service.from('workspace_cost_ledger').insert({
    client_workspace_id: row.workspaceId,
    actor_user_id: row.actorUserId ?? null,
    provider: 'openrouter',
    operation: row.operation,
    cost_usd: costUsd,
    external_id: requestId,
    ...(row.runId ? { run_id: row.runId } : {}),
    ...(row.planItemId ? { plan_item_id: row.planItemId } : {}),
    ...(row.taskId ? { task_id: row.taskId } : {}),
    basis: 'reported',
  })
  // 23505 = this request id is already recorded: the charge is in the ledger, which is what matters.
  if (error && error.code !== '23505') {
    console.warn('[openrouter-cost-ledger] write failed:', error.message)
    return { recorded: false, reason: 'write_failed' }
  }
  return { recorded: true, costUsd }
}
