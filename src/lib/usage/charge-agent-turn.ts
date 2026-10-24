/**
 * ENG-1144 — charge one finished Mission Control turn (a chat message or a scheduled agent run) at
 * its exact OpenRouter cost × 2.25, to whoever pays for the workspace. Once per turn: the dedupe
 * key is the task id, so a retried workflow step cannot charge twice.
 *
 * Only the model loop's own calls are summed (`ai_call_usage` rows with the loop's tag for the task
 * and no run id). Tools and pieces made inside the turn are charged at their own prices.
 * The work already happened, so an out-of-usage client does not block anything here: A47 pays and
 * it is recorded (`client_out_of_usage`); the NEXT message is the one that asks first.
 *
 * Node-only.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { usageCents } from '@/lib/usage/prices'
import {
  chargeWorkspaceUsage,
  resolveWorkspaceBilling,
  type WorkspaceChargeResult,
} from '@/lib/usage/workspace-billing'

export interface ChargeAgentTurnInput {
  taskId: string
  workspaceId: string
  actorUserId: string
  triggerType: string
  executionProfile: string
}

/**
 * The model loop's own tags (`meterTagFor`: `agent.<trigger type>`, or `agent.preview`). Named
 * exactly, not `agent.%`: since ENG-1609 a tool's internal calls (a trend scan's `agent.scan-trending`,
 * a read) carry the turn's task id from the ambient cost scope, and they are already charged at the
 * tool's own price — a prefix match would bill them a second time.
 */
export const AGENT_LOOP_TAGS = ['agent.chat', 'agent.automation', 'agent.cron', 'agent.preview'] as const

/** `ai_call_usage` inserts are fire-and-forget with a 5 s timeout; wait them out before summing. */
export const TURN_USAGE_SETTLE_MS = 6_000

export async function sumTurnModelCostUsd(service: SupabaseClient, taskId: string): Promise<number> {
  let total = 0
  const pageSize = 1000
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await service
      .from('ai_call_usage')
      .select('cost_usd')
      .eq('task_id', taskId)
      .in('tag', [...AGENT_LOOP_TAGS])
      .is('run_id', null)
      .range(from, from + pageSize - 1)
    if (error) throw new Error(`Could not read the turn's model cost: ${error.message}`)
    const rows = (data ?? []) as Array<{ cost_usd: number | string | null }>
    for (const row of rows) {
      const cost = typeof row.cost_usd === 'string' ? Number(row.cost_usd) : row.cost_usd
      if (typeof cost === 'number' && Number.isFinite(cost) && cost > 0) total += cost
    }
    if (rows.length < pageSize) break
  }
  return total
}

export async function chargeAgentTurn(
  service: SupabaseClient,
  input: ChargeAgentTurnInput,
  deps: { wait?: (ms: number) => Promise<void> } = {},
): Promise<WorkspaceChargeResult | { status: 'skipped'; reason: string }> {
  if (input.executionProfile === 'mission_control_preview') return { status: 'skipped', reason: 'preview' }
  const wait = deps.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
  await wait(TURN_USAGE_SETTLE_MS)

  const costUsd = await sumTurnModelCostUsd(service, input.taskId)
  const billing = await resolveWorkspaceBilling(service, {
    workspaceId: input.workspaceId,
    actorUserId: input.actorUserId,
    taskId: input.taskId,
  })
  const scheduled = input.triggerType !== 'chat'
  return chargeWorkspaceUsage(service, {
    billing,
    kind: scheduled ? 'automation_run' : 'chat_turn',
    cents: usageCents(costUsd),
    dedupeKey: `turn:${input.taskId}`,
    description: scheduled ? 'Scheduled agent run' : 'Mission Control message',
    relatedId: null,
    costUsd,
    whenOutOfUsage: 'a47',
  })
}
