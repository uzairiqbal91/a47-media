import type { SupabaseClient } from '@supabase/supabase-js'

import { runDeadlineSweep, type DeadlineSweepSummary } from './deadline-sweep'
import { runExecutionDispatch, type ExecutionDispatchDeps, type ExecutionDispatchSummary } from './execution-dispatch'
import { runPlanCompletion, type PlanCompletionSummary } from './plan-completion'
import { runPublishDispatch, type PublishDispatchDeps, type PublishDispatchSummary } from './publish-dispatch'
import { runPublishSettlement, type PublishSettlementSummary } from './publish-settlement'
import { runSettlementWatch, type SettlementWatchSummary } from './settlement-watch'
import { createSweepContext, type SweepContext, type SweepName } from './sweep-context'

/**
 * ENG-534 + ENG-537 (ENG-529 U4 + U6) — one tick of the editorial sweep.
 *
 * ── The order is the day's order, and it matters ──
 *   1. deadline            silence confirms a day whose 11:00 has passed, and QUEUES its pieces
 *   2. execution           queued pieces are dispatched to the agent or the compositor
 *   3. settlement          finished runs become `made` pieces, format-enforced and approved
 *   4. publish             `made` pieces whose slot has come are handed to the publisher
 *   5. publish settlement  what Post for Me decided is copied onto the plan row
 *   6. completion          the plan's own status is derived from its items
 *
 * A piece therefore moves at most ONE step per tick under normal conditions, which is exactly what
 * makes each step's compare-and-set the only thing standing between two ticks and a double publish.
 * Running them in the other order would let one tick carry a piece all the way from queued to
 * posted with no observable intermediate state — and nothing on the card for a client refreshing it.
 *
 * ── One sweep failing must not stop the rest ──
 * Each is wrapped. A publish outage is not a reason for the deadline sweep to stop confirming days
 * or for finished pieces to stay uncounted; the errors are returned in the response so a red sweep
 * is visible rather than merely quiet.
 */

export interface EditorialSweepDeps extends ExecutionDispatchDeps, PublishDispatchDeps {}

export interface EditorialSweepError {
  sweep: SweepName
  message: string
}

export interface EditorialSweepSummary {
  now: string
  /** Active routines on non-archived workspaces. Everything below is scoped to these. */
  routines: number
  deadline: DeadlineSweepSummary | null
  execution: ExecutionDispatchSummary | null
  settlement: SettlementWatchSummary | null
  publish: PublishDispatchSummary | null
  publishSettlement: PublishSettlementSummary | null
  completion: PlanCompletionSummary | null
  errors: EditorialSweepError[]
  durationMs: number
}

export async function runEditorialSweep(
  service: SupabaseClient,
  options: {
    now?: Date
    clock?: () => number
    budgetMs?: number
    deps?: EditorialSweepDeps
  } = {},
): Promise<EditorialSweepSummary> {
  const clock = options.clock ?? (() => Date.now())
  const startedAtMs = clock()
  const ctx = await createSweepContext({
    service,
    now: options.now,
    clock,
    budgetMs: options.budgetMs,
  })

  const errors: EditorialSweepError[] = []
  const guard = async <T>(sweep: SweepName, run: (ctx: SweepContext) => Promise<T>): Promise<T | null> => {
    try {
      return await run(ctx)
    } catch (error) {
      const message = error instanceof Error ? error.message : 'unknown error'
      console.error(`[editorial-sweep] ${sweep} threw`, { error: message })
      errors.push({ sweep, message })
      return null
    }
  }

  const deadline = await guard('deadline', runDeadlineSweep)
  const execution = await guard('execution', (c) => runExecutionDispatch(c, options.deps ?? {}))
  const settlement = await guard('settlement', runSettlementWatch)
  const publish = await guard('publish', (c) => runPublishDispatch(c, options.deps ?? {}))
  const publishSettlement = await guard('publishSettlement', runPublishSettlement)
  const completion = await guard('completion', runPlanCompletion)

  // Always, including after a throw: a run row left `running` means the process died, and a sweep
  // that merely errored is not a dead process.
  await ctx.ledger.closeAll()

  return {
    now: ctx.now.toISOString(),
    routines: ctx.routines.size,
    deadline,
    execution,
    settlement,
    publish,
    publishSettlement,
    completion,
    errors,
    durationMs: clock() - startedAtMs,
  }
}

export { EDITORIAL_SWEEP_BUDGET_MS, SWEEP_SLICES } from './sweep-context'
