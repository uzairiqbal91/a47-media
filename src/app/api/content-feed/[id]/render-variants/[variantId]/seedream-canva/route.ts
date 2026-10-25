import { randomUUID } from 'node:crypto'
import { NextResponse } from 'next/server'
import { start } from 'workflow/api'
import { z } from 'zod'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { signDisplayLinks } from '@/lib/storage/sign-display-links'
import { resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'
import { assertCanGenerate } from '@/lib/workspace/mc-capability-gates'
import {
  mapCarouselRenderVariant,
  updateCarouselRenderVariantMetadataIf,
  type CarouselRenderVariant,
} from '@/lib/content/carousel-render-variants'
import {
  publicSeedreamCanvaSlide,
  readSeedreamCanvaState,
  SEEDREAM_CANVA_METADATA_KEY,
  SEEDREAM_CANVA_UNEXPECTED_MESSAGE,
  SEEDREAM_CANVA_UNPROCESSABLE_MESSAGE,
  seedreamCanvaSlideIsActive,
  seedreamCanvaSlideIsOverdue,
  withSeedreamCanvaSlide,
  type SeedreamCanvaSlide,
  type SeedreamCanvaState,
} from '@/lib/content/carousel-seedream-canva'
import { carouselEditableExportPreparationEnabled } from '@/lib/content/carousel-editable-export-flag'
import {
  continueSeedreamCanvaSlide,
  startSeedreamCanvaSlide,
  type SeedreamCanvaSlideAction,
} from '@/lib/content/run-seedream-canva-slide'
import { seedreamCanvaSlideWorkflow } from '@/workflows/seedream-canva-slide'

export const maxDuration = 120

const bodySchema = z.strictObject({
  action: z.enum(['prepare', 'fix', 'regenerate', 'approve_fix', 'reject_fix', 'continue_anyway', 'scan']),
  positions: z.array(z.number().int().positive()).max(30).optional(),
})
type Action = z.infer<typeof bodySchema>['action']

async function loadRequestContext(params: Promise<{ id: string; variantId: string }>) {
  const { id, variantId } = await params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }

  const service = await createServiceClient()
  const { data: output } = await service
    .from('content_outputs')
    .select('id, client_workspace_id')
    .eq('id', id)
    .single()
  if (!output?.client_workspace_id) {
    return { response: NextResponse.json({ error: 'Content not found' }, { status: 404 }) }
  }
  const actor = await resolveWorkspaceActor(String(output.client_workspace_id), user.id)
  if (!actor.ok) return { response: workspaceActorErrorResponse(actor) }

  // External Mission Control users cannot prepare a Seedream Canva export. Regular creators and staff can.
  {
    const capabilityDenial = await assertCanGenerate(service, user.id)
    if (capabilityDenial) return { response: capabilityDenial }
  }

  const { data: row } = await service
    .from('content_render_variants')
    .select('*')
    .eq('id', variantId)
    .eq('content_output_id', id)
    .eq('client_workspace_id', output.client_workspace_id)
    .eq('is_selected', true)
    .single()
  if (!row) return { response: NextResponse.json({ error: 'Selected render variant not found' }, { status: 404 }) }
  const variant = mapCarouselRenderVariant(row as Record<string, unknown>)
  if (!carouselEditableExportPreparationEnabled(variant.clientWorkspaceId)) {
    return { response: NextResponse.json({ error: 'Editable AI-reference preparation is not enabled for this workspace.' }, { status: 404 }) }
  }
  if (variant.method !== 'ai_reference') {
    return { response: NextResponse.json({ error: 'Layered variants are already editable.' }, { status: 409 }) }
  }
  if (!['pass', 'needs_review'].includes(variant.status) || variant.imageUrls.length === 0) {
    return { response: NextResponse.json({ error: 'Selected render variant is not ready' }, { status: 422 }) }
  }
  return { service, variant, userId: user.id }
}

/**
 * ENG-588 — the slide pictures (source, the pending and approved fix) go out as 1-hour signed links, after
 * the access check, for objects in this carousel's own run (a fix is saved there too). The stored
 * metadata keeps the stored links.
 */
async function responseFor(service: SupabaseClient, variant: CarouselRenderVariant, status = 200) {
  const now = Date.now()
  const slides = readSeedreamCanvaState(variant.renderMetadata).slides.map((slide) => publicSeedreamCanvaSlide(slide, now))
  return NextResponse.json({
    slideCount: variant.imageUrls.length,
    slides: await signDisplayLinks(service, slides, { runIds: [variant.runId] }),
  }, { status })
}

/**
 * The next state for one slide when the operator presses a button, plus the background job to
 * start. `null` means the button does not apply to the slide's current state.
 */
function transition(params: {
  action: Action
  position: number
  sourceImageUrl: string
  current: SeedreamCanvaSlide | undefined
  runToken: string
  now: string
  publisherId: string
}): { slide: SeedreamCanvaSlide; job: SeedreamCanvaSlideAction | null } | null {
  const { action, current, position, runToken, now } = params
  // A run that is far past its normal time may be started again; a newer run token makes the old one's result drop.
  const overdue = seedreamCanvaSlideIsOverdue(current)
  if (seedreamCanvaSlideIsActive(current) && !overdue) return null
  // Seedream may already have done (and charged for) this work; only a person reconciling it may clear it.
  if (current?.status === 'provider_unknown' && action !== 'scan') return null
  const base: SeedreamCanvaSlide = {
    position,
    runToken,
    updatedAt: now,
    sourceImageUrl: params.sourceImageUrl,
    publisherId: params.publisherId,
    rejectedEditJobIds: current?.rejectedEditJobIds,
    status: 'checking',
  }
  const carried = current
    ? {
        copyrightFlags: current.copyrightFlags,
        copyrightOverride: current.copyrightOverride,
        approvedFix: current.approvedFix,
      }
    : {}
  switch (action) {
    case 'prepare':
      return {
        slide: { ...base, ...carried, status: carried.approvedFix || carried.copyrightOverride ? 'layering' : 'checking' },
        job: 'prepare',
      }
    case 'continue_anyway':
      if (current?.status !== 'flagged') return null
      return { slide: { ...base, ...carried, copyrightOverride: true, status: 'layering' }, job: 'prepare' }
    case 'fix':
      if (
        current?.status !== 'flagged' && current?.status !== 'blocked' && current?.status !== 'failed'
        && !(overdue && current?.status === 'fixing' && current.fixReason !== 'unprocessable')
      ) return null
      return { slide: { ...base, copyrightFlags: current.copyrightFlags, status: 'fixing', fixReason: 'copyright' }, job: 'fix' }
    case 'regenerate':
      if (
        !(current?.status === 'failed' && current.errorKind === 'seedream_unprocessable')
        && !(overdue && current?.status === 'fixing' && current.fixReason === 'unprocessable')
      ) return null
      return { slide: { ...base, copyrightFlags: current.copyrightFlags, status: 'fixing', fixReason: 'unprocessable' }, job: 'regenerate' }
    case 'approve_fix':
      if (current?.status !== 'fix_review' || !current.pendingFix) return null
      return {
        slide: { ...base, copyrightFlags: current.copyrightFlags, approvedFix: current.pendingFix, status: 'layering' },
        job: 'prepare',
      }
    case 'reject_fix':
      if (current?.status !== 'fix_review') return null
      if (current.editJobId) {
        // Pressing fix again pays for a new attempt instead of showing this discarded result.
        base.rejectedEditJobIds = [...(current.rejectedEditJobIds ?? []), current.editJobId].slice(-20)
      }
      if (current.pendingFix?.reason === 'unprocessable') {
        return {
          slide: {
            ...base,
            copyrightFlags: current.copyrightFlags,
            status: 'failed',
            error: SEEDREAM_CANVA_UNPROCESSABLE_MESSAGE,
            errorKind: 'seedream_unprocessable',
          },
          job: null,
        }
      }
      return {
        slide: {
          ...base,
          copyrightFlags: current.copyrightFlags,
          status: (current.copyrightFlags?.length ?? 0) > 0 ? 'flagged' : 'blocked',
          ...((current.copyrightFlags?.length ?? 0) > 0
            ? {}
            : { error: "Seedream blocked this slide for copyright but didn't say which part." }),
        },
        job: null,
      }
    case 'scan':
      return { slide: { ...base, copyrightFlags: current?.copyrightFlags, status: 'scanning' }, job: 'scan' }
  }
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string; variantId: string }> },
) {
  const loaded = await loadRequestContext(params)
  if (loaded.response) return loaded.response
  return responseFor(loaded.service, loaded.variant)
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string; variantId: string }> },
) {
  const loaded = await loadRequestContext(params)
  if (loaded.response) return loaded.response
  const parsed = bodySchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
  const { action } = parsed.data
  const slideCount = loaded.variant.imageUrls.length
  const positions = [...new Set(parsed.data.positions ?? Array.from({ length: slideCount }, (_, index) => index + 1))]
    .filter((position) => position <= slideCount)
  if (positions.length === 0) return NextResponse.json({ error: 'No slides selected' }, { status: 400 })

  const now = new Date().toISOString()
  let jobs: Array<{ position: number; runToken: string; job: SeedreamCanvaSlideAction }> = []
  const claim = await updateCarouselRenderVariantMetadataIf({
    client: loaded.service,
    variantId: loaded.variant.id,
    retries: 12,
    buildPatch: (current) => {
      jobs = []
      let state: SeedreamCanvaState = readSeedreamCanvaState(current.renderMetadata)
      for (const position of positions) {
        const sourceImageUrl = current.imageUrls[position - 1]
        if (!sourceImageUrl) continue
        const runToken = randomUUID()
        const next = transition({
          action,
          position,
          sourceImageUrl,
          current: state.slides.find((slide) => slide.position === position),
          runToken,
          now,
          publisherId: loaded.userId,
        })
        if (!next) continue
        state = withSeedreamCanvaSlide(state, next.slide)
        if (next.job) jobs.push({ position, runToken, job: next.job })
      }
      const changed = jobs.length > 0 || action === 'reject_fix'
      return changed ? { [SEEDREAM_CANVA_METADATA_KEY]: state } : null
    },
  })
  if (!claim.applied) return responseFor(loaded.service, claim.variant, 409)

  const failures: Array<{ position: number; runToken: string; message: string }> = []
  for (const job of jobs) {
    try {
      // Prepare-again reuses layers already paid for. Rebuild the Canva file in this process so
      // local code actually runs; the workflow world can keep an older bundle and would overwrite it.
      if (job.job === 'prepare') {
        const params = {
          client: loaded.service,
          variantId: loaded.variant.id,
          position: job.position,
          runToken: job.runToken,
          action: 'prepare' as const,
        }
        const waiting = await startSeedreamCanvaSlide(params)
        if (!waiting) continue
        const stillWaiting = await continueSeedreamCanvaSlide(params)
        if (!stillWaiting) continue
      }
      await start(seedreamCanvaSlideWorkflow, [{
        variantId: loaded.variant.id,
        position: job.position,
        runToken: job.runToken,
        action: job.job,
      }])
    } catch (error) {
      failures.push({
        ...job,
        message: error instanceof Error ? error.message.slice(0, 1_000) : 'Workflow start failed',
      })
    }
  }
  if (failures.length === 0) {
    const { data: row } = await loaded.service
      .from('content_render_variants')
      .select('*')
      .eq('id', loaded.variant.id)
      .single()
    const latest = row ? mapCarouselRenderVariant(row as Record<string, unknown>) : claim.variant
    return responseFor(loaded.service, latest, jobs.length > 0 ? 202 : 200)
  }

  const failed = await updateCarouselRenderVariantMetadataIf({
    client: loaded.service,
    variantId: loaded.variant.id,
    retries: 12,
    buildPatch: (current) => {
      let state = readSeedreamCanvaState(current.renderMetadata)
      for (const failure of failures) {
        const slide = state.slides.find((candidate) => candidate.position === failure.position)
        if (!slide || slide.runToken !== failure.runToken) continue
        state = withSeedreamCanvaSlide(state, {
          ...slide,
          status: 'failed',
          updatedAt: new Date().toISOString(),
          error: SEEDREAM_CANVA_UNEXPECTED_MESSAGE,
          errorKind: 'unexpected',
          errorDetail: failure.message,
        })
      }
      return { [SEEDREAM_CANVA_METADATA_KEY]: state }
    },
  })
  return responseFor(loaded.service, failed.variant, 500)
}
