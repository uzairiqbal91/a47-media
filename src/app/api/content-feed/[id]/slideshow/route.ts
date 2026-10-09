/**
 * ENG-1178 (A9) — make a photo slideshow video from an APPROVED carousel. A person asks (the piece
 * panel's "Make a video slideshow"); the video is made on the reel server route (ffmpeg) and appears
 * in the feed as its own video piece, with the carousel's sources, pending a person's approval.
 */
import { NextResponse } from 'next/server'

import { slidesFromCarousel } from '@/lib/clip-reel/slideshow-slides'
import { dispatchSlideshow } from '@/lib/clip-reel/reel-dispatch'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'
import { resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'

type RouteParams = { params: Promise<{ id: string }> }

export async function POST(_req: Request, { params }: RouteParams) {
  const { id } = await params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const service = await createServiceClient()
  const { data: row } = await service
    .from('content_outputs')
    .select('id, client_workspace_id, review_status, carousel_copy, runs!inner (publisher_id)')
    .eq('id', id)
    .maybeSingle()
  const piece = row as { client_workspace_id: string | null; review_status: string; carousel_copy: unknown; runs: { publisher_id: string } | Array<{ publisher_id: string }> } | null
  if (!piece || !piece.client_workspace_id) return NextResponse.json({ error: 'Content output not found' }, { status: 404 })

  // Workspace access (created_by OR staff), and never an external review-only user: this makes a piece.
  const actor = await resolveWorkspaceActor(piece.client_workspace_id, user.id)
  if (!actor.ok) return workspaceActorErrorResponse(actor)
  const external = await forbidIfExternal(service, user.id)
  if (external) return external

  if (piece.review_status !== 'approved' && piece.review_status !== 'published') {
    return NextResponse.json({ error: 'Only an approved carousel can become a slideshow. Approve it first.' }, { status: 409 })
  }
  const { data: variant } = await service.from('content_render_variants').select('render_metadata').eq('content_output_id', id).eq('is_selected', true).limit(1).maybeSingle()
  if (slidesFromCarousel(piece.carousel_copy, (variant as { render_metadata?: unknown } | null)?.render_metadata).length === 0) {
    return NextResponse.json({ error: 'This carousel has no photos to make a slideshow from.' }, { status: 409 })
  }
  // One slideshow per carousel at a time (a second click, a second tab): reject the first to make another.
  const { data: existing } = await service
    .from('content_outputs')
    .select('id')
    .eq('client_workspace_id', piece.client_workspace_id)
    .eq('content->>slideshow_of', id)
    .neq('review_status', 'rejected')
    .limit(1)
  if ((existing ?? []).length > 0) {
    return NextResponse.json({ error: 'This carousel already has a slideshow video in the feed. Reject it there to make another.' }, { status: 409 })
  }
  const owner = Array.isArray(piece.runs) ? piece.runs[0]?.publisher_id : piece.runs?.publisher_id
  if (!owner) return NextResponse.json({ error: 'The carousel\'s owner could not be read.' }, { status: 409 })

  const handed = await dispatchSlideshow(id, piece.client_workspace_id, owner).catch(() => ({ started: [], failed: [id] }))
  if (handed.started.length === 0) return NextResponse.json({ error: 'The slideshow could not be started. Try again.' }, { status: 502 })
  return NextResponse.json({ started: true, message: 'Making the slideshow. It appears in the feed as a video in about a minute.' }, { status: 202 })
}
