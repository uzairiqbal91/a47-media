import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'
import {
  loadNativeGraphicContext,
  renderNativeSlide,
  saveNativeSlideUrls,
} from '@/lib/content/render-native-graphic'
import { onContentEdited } from '@/lib/compliance/gate'

export const maxDuration = 120

/**
 * POST /api/content-feed/[id]/regenerate-slide
 *
 * Re-generate ONE native carousel slide, optionally steered by operator feedback on what to fix.
 * Renders just that slide (Seedream + brand refs + text overlay), then updates the slide's aligned
 * `carousel_copy.slides[i].content.image_url` and the compacted `generated_image_urls`.
 *
 * Body: { slideIndex: number, feedback?: string }
 * Auth: resolveWorkspaceActor on the content's workspace (created_by OR is_staff).
 */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = await req.json().catch(() => ({}))
  const slideIndex = Number(body?.slideIndex)
  const feedback = typeof body?.feedback === 'string' ? body.feedback.slice(0, 500) : undefined
  if (!Number.isInteger(slideIndex) || slideIndex < 0) {
    return NextResponse.json({ error: 'slideIndex must be a non-negative integer' }, { status: 400 })
  }

  const service = await createServiceClient()
  const { data: co } = await service
    .from('content_outputs')
    .select('id, run_id, client_workspace_id')
    .eq('id', id)
    .single()
  if (!co) return NextResponse.json({ error: 'Content not found' }, { status: 404 })

  if (co.client_workspace_id) {
    const actor = await resolveWorkspaceActor(co.client_workspace_id as string, user.id)
    if (!actor.ok) return workspaceActorErrorResponse(actor)
  } else {
    return NextResponse.json({ error: 'Regenerate is only available for workspace content' }, { status: 403 })
  }

  // Pin the render to the workspace we just authorized on the content_output — the run's own
  // client_workspace_id is client-writable and must never redirect the render to another tenant.
  const ctx = await loadNativeGraphicContext(
    co.run_id as string,
    service,
    co.client_workspace_id as string,
  )
  if (!ctx) return NextResponse.json({ error: 'This piece has no native slides to regenerate' }, { status: 400 })
  if (slideIndex >= ctx.slides.length) {
    return NextResponse.json({ error: 'Slide index out of range' }, { status: 400 })
  }

  const url = await renderNativeSlide({
    runId: co.run_id as string,
    slideIndex,
    total: ctx.slides.length,
    slide: ctx.slides[slideIndex],
    ctx,
    serviceClient: service,
    feedback,
  })
  if (!url) return NextResponse.json({ error: 'Regeneration failed — please try again' }, { status: 502 })

  // Rebuild the aligned URL array from each slide's stored image_url, then replace this one.
  const urls = ctx.slides.map((s) => (s.content?.image_url as string | undefined) || '')
  urls[slideIndex] = url
  await saveNativeSlideUrls(co.id, ctx.carouselCopy, urls, service)

  // A regenerate is an edit — void any prior approval + re-queue (fires only if approved/regulated).
  try {
    await onContentEdited(service, co.id, null)
  } catch (e) {
    console.error('[regenerate-slide] onContentEdited failed:', (e as Error).message)
  }

  return NextResponse.json({ success: true, slideIndex, url })
}
