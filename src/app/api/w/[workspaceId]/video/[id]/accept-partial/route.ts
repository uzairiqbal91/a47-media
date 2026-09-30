/**
 * POST /api/w/[workspaceId]/video/[id]/accept-partial — U9 (R11/R12)
 *
 * Accept a held PARTIAL multi-scene video (≥1 failed scene) and stitch it from the completed scenes,
 * dropping the failed ones for good — or, with `{ "action": "retry_stitch" }`, re-dispatch a stitch
 * that previously failed (U8's recovery returns such items to `rendered` with a retryable stage).
 *
 * All race rules live in the `acceptPartialAndStitch` chokepoint (advisory lock, in-lock
 * re-verification, provenance stamp, CAS `rendered → stitching`); this route is auth + argument
 * mapping only, mirroring approve-render's shape: canonical owner-OR-staff gate with
 * `requireOnboarded` (stitching is downstream of paid generation and must not be drivable for a
 * not-onboarded workspace), attribution to the authenticated human.
 */
import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'
import { acceptPartialAndStitch, type AcceptPartialMode } from '@/lib/agent/video/accept-partial'

type RouteParams = { params: Promise<{ workspaceId: string; id: string }> }

export async function POST(req: NextRequest, { params }: RouteParams) {
  const { workspaceId, id } = await params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const actor = await resolveWorkspaceActor(workspaceId, user.id, undefined, { requireOnboarded: true })
  if (!actor.ok) return workspaceActorErrorResponse(actor)

  // External Mission Control users are blocked. Regular creators and staff can.
  {
    const capabilityDenial = await forbidIfExternal(await createServiceClient(), user.id)
    if (capabilityDenial) return capabilityDenial
  }

  // Review F5 — an unknown action must never fall through to the destructive default: only the two
  // exact values proceed (a missing action means the plain accept the button sends).
  const body = (await req.json().catch(() => ({}))) as { action?: unknown }
  const action = body.action ?? 'accept_partial'
  if (action !== 'accept_partial' && action !== 'retry_stitch') {
    return NextResponse.json(
      { error: 'action must be "accept_partial" or "retry_stitch"' },
      { status: 400 },
    )
  }
  const mode: AcceptPartialMode = action

  const result = await acceptPartialAndStitch({
    serviceClient: actor.client,
    workspaceId,
    contentOutputId: id,
    actor: { userId: actor.actorUserId, via: 'route' },
    mode,
  })

  if (!result.ok) {
    return NextResponse.json({ error: result.reason }, { status: result.status })
  }

  return NextResponse.json({
    success: true,
    alreadyStitching: result.alreadyStitching ?? false,
    droppedScenes: result.droppedIndexes.length,
    stitchedScenes: result.completedCount,
    message: result.alreadyStitching
      ? 'Already stitching.'
      : mode === 'retry_stitch'
        ? 'Stitch restarted — the combined video will appear when it completes.'
        : `Accepted — stitching ${result.completedCount} completed scene${result.completedCount === 1 ? '' : 's'}; ${result.droppedIndexes.length} failed scene${result.droppedIndexes.length === 1 ? '' : 's'} dropped for good.`,
  })
}
