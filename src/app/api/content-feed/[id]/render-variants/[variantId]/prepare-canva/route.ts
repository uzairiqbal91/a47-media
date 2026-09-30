import { randomUUID } from 'node:crypto'
import { NextResponse } from 'next/server'
import { start } from 'workflow/api'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'
import { assertCanGenerate } from '@/lib/workspace/mc-capability-gates'
import {
  CAROUSEL_EDITABLE_RECONSTRUCTION_VERSION,
  carouselEditableReconstructionIsActive,
  readCarouselEditableReconstruction,
  type CarouselEditableReconstruction,
} from '@/lib/content/carousel-editable-reconstruction'
import {
  mapCarouselRenderVariant,
  patchCarouselRenderVariantMetadata,
  updateCarouselRenderVariantMetadataIf,
} from '@/lib/content/carousel-render-variants'
import { prepareCarouselEditableExportWorkflow } from '@/workflows/prepare-carousel-editable-export'
import { carouselEditableExportPreparationEnabled } from '@/lib/content/carousel-editable-export-flag'
import { GRAPHIC_SPEC_NAME } from '@/lib/content/format-intent'

/** The joined `runs.format_specs.spec_name`, whatever shape PostgREST returns the embed in. */
function specNameOf(runs: unknown): string | null {
  const run = Array.isArray(runs) ? runs[0] : runs
  const spec = (run as { format_specs?: unknown } | null)?.format_specs
  const one = Array.isArray(spec) ? spec[0] : spec
  const name = (one as { spec_name?: unknown } | null)?.spec_name
  return typeof name === 'string' ? name : null
}

export const maxDuration = 60

async function loadRequestContext(params: Promise<{ id: string; variantId: string }>) {
  const { id, variantId } = await params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }

  const service = await createServiceClient()
  const { data: output } = await service
    .from('content_outputs')
    .select('id, client_workspace_id, runs!inner ( format_specs!runs_format_spec_id_fkey ( spec_name ) )')
    .eq('id', id)
    .single()
  if (!output?.client_workspace_id) {
    return { response: NextResponse.json({ error: 'Content not found' }, { status: 404 }) }
  }
  // ENG-708 — a Graphic is one painted picture with no slide copy behind it; reconstructing
  // "editable text" from it would invent copy. Refused here, and the button is hidden in the panel.
  if (specNameOf(output.runs) === GRAPHIC_SPEC_NAME) {
    return { response: NextResponse.json({ error: 'A Graphic has no editable Canva export — download the picture instead.' }, { status: 409 }) }
  }
  const actor = await resolveWorkspaceActor(String(output.client_workspace_id), user.id)
  if (!actor.ok) return { response: workspaceActorErrorResponse(actor) }

  // External Mission Control users cannot prepare a Canva export. Regular creators and staff can.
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
  return { service, variant }
}

function responseFor(reconstruction: CarouselEditableReconstruction | null, status = 200) {
  return NextResponse.json({
    status: reconstruction?.status ?? 'not_started',
    completedSlides: reconstruction?.completedSlides ?? 0,
    expectedSlides: reconstruction?.expectedSlides ?? 0,
    error: reconstruction?.error,
  }, { status })
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string; variantId: string }> },
) {
  const loaded = await loadRequestContext(params)
  if (loaded.response) return loaded.response
  return responseFor(readCarouselEditableReconstruction(loaded.variant.renderMetadata))
}

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string; variantId: string }> },
) {
  const loaded = await loadRequestContext(params)
  if (loaded.response) return loaded.response
  const existing = readCarouselEditableReconstruction(loaded.variant.renderMetadata)
  if (existing?.status === 'ready' || existing?.status === 'partial') return responseFor(existing)
  if (carouselEditableReconstructionIsActive(existing)) return responseFor(existing, 202)

  const requestToken = randomUUID()
  const requestedAt = new Date().toISOString()
  const claim = await updateCarouselRenderVariantMetadataIf({
    client: loaded.service,
    variantId: loaded.variant.id,
    buildPatch: (current) => {
      const reconstruction = readCarouselEditableReconstruction(current.renderMetadata)
      if (carouselEditableReconstructionIsActive(reconstruction)
        || reconstruction?.status === 'ready'
        || reconstruction?.status === 'partial') return null
      return {
        editable_reconstruction: {
          version: CAROUSEL_EDITABLE_RECONSTRUCTION_VERSION,
          status: 'queued',
          requestedAt,
          updatedAt: requestedAt,
          workflowRunId: `dispatching:${requestToken}`,
          completedSlides: 0,
          expectedSlides: current.imageUrls.length,
          slides: [],
        } satisfies CarouselEditableReconstruction,
      }
    },
  })
  const claimedReconstruction = readCarouselEditableReconstruction(claim.variant.renderMetadata)
  if (!claim.applied) return responseFor(claimedReconstruction, carouselEditableReconstructionIsActive(claimedReconstruction) ? 202 : 200)

  try {
    await start(prepareCarouselEditableExportWorkflow, [{ variantId: loaded.variant.id, requestToken }])
    return responseFor(claimedReconstruction, 202)
  } catch (error) {
    const message = error instanceof Error ? error.message.slice(0, 1_000) : 'Workflow start failed'
    const failedAt = new Date().toISOString()
    const failed = await patchCarouselRenderVariantMetadata({
      client: loaded.service,
      variantId: loaded.variant.id,
      patch: {
        editable_reconstruction: {
          ...claimedReconstruction!,
          status: 'failed',
          updatedAt: failedAt,
          completedAt: failedAt,
          error: message,
        } satisfies CarouselEditableReconstruction,
      },
    })
    return responseFor(readCarouselEditableReconstruction(failed.renderMetadata), 500)
  }
}
