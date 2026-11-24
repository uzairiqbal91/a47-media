import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'
import { durableDisplayLinks } from '@/lib/storage/durable-display-links'
import { saveCarouselCaption } from '@/lib/content/save-carousel-caption'
import { loadCaptionRules } from '@/lib/mcp/post-it-caption'

export const maxDuration = 30

type RouteParams = { params: Promise<{ id: string }> }

/** Far above any platform's limit; only bounds abuse before the real check. */
const MAX_BODY_CHARS = 20_000

type Access =
  | { denied: Response }
  | { service: Awaited<ReturnType<typeof createServiceClient>>; workspaceId: string; userId: string }

/** The signed-in person, allowed on the piece's own workspace (created_by or staff, never an invited client). */
async function authorize(id: string): Promise<Access> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { denied: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }
  const service = await createServiceClient()
  const externalDenial = await forbidIfExternal(service, user.id)
  if (externalDenial) return { denied: externalDenial }
  const { data, error } = await service.from('content_outputs').select('id, client_workspace_id').eq('id', id).maybeSingle()
  if (error) return { denied: NextResponse.json({ error: 'Could not read this piece. Try again.' }, { status: 503 }) }
  const workspaceId = (data as { client_workspace_id?: string | null } | null)?.client_workspace_id
  if (!data) return { denied: NextResponse.json({ error: 'Content not found' }, { status: 404 }) }
  if (!workspaceId) return { denied: NextResponse.json({ error: 'Editing is only available for workspace content' }, { status: 403 }) }
  const actor = await resolveWorkspaceActor(workspaceId, user.id)
  if (!actor.ok) return { denied: workspaceActorErrorResponse(actor) }
  return { service, workspaceId, userId: user.id }
}

/** GET /api/content-feed/[id]/caption — the brand's caption rules the editor warns with. */
export async function GET(_req: NextRequest, { params }: RouteParams): Promise<Response> {
  const { id } = await params
  const access = await authorize(id)
  if ('denied' in access) return access.denied
  return NextResponse.json({ rules: await loadCaptionRules(access.service, access.workspaceId) })
}

/**
 * POST /api/content-feed/[id]/caption — ENG-2325, save a carousel's (or single graphic's) caption.
 *
 * Body: { caption: string, baseCaption: string } — `baseCaption` is the caption the editor opened with;
 * 409 `caption_changed` (with the caption saved now) when it is no longer the saved one.
 * Auth: resolveWorkspaceActor on the piece's workspace (created_by OR is_staff); external users refused.
 */
export async function POST(req: NextRequest, { params }: RouteParams): Promise<Response> {
  const { id } = await params
  const access = await authorize(id)
  if ('denied' in access) return access.denied

  // ENG-588 — a link copied from the screen is signed; what is saved is the stored pointer.
  const body = durableDisplayLinks(await req.json().catch(() => null)) as { caption?: unknown; baseCaption?: unknown } | null
  const caption = body?.caption
  const baseCaption = body?.baseCaption
  if (typeof caption !== 'string' || typeof baseCaption !== 'string' || caption.length > MAX_BODY_CHARS) {
    return NextResponse.json({ error: 'caption and baseCaption are required' }, { status: 400 })
  }

  let saved: Awaited<ReturnType<typeof saveCarouselCaption>>
  try {
    saved = await saveCarouselCaption(access.service, {
      workspaceId: access.workspaceId,
      contentOutputId: id,
      caption,
      expected: baseCaption,
      actorUserId: access.userId,
    })
  } catch (error) {
    console.error('[content-feed/caption] save failed', { pieceId: id, error: error instanceof Error ? error.message : 'unknown' })
    return NextResponse.json({ error: 'Could not save the caption. Try again.' }, { status: 500 })
  }

  switch (saved.status) {
    case 'saved':
    case 'unchanged':
      return NextResponse.json({ caption: saved.caption, reviewStatus: saved.reviewStatus, disclaimerKept: saved.disclaimerKept, unbackedNumbers: saved.unbackedNumbers })
    case 'refused':
      return NextResponse.json({ error: saved.message, code: 'caption_refused' }, { status: 422 })
    case 'stale':
      return NextResponse.json({ error: 'The caption changed since you opened it. Nothing was saved.', code: 'caption_changed', caption: saved.caption }, { status: 409 })
    case 'locked':
      if (saved.reason === 'regulated_publish') {
        return NextResponse.json({ error: 'This piece has already gone to publishing with its approved words, so its caption can no longer be edited.', code: 'posted' }, { status: 409 })
      }
      if (saved.reason === 'rejected') {
        return NextResponse.json({ error: 'This piece is rejected, so its caption can no longer be edited.', code: 'rejected' }, { status: 409 })
      }
      return NextResponse.json({ error: 'This piece is posted or being posted, so its caption can no longer be edited.', code: 'posted' }, { status: 409 })
    case 'not_current':
      return NextResponse.json({ error: 'This is not the current version of the piece. Reload to see the latest.', code: 'not_current' }, { status: 409 })
    case 'unsupported':
      return NextResponse.json({ error: 'The caption of this kind of piece is edited when you publish.', code: 'unsupported' }, { status: 422 })
    case 'not_found':
      return NextResponse.json({ error: 'Content not found' }, { status: 404 })
    case 'unavailable':
      return NextResponse.json({ error: 'Saving captions is not set up on this server yet.', code: 'unavailable' }, { status: 503 })
  }
}
