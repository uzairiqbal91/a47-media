import { NextRequest, NextResponse } from 'next/server'

import { deckStillChoices, slidesShowingStill, slidesWithoutPicturePlace } from '@/lib/content/source-video-stills'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'

/**
 * GET /api/content-feed/[id]/video-stills — ENG-1936 step 6: the stills a carousel's video already gave
 * (stored with its run when it was painted), for "Fix slides" to offer as another still for a slide.
 * Reading them costs nothing; the slide is then repainted by POST …/fix-slides with `still`.
 */
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

type Params = { params: Promise<{ id: string }> }

export async function GET(_request: NextRequest, { params }: Params) {
  const { id } = await params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const service = await createServiceClient()
  const { data: piece } = await service.from('content_outputs').select('id, client_workspace_id, run_id, sources').eq('id', id).maybeSingle()
  const row = piece as { client_workspace_id?: string | null; run_id?: string | null; sources?: unknown } | null
  if (!row?.client_workspace_id) return NextResponse.json({ error: 'Carousel not found' }, { status: 404 })
  const actor = await resolveWorkspaceActor(row.client_workspace_id, user.id)
  if (!actor.ok) return workspaceActorErrorResponse(actor)

  const stills = row.run_id ? await deckStillChoices({ serviceClient: service, runId: row.run_id, sources: row.sources }).catch(() => []) : []
  // The slides of the selected version that already show each still: one still, one slide.
  const { data: selected } = stills.length > 0
    ? await service.from('content_render_variants').select('render_metadata').eq('content_output_id', id).eq('is_selected', true).maybeSingle()
    : { data: null }
  const metadata = (selected as { render_metadata?: unknown } | null)?.render_metadata
  return NextResponse.json({
    stills: stills.map((still) => ({ name: still.name, at: still.at, imageUrl: still.imageUrl, usedOn: slidesShowingStill(metadata, still) })),
    // Slides whose design holds no picture: no still is offered for them.
    noPicture: slidesWithoutPicturePlace(metadata),
  })
}
