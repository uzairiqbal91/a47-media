/**
 * POST /api/w/[workspaceId]/today/items/[itemId]/slideshow — ENG-1197.
 *
 * A person accepts the morning's offer of a photo slideshow for a carousel story no video fit. It is
 * made once that carousel is approved (at once when it already is), counted toward the day's video
 * cap, and a person approves the finished video.
 *
 * 200 → `{ accepted: true, started, note }`
 * 401 → not signed in · 403 → no access, or may not start paid work · 404 → not on this card
 * 409 → not a carousel, or no slideshow offered for it today
 */
import { NextRequest, NextResponse } from 'next/server'

import { acceptSlideshowOffer } from '@/lib/editorial/morning-slideshow'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { assertCanGenerate } from '@/lib/workspace/mc-capability-gates'
import { resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'

type Params = { params: Promise<{ workspaceId: string; itemId: string }> }

export async function POST(_request: NextRequest, { params }: Params) {
  const { workspaceId, itemId } = await params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const actor = await resolveWorkspaceActor(workspaceId, user.id, undefined, { requireOnboarded: true })
  if (!actor.ok) return workspaceActorErrorResponse(actor)
  const service = await createServiceClient()
  // It starts paid work (a video), so it is a generate permission, never a review-only one.
  const denial = await assertCanGenerate(service, user.id)
  if (denial) return denial

  const outcome = await acceptSlideshowOffer(service, { workspaceId, itemId, actorUserId: user.id })
  if (!outcome.ok) return NextResponse.json({ error: outcome.error }, { status: outcome.status })
  return NextResponse.json({ accepted: true, started: outcome.started, note: outcome.note })
}
