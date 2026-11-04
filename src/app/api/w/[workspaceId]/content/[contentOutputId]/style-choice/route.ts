import { NextResponse, after } from 'next/server'

import {
  keepPieceLook,
  loadStyleChoiceScreen,
  STYLE_SWITCH_RENDERS,
  StyleChoiceError,
  switchPieceStyle,
} from '@/lib/brand/style-choice'
import { renderQueuedStyleSwitch } from '@/lib/content/render-style-switch'
import { createClient } from '@/lib/supabase/server'
import { createServiceClient } from '@/lib/supabase/service'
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
 *          Painting runs after the response (`renderQueuedStyleSwitch`). Painted image
 *          carousels only; one switch at a time per piece.
 *   POST { keep: true }
 *          ENG-1893 "Save this look": the look the piece copied from chat joins the brand's
 *          style sets. Nothing is painted or charged. → the screen again.
 *
 * Staff only, after workspace access. An external reviewer is refused.
 */
export const dynamic = 'force-dynamic'

/**
 * The switch is painted in `after()`, inside this function's lifetime. A 6–7 slide painted deck
 * takes about 290 s, so the 300 s default killed it mid-paint (as on the Render route, ENG-711).
 */
export const maxDuration = 600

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
  return { ok: true as const, client: actor.client, workspaceId, userId: user.id }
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
  // The paint is told when this function ends, so its slide plan is sized on what is left.
  const deadlineAt = Date.now() + maxDuration * 1_000
  const { workspaceId, contentOutputId } = await params
  const auth = await authorise(workspaceId)
  if (!auth.ok) return auth.response
  const body = await request.json().catch(() => null) as { setId?: unknown; reason?: unknown; keep?: unknown } | null
  if (body?.keep === true) {
    try {
      return NextResponse.json(await keepPieceLook(auth.client, auth.workspaceId, contentOutputId))
    } catch (error) {
      return failure(error)
    }
  }
  if (!STYLE_SWITCH_RENDERS) {
    return NextResponse.json(
      { error: 'Switching the style set on a made piece is not ready yet: the new version would not be painted.' },
      { status: 409 },
    )
  }
  if (typeof body?.setId !== 'string') {
    return NextResponse.json({ error: 'setId must be "auto" or a style set id' }, { status: 400 })
  }
  try {
    const service = await createServiceClient()
    const result = await switchPieceStyle(service, {
      workspaceId: auth.workspaceId,
      contentOutputId,
      setId: body.setId,
    })
    after(() =>
      renderQueuedStyleSwitch({
        client: service,
        workspaceId: auth.workspaceId,
        contentOutputId,
        variantId: result.variantId,
        actorUserId: auth.userId,
        deadlineAt,
      }).catch((error) => {
        console.error('[style-choice] switch render failed:', error)
      }),
    )
    return NextResponse.json(result)
  } catch (error) {
    return failure(error)
  }
}
