import { NextRequest, NextResponse } from 'next/server'
import { resolveChatPreferenceActor } from '@/lib/chat-preferences/actor'
import { removeChatPreference, restoreChatPreference } from '@/lib/chat-preferences/store'
import { reviewStatusAfterUndo } from '@/lib/chat-preferences/review'
import type { HabitReviewStatus } from '@/lib/chat-preferences/types'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'

type Params = { params: Promise<{ workspaceId: string; id: string }> }

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

async function authorizedWriter(workspaceId: string) {
  const actor = await resolveChatPreferenceActor(workspaceId)
  if (!actor.ok) return actor
  // Removing a habit changes how the agent works. An external reviewer may look, not edit.
  const externalDenial = await forbidIfExternal(actor.session.client, actor.session.actorUserId)
  if (externalDenial) return { ok: false as const, response: externalDenial }
  return actor
}

/**
 * DELETE /api/clients/[workspaceId]/chat-preferences/[id]
 * Soft-removes the habit (`removed_at`) for this workspace only.
 */
export async function DELETE(_req: NextRequest, { params }: Params) {
  const { workspaceId, id: preferenceId } = await params

  if (!UUID_RE.test(preferenceId)) {
    return NextResponse.json({ error: 'Invalid preference id' }, { status: 400 })
  }

  const actor = await authorizedWriter(workspaceId)
  if (!actor.ok) return actor.response

  const result = await removeChatPreference(actor.session.client, {
    workspaceId: actor.session.workspaceId,
    preferenceId,
    actorUserId: actor.session.actorUserId,
  })
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 400 })
  }

  return NextResponse.json({ ok: true })
}

/**
 * PATCH /api/clients/[workspaceId]/chat-preferences/[id]
 * Clears `removed_at` when Undo wins a race with the remove request.
 */
export async function PATCH(_req: NextRequest, { params }: Params) {
  const { workspaceId, id: preferenceId } = await params

  if (!UUID_RE.test(preferenceId)) {
    return NextResponse.json({ error: 'Invalid preference id' }, { status: 400 })
  }

  const actor = await authorizedWriter(workspaceId)
  if (!actor.ok) return actor.response

  let previous: HabitReviewStatus | null = null
  try {
    const body = await _req.json()
    if (body && typeof body === 'object' && body.review_status === 'pending') previous = 'pending'
    else if (body && typeof body === 'object' && body.review_status === 'kept') previous = 'kept'
  } catch {
    previous = null
  }
  const result = await restoreChatPreference(actor.session.client, {
    workspaceId: actor.session.workspaceId,
    preferenceId,
    reviewStatus: reviewStatusAfterUndo(previous),
  })
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 400 })
  }

  return NextResponse.json({ ok: true })
}
