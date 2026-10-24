import { NextResponse } from 'next/server'

import {
  loadStyleChoiceScreen,
  StyleChoiceError,
  switchPieceStyle,
} from '@/lib/brand/style-choice'
import { createClient } from '@/lib/supabase/server'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'
import {
  isStaffActor,
  resolveWorkspaceActor,
  workspaceActorErrorResponse,
} from '@/lib/workspace/resolve-workspace-actor'

/**
 * ENG-1547 — the "Using: set — why" data, and the switch.
 *
 *   GET  → { choice, sets, switchesUsed, switchCap }
 *          `sets[0]` is always "Auto (recommended)".
 *   POST { setId: "auto" | "<style set id>" }
 *          Opens a new version and keeps the previous one. The reason is written here;
 *          a reason in the body is ignored. The set id is checked against this brand.
 *
 * Staff only, after workspace access. An external reviewer is refused. This does not paint.
 */
export const dynamic = 'force-dynamic'

type Params = { params: Promise<{ workspaceId: string; contentOutputId: string }> }

async function authorise(workspaceId: string) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { ok: false as const, response: NextResponse.json({ error: 'Not authenticated' }, { status: 401 }) }
  const actor = await resolveWorkspaceActor(workspaceId, user.id)
  if (!actor.ok) return { ok: false as const, response: workspaceActorErrorResponse(actor) }
  const external = await forbidIfExternal(actor.client, user.id)
  if (external) return { ok: false as const, response: external }
  if (!(await isStaffActor(actor.client, user.id))) {
    return {
      ok: false as const,
      response: NextResponse.json({ error: 'Only A47 staff can change the style set on a piece' }, { status: 403 }),
    }
  }
  return { ok: true as const, client: actor.client, workspaceId }
}

function failure(error: unknown): Response {
  if (error instanceof StyleChoiceError) return NextResponse.json({ error: error.message }, { status: error.status })
  console.error('[style-choice] failed:', error)
  return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
}

export async function GET(_request: Request, { params }: Params) {
  const { workspaceId, contentOutputId } = await params
  const auth = await authorise(workspaceId)
  if (!auth.ok) return auth.response
  try {
    return NextResponse.json(await loadStyleChoiceScreen(auth.client, auth.workspaceId, contentOutputId))
  } catch (error) {
    return failure(error)
  }
}

export async function POST(request: Request, { params }: Params) {
  const { workspaceId, contentOutputId } = await params
  const auth = await authorise(workspaceId)
  if (!auth.ok) return auth.response
  const body = await request.json().catch(() => null) as { setId?: unknown; reason?: unknown } | null
  if (typeof body?.setId !== 'string') {
    return NextResponse.json({ error: 'setId must be "auto" or a style set id' }, { status: 400 })
  }
  try {
    const result = await switchPieceStyle(auth.client, {
      workspaceId: auth.workspaceId,
      contentOutputId,
      setId: body.setId,
    })
    return NextResponse.json(result)
  } catch (error) {
    return failure(error)
  }
}
