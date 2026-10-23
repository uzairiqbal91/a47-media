/**
 * ENG-1141 — one `workspace_cost_ledger` row per paid non-OpenRouter vendor call.
 *
 * Built like the usage meter (`usage-meter.ts`), and for the same reasons: it imports nothing but
 * that module, so the vendor files that call it stay safe for every runtime they are reached from;
 * the insert is a bare `fetch` to Supabase's REST endpoint with the service-role key; it is never
 * awaited and never throws, so recording can neither fail nor slow the action it records; and it is
 * off under Vitest unless `AI_USAGE_METER=on`.
 *
 * Idempotency is the ledger's `(provider, external_id)` unique index. Pass the provider's own id for
 * the call (a generation id, a task id, a request id): a webhook and a poll that both finish the
 * same job then write one row, and the second insert's 409 is the expected answer, not an error.
 * A call with no stable id passes none and is recorded once per call.
 *
 * One exception to "first write wins": a `reported` figure replaces a `rate_table` estimate of the
 * same call. A Seedance video whose tokens could not be read at completion is first recorded at
 * list price; when the settlement retry reads its tokens, the real figure takes the row over.
 */
import {
  ambientCostAttribution,
  keepAlive,
  mergeCostAttribution,
  meterEnabled,
  reportCost,
  shortError,
  uuidOrNull,
  type CostAttribution,
} from '@/lib/ai/usage-meter'

export interface VendorCostEvent {
  /** `workspace_cost_ledger.provider` — the vendor billed: 'byteplus', 'dashscope', 'google', … */
  provider: string
  /** What the call did: 'video_generation', 'image_generation', 'voiceover', 'research_search', … */
  operation: string
  /** USD including tax. */
  costUsd: number
  basis: 'reported' | 'rate_table'
  /** The vendor's own usage numbers behind the figure (tokens, seconds, images, characters). */
  units?: Record<string, unknown>
  externalId?: string | null
  attribution?: CostAttribution | null
}

/** The ledger row for an event, or null when the figure is not a cost. Pure; exported for tests. */
export function vendorCostRow(event: VendorCostEvent): Record<string, unknown> | null {
  if (typeof event.costUsd !== 'number' || !Number.isFinite(event.costUsd) || event.costUsd < 0) return null
  const a = event.attribution ?? {}
  return {
    client_workspace_id: uuidOrNull(a.workspaceId, 'client_workspace_id'),
    actor_user_id: uuidOrNull(a.publisherId, 'actor_user_id'),
    provider: event.provider,
    operation: event.operation,
    cost_usd: Number(event.costUsd.toFixed(6)),
    external_id: event.externalId ?? null,
    task_id: uuidOrNull(a.taskId, 'task_id'),
    run_id: uuidOrNull(a.runId, 'run_id'),
    plan_item_id: uuidOrNull(a.planItemId, 'plan_item_id'),
    units: event.units ?? null,
    basis: event.basis,
  }
}

/**
 * ENG-1609 — the call site's attribution with the ambient scope's run, plan item, task and tally
 * filling its gaps. The workspace and user are NOT borrowed: both are foreign keys on this table
 * (`client_workspaces`, `auth.users`), and a 409 on either would lose the whole cost row.
 */
export function ledgerCostAttribution(explicit: CostAttribution | null | undefined): CostAttribution {
  const own: CostAttribution = { ...explicit }
  const merged = mergeCostAttribution(own, ambientCostAttribution())
  return { ...merged, workspaceId: own.workspaceId ?? null, publisherId: own.publisherId ?? null }
}

/**
 * ENG-1609 — the link columns for a `workspace_cost_ledger` row written by a direct insert (the reel
 * paths that await their write): the caller's run / task / plan item, gaps filled from the ambient
 * scope like `recordVendorCost`. A missing id is left out, never written as null over a default. A
 * row with no workspace (staff Studio spend) borrows nothing: there is no workspace to match.
 */
export function ledgerLinkColumns(
  explicit: Pick<CostAttribution, 'workspaceId' | 'runId' | 'taskId' | 'planItemId'>,
): { run_id?: string; task_id?: string; plan_item_id?: string } {
  const a = explicit.workspaceId ? ledgerCostAttribution(explicit) : explicit
  const runId = uuidOrNull(a.runId, 'run_id')
  const taskId = uuidOrNull(a.taskId, 'task_id')
  const planItemId = uuidOrNull(a.planItemId, 'plan_item_id')
  return {
    ...(runId ? { run_id: runId } : {}),
    ...(taskId ? { task_id: taskId } : {}),
    ...(planItemId ? { plan_item_id: planItemId } : {}),
  }
}

/** Fire-and-forget. Never throws, never awaited by callers. */
export function recordVendorCost(recorded: VendorCostEvent): void {
  try {
    const event: VendorCostEvent = { ...recorded, attribution: ledgerCostAttribution(recorded.attribution) }
    const row = vendorCostRow(event)
    if (!row) return
    reportCost(event.attribution, row.cost_usd as number)
    if (!meterEnabled()) return
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY as string
    const table = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/workspace_cost_ledger`
    const headers = {
      apikey: key,
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      Prefer: 'return=minimal',
    }
    const insert = fetch(table, { method: 'POST', headers, body: JSON.stringify(row), signal: AbortSignal.timeout(5_000) })
      .then(async (res) => {
        // 409 = this provider id is already recorded (webhook and poll both finished it) — but only a
        // unique violation (23505) means that. A 409 for a missing workspace or user (23503) is a
        // rejected row, and is reported as one.
        const duplicate = res.status === 409 && (await res.text().catch(() => '')).includes('23505')
        if (res.status === 409 && !duplicate) {
          console.warn(`[vendor-cost] insert rejected: 409`, { provider: event.provider, operation: event.operation })
          return
        }
        if (duplicate && event.basis === 'reported' && event.externalId) {
          const match = `provider=eq.${encodeURIComponent(event.provider)}&external_id=eq.${encodeURIComponent(event.externalId)}&basis=eq.rate_table`
          await fetch(`${table}?${match}`, {
            method: 'PATCH',
            headers,
            body: JSON.stringify({ cost_usd: row.cost_usd, units: row.units, basis: 'reported' }),
            signal: AbortSignal.timeout(5_000),
          })
          return
        }
        if (!res.ok && res.status !== 409) console.warn(`[vendor-cost] insert rejected: ${res.status}`, { provider: event.provider, operation: event.operation })
      })
      .catch((error: unknown) => {
        console.warn(`[vendor-cost] insert failed: ${shortError(error)}`)
      })
    keepAlive(insert)
  } catch (error) {
    console.warn(`[vendor-cost] skipped: ${shortError(error)}`)
  }
}
