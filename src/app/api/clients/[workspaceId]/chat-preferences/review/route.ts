import { NextRequest, NextResponse } from 'next/server'
import { resolveChatPreferenceActor } from '@/lib/chat-preferences/actor'
import { markHabitReviewPrompt } from '@/lib/chat-preferences/consolidate'
import { applyUnansweredHabitReview, keepChatPreferences } from '@/lib/chat-preferences/store'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'

type Params = { params: Promise<{ workspaceId: string }> }

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

type ReviewAction = 'keep' | 'keep_all' | 'answer' | 'dismiss'

function parseAction(value: unknown): ReviewAction | null {
  switch (value) {
    case 'keep':
    case 'keep_all':
    case 'answer':
    case 'dismiss':
      return value
    default:
      return null
  }
}

function parseIds(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > 100) return null
  const ids: string[] = []
  for (const item of value) {
    if (typeof item !== 'string' || !UUID_RE.test(item)) return null
    ids.push(item)
  }
  return ids
}

/**
 * POST /api/clients/[workspaceId]/chat-preferences/review
 *
 * Keep pending habits, or answer / dismiss the 24 hour card. Remove stays on
 * the existing undoable DELETE.
 */
export async function POST(req: NextRequest, { params }: Params) {
  const { workspaceId } = await params
  const actor = await resolveChatPreferenceActor(workspaceId)
  if (!actor.ok) return actor.response
  const externalDenial = await forbidIfExternal(actor.session.client, actor.session.actorUserId)
  if (externalDenial) return externalDenial

  let body: { action?: unknown; ids?: unknown; run_id?: unknown }
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid review request' }, { status: 400 })
  }
  const action = parseAction(body?.action)
  if (!action) return NextResponse.json({ error: 'Invalid review request' }, { status: 400 })

  const client = actor.session.client
  const resolvedWorkspaceId = actor.session.workspaceId

  switch (action) {
    case 'keep': {
      const ids = parseIds(body.ids)
      if (!ids) return NextResponse.json({ error: 'Invalid habit id' }, { status: 400 })
      const result = await keepChatPreferences(client, {
        workspaceId: resolvedWorkspaceId,
        actorUserId: actor.session.actorUserId,
        ids,
      })
      if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 })
      return NextResponse.json({ ok: true, ids: result.ids })
    }
    case 'keep_all': {
      const result = await keepChatPreferences(client, {
        workspaceId: resolvedWorkspaceId,
        actorUserId: actor.session.actorUserId,
      })
      if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 })
      return NextResponse.json({ ok: true, ids: result.ids })
    }
    case 'answer':
    case 'dismiss': {
      if (typeof body.run_id !== 'string' || !UUID_RE.test(body.run_id)) {
        return NextResponse.json({ error: 'Invalid learning run' }, { status: 400 })
      }
      try {
        await applyUnansweredHabitReview(client, resolvedWorkspaceId)
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Failed to apply the review default'
        console.error('[chat-preferences] review default error:', message)
      }
      const marked = await markHabitReviewPrompt(client, {
        workspaceId: resolvedWorkspaceId,
        runId: body.run_id,
        action,
      })
      if (!marked.ok) return NextResponse.json({ error: marked.error }, { status: 400 })
      return NextResponse.json({ ok: true })
    }
    default: {
      const _exhaustive: never = action
      return NextResponse.json({ error: `Invalid review request: ${String(_exhaustive)}` }, { status: 400 })
    }
  }
}
