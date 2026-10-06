import { NextRequest, NextResponse, after } from 'next/server'

import { checkRateLimit } from '@/lib/api/rate-limit'
import { RefreshRefusedError, beginRefresh, runRefresh } from '@/lib/editorial/refresh-run'
import { getRoutineForWorkspace } from '@/lib/editorial/routine-store'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import {
  isStaffActor,
  resolveWorkspaceActor,
  workspaceActorErrorResponse,
} from '@/lib/workspace/resolve-workspace-actor'
import { assertCanGenerate } from '@/lib/workspace/mc-capability-gates'

/**
 * POST /api/w/[workspaceId]/today/refresh — ENG-1072. Refresh today's card now.
 *
 * Reads what the watched accounts posted since the last card and offers new stories, each waiting
 * for a person's Approve; the stories nobody decided on are replaced (`refresh-run.ts`, decided with
 * Andre on 6 Oct 2026). Same auth as run-now: it spends credits and writes a client-facing card.
 *
 * The checks and the card's lock are taken HERE, so a refusal reaches the person at once; the run
 * (about three minutes) happens in `after()`, the house pattern for minutes-long work, and the card
 * shows "Refreshing…" from `daily_plans.refreshing_since` until it lands.
 *
 * 202 → started   401 → not signed in   403 → not this workspace's   404 → no routine / no card
 * 409 → paused, still planning, cancelled, or a refresh already running   429 → owner's daily refreshes used
 */
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 300

type Params = { params: Promise<{ workspaceId: string }> }

/** A guard on cost for refreshes that find nothing (those do not count against the daily two). */
const REFRESH_MAX_PER_WINDOW = 6
const REFRESH_WINDOW_MS = 60 * 60 * 1000

const STATUS_FOR: Record<string, number> = { no_card: 404, refresh_limit: 429 }

export async function POST(_req: NextRequest, { params }: Params) {
  const { workspaceId } = await params

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const actor = await resolveWorkspaceActor(workspaceId, user.id, undefined, { requireOnboarded: true })
  if (!actor.ok) return workspaceActorErrorResponse(actor)

  const service = await createServiceClient()
  const capabilityDenial = await assertCanGenerate(service, user.id)
  if (capabilityDenial) return capabilityDenial

  const limit = checkRateLimit(`editorial-refresh:${user.id}`, REFRESH_MAX_PER_WINDOW, REFRESH_WINDOW_MS)
  if (!limit.allowed) {
    return NextResponse.json(
      { error: 'Today’s card has been refreshed a lot this hour — try again later.' },
      { status: 429, headers: { 'Retry-After': String(limit.retryAfterSec) } },
    )
  }

  const routine = await getRoutineForWorkspace(actor.client, workspaceId)
  if (!routine) return NextResponse.json({ error: 'This workspace has no daily editorial routine yet.' }, { status: 404 })

  // ENG-614 — `isStaffActor`, not `via === 'staff'` alone: a staff member who created the workspace
  // resolves as its owner and would otherwise be counted against the owner's two.
  const byStaff = actor.via === 'staff' || (await isStaffActor(actor.client, actor.actorUserId))
  const now = new Date()

  let begun: Awaited<ReturnType<typeof beginRefresh>>
  try {
    begun = await beginRefresh(service, { routine, now, byStaff })
  } catch (error) {
    if (error instanceof RefreshRefusedError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: STATUS_FOR[error.code] ?? 409 })
    }
    throw error
  }

  after(async () => {
    try {
      await runRefresh(service, { routine, plan: begun.plan, lockedAt: begun.lockedAt, now, actorUserId: user.id, byStaff })
    } catch (error) {
      console.error('[today/refresh] background run threw', {
        planId: begun.plan.id,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  })

  return NextResponse.json({ started: true, planId: begun.plan.id }, { status: 202 })
}
