import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { isCarouselRenderMethod } from '@/lib/content/carousel-render-variants'
import { renderCarouselVariantsForRun } from '@/lib/content/render-carousel-variants'
import { recordCarouselRenderEvent } from '@/lib/content/carousel-render-events'
import { resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'
import {
  DEFAULT_CAROUSEL_AI_IMAGE_MODEL,
  DEFAULT_CAROUSEL_AI_REFERENCE_MODE,
  DEFAULT_RAW_CAROUSEL_AI_IMAGE_MODEL,
  isCarouselAiReferenceMode,
  resolveCarouselAiImageModel,
} from '@/lib/content/carousel-ai-models'
import {
  DEFAULT_CAROUSEL_TYPOGRAPHY_MODE,
  isCarouselTypographyMode,
} from '@/lib/content/carousel-typography-mode'
import { DEFAULT_CAROUSEL_RENDER_METHOD, GRAPHIC_SPEC_NAME, readFormatIntent } from '@/lib/content/format-intent'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'
import { signDisplayLinks } from '@/lib/storage/sign-display-links'

/**
 * ENG-690 stopgap, raised from 300 on 2026-09-16. The manual button does everything in one request
 * — load context, resolve a source image per slide (Seedream for the unmatched ones), then paint —
 * and for a 6–7 slide deck the pre-paint work alone takes 2½–3 minutes, so at 300 the painting
 * was killed with the variant left `rendering` forever (measured: 286 s to finish an ENG-711
 * verification; 300 s exactly, twice, for ENG-712's). Vercel Pro allows 800 on Fluid Compute. The
 * per-slide provider budgets in `carousel-ai-models.ts` stay sized for a 240 s painting window;
 * the extra room is for the setup. The real fix — queue the variant and paint in the background —
 * is ENG-690.
 */
export const maxDuration = 600

/** The joined `runs.format_specs.spec_name`, whatever shape PostgREST returns the embed in. */
function specNameOf(runs: unknown): string | null {
  const run = Array.isArray(runs) ? runs[0] : runs
  const spec = (run as { format_specs?: unknown } | null)?.format_specs
  const one = Array.isArray(spec) ? spec[0] : spec
  const name = (one as { spec_name?: unknown } | null)?.spec_name
  return typeof name === 'string' ? name : null
}

function runMetadataOf(runs: unknown): unknown {
  const run = Array.isArray(runs) ? runs[0] : runs
  return (run as { metadata?: unknown } | null)?.metadata
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  // ENG-616 — the render is told when this route ends, so its AI slide plan is sized on what is
  // left rather than on a window measured from a start it never saw.
  const deadlineAt = Date.now() + maxDuration * 1_000
  const { id } = await params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const service = await createServiceClient()
  const { data: contentOutput } = await service
    .from('content_outputs')
    .select('id, run_id, client_workspace_id, runs!inner ( metadata, format_specs!runs_format_spec_id_fkey ( spec_name ) )')
    .eq('id', id)
    .single()
  if (!contentOutput) return NextResponse.json({ error: 'Content not found' }, { status: 404 })
  // ENG-708 — a Graphic is always the AI-painted picture: the layered (HTML) method and the
  // typography modes describe carousel slide copy it does not have. The panel's pickers are
  // ignored for it rather than honoured into a shape the format cannot take.
  const isGraphic = specNameOf(contentOutput.runs) === GRAPHIC_SPEC_NAME
  const runMetadata = runMetadataOf(contentOutput.runs)
  if (!contentOutput.client_workspace_id) {
    return NextResponse.json({ error: 'Rendering is only available for workspace content' }, { status: 403 })
  }

  const actor = await resolveWorkspaceActor(contentOutput.client_workspace_id as string, user.id)
  if (!actor.ok) return workspaceActorErrorResponse(actor)
  const externalDenial = await forbidIfExternal(actor.client, user.id)
  if (externalDenial) return externalDenial

  const body = await request.json().catch(() => ({})) as {
    method?: unknown
    imageModel?: unknown
    typographyMode?: unknown
    referenceMode?: unknown
    layout?: unknown
  }
  // ENG-757 — an omitted method follows the run's own intent (a real-photos deck re-renders on the
  // layered path), not the global default; an explicit method still wins.
  const method = !isGraphic && isCarouselRenderMethod(body.method)
    ? body.method
    : (readFormatIntent(runMetadata)?.carouselRenderMethod ?? DEFAULT_CAROUSEL_RENDER_METHOD)
  const askedImageModel = resolveCarouselAiImageModel(body.imageModel)
  if (body.imageModel !== undefined && !askedImageModel) {
    return NextResponse.json({ error: 'Invalid carousel image model' }, { status: 400 })
  }
  if (body.referenceMode !== undefined && !isCarouselAiReferenceMode(body.referenceMode)) {
    return NextResponse.json({ error: 'Invalid carousel reference mode' }, { status: 400 })
  }
  const referenceMode = isCarouselAiReferenceMode(body.referenceMode)
    ? body.referenceMode
    : DEFAULT_CAROUSEL_AI_REFERENCE_MODE
  const imageModel = askedImageModel
    ?? (referenceMode === 'raw'
      ? DEFAULT_RAW_CAROUSEL_AI_IMAGE_MODEL
      : DEFAULT_CAROUSEL_AI_IMAGE_MODEL)
  if (body.typographyMode !== undefined && !isCarouselTypographyMode(body.typographyMode)) {
    return NextResponse.json({ error: 'Invalid carousel typography mode' }, { status: 400 })
  }
  const typographyMode = !isGraphic && isCarouselTypographyMode(body.typographyMode)
    ? body.typographyMode
    : DEFAULT_CAROUSEL_TYPOGRAPHY_MODE

  // ENG-2229 — the deck layout, asked for by name while it is tried on staging (PR 2 makes it the default).
  if (body.layout !== undefined && body.layout !== 'deck' && body.layout !== 'painted') {
    return NextResponse.json({ error: 'Invalid carousel layout' }, { status: 400 })
  }
  const layout = body.layout === 'deck' && !isGraphic ? 'deck' as const : undefined

  try {
    const result = await renderCarouselVariantsForRun({
      runId: contentOutput.run_id as string,
      client: service,
      method,
      expectedWorkspaceId: contentOutput.client_workspace_id as string,
      actorUserId: user.id,
      imageModel,
      typographyMode,
      referenceMode,
      deadlineAt,
      ...(layout ? { layout } : {}),
    })
    if (result.qa && result.qaSnapshot) {
      const generatedAt = typeof result.qaSnapshot.generatedAt === 'string'
        ? result.qaSnapshot.generatedAt
        : new Date().toISOString()
      await recordCarouselRenderEvent({
        client: service,
        workspaceId: contentOutput.client_workspace_id as string,
        runId: contentOutput.run_id as string,
        contentOutputId: contentOutput.id as string,
        origin: 'render_all',
        generatedAt,
        qa: result.qa,
      })
    }
    if (!result.ok) {
      return NextResponse.json(
        await signDisplayLinks(service, { ...result, error: result.error ?? 'Carousel render failed' }, { runIds: [contentOutput.run_id as string] }),
        { status: 422 },
      )
    }
    // ENG-588 — the render's slides as 1-hour signed links (never stored).
    return NextResponse.json(await signDisplayLinks(service, { success: true, ...result }, { runIds: [contentOutput.run_id as string] }))
  } catch (error) {
    console.error('[render-carousel] failed:', error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Carousel render failed' },
      { status: 500 },
    )
  }
}
