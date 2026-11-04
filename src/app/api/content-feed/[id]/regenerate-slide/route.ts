import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'
import { signDisplayLinks } from '@/lib/storage/sign-display-links'
import { renderHtmlCarouselForRun } from '@/lib/content/render-html-carousel'
import { recordCarouselRenderEvent } from '@/lib/content/carousel-render-events'
import { refreshLessonCheckAfterRender } from '@/lib/learning/lesson-check'
import { assertCanGenerate } from '@/lib/workspace/mc-capability-gates'

export const maxDuration = 300

/**
 * POST /api/content-feed/[id]/regenerate-slide
 *
 * Rebuild the HTML/CSS carousel and return the requested slide. The full set is rendered together
 * so layout, page numbering, theme, and real-image-first asset decisions remain deterministic.
 *
 * Body: { slideIndex: number }. ENG-1849 — it takes no note: the whole deck is drawn again from the same
 * words (a note was once sent here and never used). Painted decks are fixed through `fix-slides`.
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
  // ENG-890 review round 3, finding 9 — the render starts no copy rewrite too close to this route's end.
  const deadlineAt = Date.now() + maxDuration * 1_000

  const body = await req.json().catch(() => ({}))
  const slideIndex = Number(body?.slideIndex)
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
    // External Mission Control users cannot regenerate. Regular creators and staff can.
    {
      const capabilityDenial = await assertCanGenerate(service, user.id)
      if (capabilityDenial) return capabilityDenial
    }
  } else {
    return NextResponse.json({ error: 'Regenerate is only available for workspace content' }, { status: 403 })
  }

  const result = await renderHtmlCarouselForRun(
    co.run_id as string,
    service,
    co.client_workspace_id as string,
    { deadlineAt },
  )
  // ENG-892 — re-check the client's current lesson bans on the copy this render stored. ENG-1010 — this
  // render writes no variant, so the selected variant's picture reading is kept, not re-read.
  await refreshLessonCheckAfterRender(service, { contentOutputId: co.id as string, workspaceId: co.client_workspace_id as string, readDeck: false })
  if (result.qa && result.qaSnapshot) {
    await recordCarouselRenderEvent({
      client: service,
      workspaceId: co.client_workspace_id as string,
      runId: co.run_id as string,
      contentOutputId: co.id as string,
      origin: 'retry_slide',
      generatedAt: result.qaSnapshot.generatedAt,
      qa: result.qa,
    })
  }
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error ?? 'Carousel render failed', qaSnapshot: result.qaSnapshot },
      { status: 422 },
    )
  }
  if (slideIndex >= result.imageUrls.length) {
    return NextResponse.json({ error: 'Slide index out of range' }, { status: 400 })
  }
  // ENG-588 — the new slides go back to the panel as 1-hour signed links (never stored).
  return NextResponse.json(await signDisplayLinks(service, {
    success: true,
    slideIndex,
    url: result.imageUrls[slideIndex],
    imageUrls: result.imageUrls,
    qa: result.qa,
    qaSnapshot: result.qaSnapshot,
  }, { runIds: [co.run_id as string] }))
}
