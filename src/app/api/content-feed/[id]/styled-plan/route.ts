/**
 * ENG-1270 (V6) — a person approves or turns down a style-matched video's PLAN (ENG-1264).
 * POST { action: 'approve' | 'reject' } on the plan's draft piece. Approving starts the make step
 * (a few minutes); turning it down refunds the hold. Only a signed-in person with access to the
 * workspace, never an external review-only user and never the agent (it has no session here).
 */
import { NextResponse } from 'next/server'
import { z } from 'zod'

import { dispatchStyledVideo } from '@/lib/clip-reel/reel-dispatch'
import { approveStyledPlan, rejectStyledPlan } from '@/lib/clip-reel/styled-video-maker'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'
import { resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'

type RouteParams = { params: Promise<{ id: string }> }

const bodySchema = z.object({ action: z.enum(['approve', 'reject']) })

export async function POST(req: Request, { params }: RouteParams) {
  const { id } = await params
  const body = bodySchema.safeParse(await req.json().catch(() => null))
  if (!body.success) return NextResponse.json({ error: 'Say approve or reject.' }, { status: 400 })

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const service = await createServiceClient()
  const { data: piece } = await service.from('content_outputs').select('client_workspace_id').eq('id', id).maybeSingle()
  const workspaceId = (piece as { client_workspace_id?: string | null } | null)?.client_workspace_id
  if (!workspaceId) return NextResponse.json({ error: 'Content output not found' }, { status: 404 })
  // Workspace access (created_by OR staff), and never an external review-only user: this spends money.
  const actor = await resolveWorkspaceActor(workspaceId, user.id)
  if (!actor.ok) return workspaceActorErrorResponse(actor)
  const external = await forbidIfExternal(service, user.id)
  if (external) return external

  const decided = body.data.action === 'approve'
    ? await approveStyledPlan(service, { pieceId: id, workspaceId, actorUserId: user.id, dispatchMake: (reelId) => dispatchStyledVideo(reelId, 'make') })
    : await rejectStyledPlan(service, { pieceId: id, workspaceId })
  if (!decided.ok) return NextResponse.json({ error: decided.error }, { status: decided.status })
  return NextResponse.json({ ok: true, message: decided.message }, { status: body.data.action === 'approve' ? 202 : 200 })
}
