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
import {
  resolveWorkspaceActor,
  workspaceActorErrorResponse,
} from '@/lib/workspace/resolve-workspace-actor'
import { runWorkspaceAgentTurn } from '@/lib/automation/agent-runner'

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

    // Load the automation (owner + workspace + instruction). The owner is the run's attribution.
    const { data: automation, error: fetchError } = await supabase
      .from('automations')
      .select('id, publisher_id, client_workspace_id, selection_criteria')
      .eq('id', id)
      .single()

    if (fetchError || !automation) {
      return NextResponse.json({ error: 'Automation not found' }, { status: 404 })
    }

    const workspaceId = automation.client_workspace_id as string | null
    if (!workspaceId) {
      return NextResponse.json(
        { error: 'This automation is not attached to a client workspace and cannot run in the new engine.' },
        { status: 400 },
      )
    }

    // Authorize the clicker against the workspace (owner or staff), with the onboarding gate folded in.
    const actor = await resolveWorkspaceActor(workspaceId, user.id, undefined, { requireOnboarded: true })
    if (!actor.ok) return workspaceActorErrorResponse(actor)

    const instruction =
      typeof (automation.selection_criteria as { instruction?: unknown } | null)?.instruction === 'string'
        ? ((automation.selection_criteria as { instruction: string }).instruction).trim()
        : ''
    if (!instruction) {
      return NextResponse.json(
        { error: 'This automation has no instruction. Edit it to add one before running.' },
        { status: 400 },
      )
    }

    const serviceClient = await createServiceClient()

    // Race guard: if last_run_at is very recent, a cron execution likely just ran (or is running).
    const twoMinutesAgo = new Date(Date.now() - 2 * 60 * 1000)
    const { data: fresh } = await serviceClient
      .from('automations')
      .select('last_run_at')
      .eq('id', id)
      .single()
    if (fresh?.last_run_at && new Date(fresh.last_run_at) > twoMinutesAgo) {
      return NextResponse.json(
        { error: 'This automation just ran within the last 2 minutes. Please wait before running again.' },
        { status: 409 },
      )
    }

    // Stamp claim time so a concurrent cron tick will not also pick it up mid-run.
    await serviceClient
      .from('automations')
      .update({ last_run_at: new Date().toISOString() })
      .eq('id', id)

    // Fire the turn in the background, attributed to the OWNER, and respond immediately.
    after(async () => {
      try {
        await runWorkspaceAgentTurn({
          workspaceId,
          ownerUserId: automation.publisher_id as string,
          instruction,
          serviceClient,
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
