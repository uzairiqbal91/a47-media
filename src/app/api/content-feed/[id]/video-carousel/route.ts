/**
 * ENG-1179 (A8) — put a reel in front of an APPROVED carousel as slide 1 (cut to 4:5). GET lists the
 * workspace's recent reels to choose from; POST { reelId } starts the cut on the reel server route
 * (ffmpeg). The video carousel appears in the feed as its own piece, pending a person's approval.
 */
import { NextResponse } from 'next/server'
import { z } from 'zod'

import { dispatchVideoCarousel } from '@/lib/clip-reel/reel-dispatch'
import { listVideoCarouselReels, videoCarouselRefusal } from '@/lib/clip-reel/video-carousel'
import { signContentVideoUrls, signedOr } from '@/lib/storage/sign-ai-video-urls'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'
import { resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'

type RouteParams = { params: Promise<{ id: string }> }

const bodySchema = z.object({ reelId: z.string().uuid() })

type CarouselRow = { client_workspace_id: string | null; review_status: string; generated_image_urls: string[] | null; content: unknown; runs: { publisher_id: string } | Array<{ publisher_id: string }> }

/** The signed-in person, the carousel, and their right to make a piece in its workspace. */
async function authorize(id: string) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) } as const
  const service = await createServiceClient()
  const { data: row } = await service
    .from('content_outputs')
    .select('id, client_workspace_id, review_status, generated_image_urls, content, runs!inner (publisher_id)')
    .eq('id', id)
    .maybeSingle()
  const carousel = row as CarouselRow | null
  if (!carousel || !carousel.client_workspace_id) return { error: NextResponse.json({ error: 'Content output not found' }, { status: 404 }) } as const
  // Workspace access (created_by OR staff), and never an external review-only user: this makes a piece.
  const actor = await resolveWorkspaceActor(carousel.client_workspace_id, user.id)
  if (!actor.ok) return { error: workspaceActorErrorResponse(actor) } as const
  const external = await forbidIfExternal(service, user.id)
  if (external) return { error: external } as const
  return { service, carousel, workspaceId: carousel.client_workspace_id } as const
}

export async function GET(_req: Request, { params }: RouteParams) {
  const { id } = await params
  const auth = await authorize(id)
  if ('error' in auth) return auth.error
  const refusal = videoCarouselRefusal(auth.carousel)
  if (refusal) return NextResponse.json({ refusal, reels: [] })
  const reels = await listVideoCarouselReels(auth.service, auth.workspaceId)
  // The posters live in the private video bucket: signed for this (checked) viewer, never stored.
  const signed = await signContentVideoUrls(auth.service, reels.map((reel) => ({ url: reel.thumbnailUrl, outputId: reel.id, runId: reel.runId })))
  return NextResponse.json({ refusal: null, reels: reels.map(({ runId: _runId, ...reel }) => ({ ...reel, thumbnailUrl: signedOr(signed, reel.thumbnailUrl) })) })
}

export async function POST(req: Request, { params }: RouteParams) {
  const { id } = await params
  const body = bodySchema.safeParse(await req.json().catch(() => null))
  if (!body.success) return NextResponse.json({ error: 'Choose a reel.' }, { status: 400 })
  const auth = await authorize(id)
  if ('error' in auth) return auth.error
  const { service, carousel, workspaceId } = auth

  const refusal = videoCarouselRefusal(carousel)
  if (refusal) return NextResponse.json({ error: refusal }, { status: 409 })
  // The reel must be one of this workspace's finished reels (the list the person chose from).
  const reels = await listVideoCarouselReels(service, workspaceId)
  if (!reels.some((reel) => reel.id === body.data.reelId)) {
    return NextResponse.json({ error: 'That reel is not one of this workspace\'s recent finished reels.' }, { status: 409 })
  }
  // One video carousel per carousel at a time (a second click, a second tab): reject it to make another.
  const { data: existing } = await service
    .from('content_outputs')
    .select('id')
    .eq('client_workspace_id', workspaceId)
    .eq('content->>video_carousel_of', id)
    .neq('review_status', 'rejected')
    .limit(1)
  if ((existing ?? []).length > 0) {
    return NextResponse.json({ error: 'This carousel already has a video carousel in the feed. Reject it there to make another.' }, { status: 409 })
  }
  const owner = Array.isArray(carousel.runs) ? carousel.runs[0]?.publisher_id : carousel.runs?.publisher_id
  if (!owner) return NextResponse.json({ error: 'The carousel\'s owner could not be read.' }, { status: 409 })

  const handed = await dispatchVideoCarousel(id, body.data.reelId, workspaceId, owner).catch(() => ({ started: [], failed: [id] }))
  if (handed.started.length === 0) return NextResponse.json({ error: 'The video carousel could not be started. Try again.' }, { status: 502 })
  return NextResponse.json({ started: true, message: 'Making the video carousel. It appears in the feed in about a minute.' }, { status: 202 })
}
