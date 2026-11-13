/**
 * Automation execution endpoint.
 * Triggered by Vercel Cron (defined in vercel.json), every minute.
 *
 * Agent-driven engine (dashboard-consolidation Phase 2, U10): each due automation runs the workspace
 * agent headless via `runWorkspaceAgentTurn`, against the workspace's own approved brand identity, and
 * drops ONE unpublished draft into the workspace content feed for review. The legacy article-selection
 * + lens + format pipeline (`executeAutomation`) is retired.
 *
 * Re-fire protection (KTD4): `getDueAutomations` dedupes ONLY on `last_run_at`. The CRON stamps
 * `last_run_at` (and bumps `run_count`) at CLAIM TIME, before invoking the runner, and stores the
 * automation id on the task. The finish bell is written when that task completes or fails, so an
 * in-flight run is not re-selected on the next minute's tick.
 *
 * Auth: Vercel sends Authorization: Bearer <CRON_SECRET> automatically.
 * All DB operations use createServiceClient() to bypass RLS.
 */

import { NextRequest, NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'
import { getDueAutomations } from '@/lib/automation/scheduler'
import { runWorkspaceAgentTurn, DEFAULT_AGENT_TURN_CAPS } from '@/lib/automation/agent-runner'
import { notifyAutomationOutcome } from '@/lib/automation/notify'
import { isEvergreenBeat } from '@/lib/automation/evergreen-beat'

// 300: the per-run wall-clock cap is sized well under this, so the cron's sequential loop over
// multiple due automations makes progress within one function invocation.
export const maxDuration = 300

// Whole-cycle budget: stop CLAIMING new runs once one more full turn (maxWallClockMs) can't finish
// under the 300s function ceiling (15s reserved for pre/post-flight DB work). Without this, 2+
// automations due in the same minute sum past 300s and the invocation is hard-killed mid-turn.
const CRON_TIME_BUDGET_MS = 285_000

interface AutomationRunSummary {
  automationId: string
  ok: boolean
  status?: string
  reason?: string
}

export async function GET(request: NextRequest) {
  try {
    // Auth: verify Vercel Cron secret
    const cronSecret = process.env.CRON_SECRET
    const authHeader = request.headers.get('authorization')
    if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const client = await createServiceClient()
    console.log('[AutomationExecute] Starting execution cycle')

    // 1. Find automations due to run
    const dueAutomations = await getDueAutomations(client)
    console.log(`[AutomationExecute] Found ${dueAutomations.length} automation(s) due to run`)

    if (dueAutomations.length === 0) {
      return NextResponse.json({ success: true, executed: 0, message: 'No automations due' })
    }

    const results: AutomationRunSummary[] = []
    const cycleStart = Date.now()

    // 2. Execute each due automation sequentially, as its owner.
    for (const automation of dueAutomations) {
      const instruction =
        typeof automation.selection_criteria?.instruction === 'string'
          ? automation.selection_criteria.instruction.trim()
          : ''
      const workspaceId = automation.client_workspace_id
      const runnable = Boolean(instruction && workspaceId)

      // Whole-cycle budget: for a runnable row, don't even claim it if a full turn can't finish inside
      // the function ceiling — leave it UNSTAMPED so the next minute's tick (a fresh invocation) picks
      // it up. Later rows would also exceed, so stop the cycle. (Deferring an already-claimed row would
      // strand it: stamped-but-not-run → not re-selected until its next natural schedule window.)
      if (
        runnable &&
        Date.now() - cycleStart + DEFAULT_AGENT_TURN_CAPS.maxWallClockMs > CRON_TIME_BUDGET_MS
      ) {
        console.log(
          '[AutomationExecute] Time budget reached; deferring remaining due automations to the next tick',
        )
        break
      }

      // CLAIM atomically (CAS on last_run_at). A plain unconditional stamp let two overlapping cron
      // invocations (Vercel does NOT serialize crons) each run the SAME row from their own stale
      // getDueAutomations snapshot → duplicate drafts + double credit spend. Updating only while
      // last_run_at is still the value we observed makes exactly one invocation win the row; the loser
      // updates zero rows and skips. Stamping happens for skipped rows too so a malformed legacy row
      // isn't re-selected every minute.
      const observedLastRun = automation.last_run_at ?? null
      let claimQuery = client
        .from('automations')
        .update({ last_run_at: new Date().toISOString(), run_count: (automation.run_count ?? 0) + 1 })
        .eq('id', automation.id)
      claimQuery =
        observedLastRun === null
          ? claimQuery.is('last_run_at', null)
          : claimQuery.eq('last_run_at', observedLastRun)
      const { data: claimedRows, error: claimError } = await claimQuery.select('id')

      if (claimError) {
        console.error(`[AutomationExecute] Failed to claim automation ${automation.id}:`, claimError)
        results.push({ automationId: automation.id, ok: false, reason: 'claim_error' })
        continue
      }
      if (!claimedRows || claimedRows.length === 0) {
        // Another concurrent tick already claimed this row this window — never double-run it.
        results.push({ automationId: automation.id, ok: false, reason: 'already_claimed' })
        continue
      }

      // Skip legacy / malformed rows the new engine can't run (already claimed above, so they aren't
      // re-selected every minute): no instruction, or no workspace to run the agent against. Written as
      // the explicit disjunction (not `!runnable`) so TypeScript narrows `workspaceId` to non-null below.
      if (!instruction || !workspaceId) {
        console.warn(
          `[AutomationExecute] Skipping automation ${automation.id}: ${!instruction ? 'no instruction' : 'no workspace'}`,
        )
        results.push({
          automationId: automation.id,
          ok: false,
          reason: !instruction ? 'no_instruction' : 'no_workspace',
        })
        continue
      }

      // Per-item guard: one automation's unexpected throw (a transient pooler error in the runner's
      // pre-flight, etc.) must not abandon every automation queued after it this tick.
      try {
        const outcome = await runWorkspaceAgentTurn({
          workspaceId,
          ownerUserId: automation.publisher_id,
          instruction,
          serviceClient: client,
          automationId: automation.id,
          evergreenBeat: isEvergreenBeat(automation.selection_criteria),
        })

        // Owner-facing signal so a failing unattended run isn't silent (best-effort, never throws).
        await notifyAutomationOutcome(client, {
          automationId: automation.id,
          ownerUserId: automation.publisher_id,
          automationName: automation.name,
          outcome,
        })

        results.push(
          outcome.ok
            ? { automationId: automation.id, ok: true, status: outcome.status }
            : { automationId: automation.id, ok: false, reason: outcome.reason },
        )
      } catch (err) {
        console.error(`[AutomationExecute] Run threw for automation ${automation.id}:`, err)
        results.push({ automationId: automation.id, ok: false, reason: 'infra_error' })
      }
    }

    const successCount = results.filter((r) => r.ok && r.status === 'queued').length
    console.log(`[AutomationExecute] Cycle complete: ${successCount}/${results.length} durable turn(s) queued`)

    return NextResponse.json({
      success: true,
      executed: results.length,
      succeeded: successCount,
      results,
    })
  } catch (error) {
    console.error('[AutomationExecute] Fatal error:', error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Unknown error' },
      { status: 500 }
    )
  }
}
