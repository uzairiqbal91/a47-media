/**
 * Manual automation execution — "Run Now" (dashboard-consolidation Phase 2, U11).
 *
 * Runs the workspace agent headless via `runWorkspaceAgentTurn`, exactly as the scheduled cron does,
 * attributed to the automation OWNER (`automations.publisher_id`). A run produces ONE unpublished
 * draft in the workspace feed for review — it never auto-publishes.
 *
 * This is a BACKGROUND job: an agent turn can take minutes, so we authorize + validate synchronously,
 * respond immediately (202), and run the turn in `after()` — a synchronous await would freeze the UI
 * and risk a proxy timeout. The UI shows a running→done state and links to the produced draft.
 */

import { NextRequest, NextResponse, after } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { authorizeAutomationById } from '@/lib/automation/authorize-automation'
import { runWorkspaceAgentTurn } from '@/lib/automation/agent-runner'
import { isEvergreenBeat } from '@/lib/automation/evergreen-beat'
import { notifyAutomationOutcome } from '@/lib/automation/notify'
import { assertCanGenerate } from '@/lib/workspace/mc-capability-gates'
import { CLIENT_OUT_OF_USAGE_QUESTION, OUT_OF_USAGE_NOTICE } from '@/lib/agent/client/chat-send-errors'
import {
  noteWorkspaceOutOfUsageSafely,
  resolveWorkspaceBilling,
  workspaceCanPay,
} from '@/lib/usage/workspace-billing'

export const maxDuration = 300

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // Client-scoped + onboarding-gated: anyone authorized for the workspace (creator OR staff) may run
    // it. The helper fetches via a service client, so a colleague who didn't create it can still run it,
    // and the run stays attributed to the OWNER (never the clicker).
    const auth = await authorizeAutomationById(id, user.id, { requireOnboarded: true })
    if (!auth.ok) return auth.response
    
    // External Mission Control users are blocked. Regular creators and staff can.
    {
      const capabilityDenial = await assertCanGenerate(await createServiceClient(), user.id)
      if (capabilityDenial) return capabilityDenial
    }
    
    const { client: serviceClient, ownerUserId, workspaceId } = auth

    if (!workspaceId) {
      return NextResponse.json(
        { error: 'This automation is not attached to a client workspace and cannot run in the new engine.' },
        { status: 400 },
      )
    }

    // Load the instruction + name via the authorized (service) client.
    const { data: automation } = await serviceClient
      .from('automations')
      .select('name, selection_criteria')
      .eq('id', id)
      .single()

    const instruction =
      typeof (automation?.selection_criteria as { instruction?: unknown } | null)?.instruction === 'string'
        ? ((automation!.selection_criteria as { instruction: string }).instruction).trim()
        : ''
    if (!instruction) {
      return NextResponse.json(
        { error: 'This automation has no instruction. Edit it to add one before running.' },
        { status: 400 },
      )
    }
    const automationName = (automation?.name as string | undefined) ?? 'Automation'

    // ENG-1144 — the workspace's client account pays. Out of usage: say so now (402) instead of a
    // 202 that then does nothing. Staff may re-send with runOnA47 to run it on A47 (checked here,
    // server-side); the run is then recorded as A47-paid before it starts.
    const body = (await request.json().catch(() => null)) as { runOnA47?: unknown } | null
    let runOnA47ConfirmedBy: string | undefined
    try {
      const billing = await resolveWorkspaceBilling(serviceClient, { workspaceId, actorUserId: user.id })
      if (billing.paidBy === 'client' && !(await workspaceCanPay(serviceClient, billing))) {
        await noteWorkspaceOutOfUsageSafely(serviceClient, billing)
        if (!(billing.actorIsStaff && body?.runOnA47 === true)) {
          return NextResponse.json(
            {
              error: billing.actorIsStaff ? CLIENT_OUT_OF_USAGE_QUESTION : OUT_OF_USAGE_NOTICE,
              reason: 'client_out_of_usage',
              canRunOnA47: billing.actorIsStaff,
            },
            { status: 402 },
          )
        }
        runOnA47ConfirmedBy = user.id
      }
    } catch (billingError) {
      console.error('[RunNow] billing check failed — running', billingError)
    }

    // Race guard: if last_run_at is very recent, a cron execution likely just ran (or is running).
    const twoMinutesAgo = new Date(Date.now() - 2 * 60 * 1000)
    const { data: fresh } = await serviceClient
      .from('automations')
      .select('last_run_at, run_count')
      .eq('id', id)
      .single()
    if (fresh?.last_run_at && new Date(fresh.last_run_at) > twoMinutesAgo) {
      return NextResponse.json(
        { error: 'This automation just ran within the last 2 minutes. Please wait before running again.' },
        { status: 409 },
      )
    }

    // CLAIM: stamp last_run_at AND bump run_count, exactly as the cron does. A manual run IS a run —
    // omitting the bump here left every automation whose history was all "Run Now" reading "0 runs" on
    // the card while its turns really executed (the `automations` row is the sole source of truth for
    // that counter; the agent runner never stamps `runs.automation_id`).
    //
    // The bump is a read-modify-write off `fresh`, so it is CAS-guarded on the last_run_at we observed
    // — the same guard, and for the same reason, as the cron's claim. Without it a cron tick landing in
    // the gap would be double-run AND have its increment silently overwritten by our stale count.
    const observedLastRun = fresh?.last_run_at ?? null
    let claimQuery = serviceClient
      .from('automations')
      .update({ last_run_at: new Date().toISOString(), run_count: (fresh?.run_count ?? 0) + 1 })
      .eq('id', id)
    claimQuery =
      observedLastRun === null
        ? claimQuery.is('last_run_at', null)
        : claimQuery.eq('last_run_at', observedLastRun)
    const { data: claimedRows } = await claimQuery.select('id')
    if (!claimedRows || claimedRows.length === 0) {
      return NextResponse.json(
        { error: 'This automation just started running. Please wait before running again.' },
        { status: 409 },
      )
    }

    // Fire the turn in the background, attributed to the OWNER, and respond immediately.
    after(async () => {
      try {
        const outcome = await runWorkspaceAgentTurn({
          workspaceId,
          ownerUserId,
          instruction,
          serviceClient,
          ...(runOnA47ConfirmedBy ? { runOnA47ConfirmedBy } : {}),
          evergreenBeat: isEvergreenBeat(automation?.selection_criteria),
        })
        // Owner-facing signal (best-effort) so a background run that fails isn't invisible.
        await notifyAutomationOutcome(serviceClient, {
          automationId: id,
          ownerUserId,
          automationName,
          outcome,
        })
      } catch (err) {
        console.error('[RunNow] Background run failed:', err)
      }
    })

    return NextResponse.json({ success: true, started: true }, { status: 202 })
  } catch (error) {
    console.error('[RunNow] Error:', error)
    return NextResponse.json(
      { error: 'Failed to start automation run' },
      { status: 500 }
    )
  }
}
