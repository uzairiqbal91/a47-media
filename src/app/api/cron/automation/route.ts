/**
 * Automation execution endpoint.
 * Triggered by Vercel Cron (defined in vercel.json), every minute.
 *
 * Agent-driven engine (dashboard-consolidation Phase 2, U10): each due automation runs the workspace
 * agent headless via `runWorkspaceAgentTurn`, against the workspace's own approved brand identity, and
 * drops ONE unpublished draft into the workspace content feed for review. The legacy article-selection
 * + lens + format pipeline (`executeAutomation`) is retired.
 *
 * Re-fire protection (KTD4): `getDueAutomations` dedupes ONLY on `last_run_at`, which the retired
 * `executeAutomation` used to stamp. The runner has no automation id, so the CRON stamps `last_run_at`
 * (and bumps `run_count`) at CLAIM TIME — before invoking the runner — so an in-flight run (up to the
 * wall-clock cap) is not re-selected on the next minute's tick.
 *
 * Auth: Vercel sends Authorization: Bearer <CRON_SECRET> automatically.
 * All DB operations use createServiceClient() to bypass RLS.
 */

import { NextRequest, NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'
import { getDueAutomations } from '@/lib/automation/scheduler'
import { runWorkspaceAgentTurn } from '@/lib/automation/agent-runner'

// 300: the per-run wall-clock cap is sized well under this, so the cron's sequential loop over
// multiple due automations makes progress within one function invocation.
export const maxDuration = 300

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

    // 2. Execute each due automation sequentially, as its owner.
    for (const automation of dueAutomations) {
      const instruction =
        typeof automation.selection_criteria?.instruction === 'string'
          ? automation.selection_criteria.instruction.trim()
          : ''
      const workspaceId = automation.client_workspace_id

      // CLAIM at the top of the tick — stamp last_run_at NOW so the every-minute cron cannot
      // re-select this row while its (possibly multi-minute) run is in flight. Done even for skipped
      // rows below so a malformed legacy row cannot be re-selected every minute either.
      await client
        .from('automations')
        .update({ last_run_at: new Date().toISOString(), run_count: (automation.run_count ?? 0) + 1 })
        .eq('id', automation.id)

      // Skip legacy / malformed rows the new engine can't run: no instruction, or no workspace to run
      // the agent against (client_workspace_id is nullable in the baseline).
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

      const outcome = await runWorkspaceAgentTurn({
        workspaceId,
        ownerUserId: automation.publisher_id,
        instruction,
        serviceClient: client,
      })

      results.push(
        outcome.ok
          ? { automationId: automation.id, ok: true, status: outcome.status }
          : { automationId: automation.id, ok: false, reason: outcome.reason },
      )
    }

    const successCount = results.filter((r) => r.ok && r.status === 'completed').length
    console.log(`[AutomationExecute] Cycle complete: ${successCount}/${results.length} produced a draft`)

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
