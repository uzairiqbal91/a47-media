import { NextRequest, NextResponse } from 'next/server'
import { createHash } from 'node:crypto'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'
import { mapCarouselRenderVariant } from '@/lib/content/carousel-render-variants'
import { readVariantCanvas } from '@/lib/content/variant-canvas'
import { loadHtmlCarouselContext } from '@/lib/content/render-html-carousel'
import { buildEditableCarouselDocument } from '@/lib/content/build-editable-carousel-document'
import {
  CarouselAssetResolutionError,
  CarouselAssetValidationError,
  createWorkspaceCarouselAssetResolver,
  exportEditableCarouselPptx,
  isRetryableCarouselAssetError,
  type EditableCarouselAssetResolver,
  validateEditableCarouselAssets,
} from '@/lib/content/export-editable-carousel-pptx'
import { readCarouselEditableReconstruction } from '@/lib/content/carousel-editable-reconstruction'
import { seedreamCanvaManifestFor } from '@/lib/content/carousel-seedream-canva'
import { carouselEditableExportPreparationEnabled } from '@/lib/content/carousel-editable-export-flag'
import { describeCarouselExportSlideIssues } from '@/lib/content/carousel-export-slide-issues'
import {
  CanvaExportStorageError,
  CanvaExportTooLargeError,
  CANVA_EXPORT_MIME_TYPE,
  storeCanvaPptxExport,
} from '@/lib/content/canva-export-storage'

export const maxDuration = 60

function safeFilename(value: string): string {
  const slug = value.toLocaleLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60)
  return `${slug || 'carousel'}-canva-editable.pptx`
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function assetLogRef(src: string): Record<string, string> {
  const hash = createHash('sha256').update(src).digest('hex').slice(0, 12)
  if (src.startsWith('data:image/')) return { kind: 'inline_image', hash }
  if (src.startsWith('a47-brand-asset:')) return { kind: 'brand_asset', hash }
  if (src.startsWith('a47-layer-asset:')) return { kind: 'layer_asset', hash }
  try {
    const url = new URL(src)
    return { kind: 'url', host: url.host, hash }
  } catch {
    return { kind: 'unknown', hash }
  }
}

function logCanvaAssetFailure(
  phase: 'preflight' | 'export',
  contentOutputId: string,
  variantId: string,
  error: unknown,
) {
  const safeCause = (cause: unknown) => cause instanceof CarouselAssetResolutionError
    ? cause.code
    : cause instanceof Error
      ? cause.name
      : 'unknown'
  const failure = error instanceof CarouselAssetValidationError
    ? {
      sourceIndex: error.sourceIndex,
      attempts: error.attempts,
      retryable: error.retryable,
      asset: assetLogRef(error.src),
      cause: safeCause(error.cause),
    }
    : {
      retryable: isRetryableCarouselAssetError(error),
      cause: safeCause(error),
      // Runtime errors (not asset lookups) carry no URLs; their message and frames locate the fault.
      ...(error instanceof Error && !(error instanceof CarouselAssetResolutionError)
        ? { message: error.message.slice(0, 200), at: error.stack?.split('\n').slice(1, 6).map((line) => line.trim()) }
        : {}),
    }
  console.warn('[canva-export] editable asset resolution failed', {
    phase,
    contentOutputId,
    variantId,
    ...failure,
  })
}

function retryableAssetFailureFlag(error: unknown): boolean {
  return isRetryableCarouselAssetError(error)
}

function withTransientAssetRetries(
  resolveAsset: EditableCarouselAssetResolver,
  retries = 2,
  retryDelayMs = 150,
): EditableCarouselAssetResolver {
  return async (src) => {
    for (let attempt = 0; attempt <= retries; attempt += 1) {
      try {
        return await resolveAsset(src)
      } catch (error) {
        if (attempt >= retries || !isRetryableCarouselAssetError(error)) throw error
        await sleep(retryDelayMs * (attempt + 1))
      }
    }
    return resolveAsset(src)
  }
}

/** `?slides=1,3` limits the export to those slide positions. */
function requestedPositions(request: NextRequest): number[] | undefined {
  const raw = request.nextUrl.searchParams.get('slides')
  if (!raw) return undefined
  const positions = [...new Set(raw.split(',').map((value) => Number.parseInt(value, 10)))]
    .filter((value) => Number.isInteger(value) && value > 0)
  return positions.length > 0 ? positions : undefined
}

/**
 * The whole-carousel scan gate does not apply when every exported slide was prepared per slide
 * (Seedream layers or its GPT Image 2 fallback).
 */
function preparedPerSlide(
  variant: { imageUrls: string[]; renderMetadata?: Record<string, unknown> },
  positions: number[] | undefined,
): boolean {
  const wanted = positions ?? variant.imageUrls.map((_, index) => index + 1)
  return wanted.length > 0 && wanted.every((position) => seedreamCanvaManifestFor(variant.renderMetadata, position))
}

/**
 * Seedream layers arrive larger than they are placed and are shrunk while the PPTX is built, so the
 * download budget covers the raw layers; the stored PPTX is still capped by CANVA_EXPORT_MAX_BYTES.
 */
const SEEDREAM_CANVA_ASSET_BUDGET_BYTES = 150 * 1024 * 1024

function isAssetSizeLimitFailure(error: unknown): boolean {
  const cause = error instanceof CarouselAssetValidationError ? error.cause : error
  return cause instanceof CarouselAssetResolutionError && cause.code === 'asset_size_limit_exceeded'
}

/**
 * ENG-1725 — an AI-painted carousel whose editable copy has not been prepared yet: nothing can be
 * exported until it is, so the route answers before loading the render context (a piece painted in
 * a chosen style set re-analyses that set there, past the route's limit). Null when it may export.
 */
function awaitingPreparation(
  variant: ReturnType<typeof mapCarouselRenderVariant>,
  positions: number[] | undefined,
) {
  if (variant.method !== 'ai_reference') return null
  if (!carouselEditableExportPreparationEnabled(variant.clientWorkspaceId)) return null
  if (preparedPerSlide(variant, positions)) return null
  const reconstruction = readCarouselEditableReconstruction(variant.renderMetadata)
  if (reconstruction?.status === 'ready' || reconstruction?.status === 'partial') return null
  return { reconstruction, expectedSlides: reconstruction?.expectedSlides ?? variant.imageUrls.length }
}

type ExportVariant = {
  response?: undefined
  output: { run_id: unknown; client_workspace_id: unknown }
  variant: ReturnType<typeof mapCarouselRenderVariant>
  service: Awaited<ReturnType<typeof createServiceClient>>
  positions: number[] | undefined
}

/** The caller, the piece and its selected render — everything short of the render context. */
async function loadExportVariant(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; variantId: string }> },
  access: 'read' | 'write',
): Promise<ExportVariant | { response: Response }> {
  const { id, variantId } = await params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }

  const service = await createServiceClient()
  const { data: output } = await service
    .from('content_outputs')
    .select('id, run_id, client_workspace_id')
    .eq('id', id)
    .single()
  if (!output?.client_workspace_id) return { response: NextResponse.json({ error: 'Content not found' }, { status: 404 }) }
  const actor = await resolveWorkspaceActor(String(output.client_workspace_id), user.id)
  if (!actor.ok) return { response: workspaceActorErrorResponse(actor) }
  // Writing the export file is a side effect an external (review-only) user may not trigger (ENG-925).
  if (access === 'write') {
    const externalDenial = await forbidIfExternal(service, user.id)
    if (externalDenial) return { response: externalDenial }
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
  if (!['pass', 'needs_review'].includes(variant.status) || variant.imageUrls.length === 0) {
    return { response: NextResponse.json({ error: 'Selected render variant is not exportable' }, { status: 422 }) }
  }

  const positions = requestedPositions(request)
  if (positions?.some((position) => position > variant.imageUrls.length)) {
    return { response: NextResponse.json({ error: 'Requested slide does not exist' }, { status: 400 }) }
  }
  return { output, variant, service, positions }
}

async function prepareExport(loaded: ExportVariant, id: string) {
  const { output, variant, service, positions } = loaded
  const context = await loadHtmlCarouselContext(
    String(output.run_id),
    service,
    String(output.client_workspace_id),
    { assetResolution: 'stored_only', semanticAssignmentSource: variant.renderMetadata, canvasHeight: readVariantCanvas(variant.renderMetadata).height },
  )
  if (!context || context.input.contentOutputId !== id) {
    return { response: NextResponse.json({ error: 'Carousel export context is unavailable' }, { status: 422 }) }
  }
  const document = buildEditableCarouselDocument({ input: context.input, variant, positions })
  return { document, context, variant, service, positions }
}

export async function GET(
  request: NextRequest,
  routeContext: { params: Promise<{ id: string; variantId: string }> },
) {
  const { id, variantId } = await routeContext.params
  const loaded = await loadExportVariant(request, routeContext, 'read')
  if (loaded.response) return loaded.response
  const waiting = awaitingPreparation(loaded.variant, loaded.positions)
  if (waiting) {
    return NextResponse.json({
      classification: 'unavailable',
      requiresPreparation: true,
      preparationStatus: waiting.reconstruction?.status ?? 'not_started',
      completedSlides: waiting.reconstruction?.completedSlides ?? 0,
      expectedSlides: waiting.expectedSlides,
      reasonCodes: ['post_render_reconstruction_required'],
      warnings: waiting.reconstruction?.error ? [waiting.reconstruction.error] : [],
    })
  }
  const prepared = await prepareExport(loaded, id)
  if (prepared.response) return prepared.response
  const resolveAsset = createWorkspaceCarouselAssetResolver({
    serviceClient: prepared.service,
    workspaceId: prepared.variant.clientWorkspaceId,
    supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL,
    ...(preparedPerSlide(prepared.variant, prepared.positions) ? { maxTotalBytes: SEEDREAM_CANVA_ASSET_BUDGET_BYTES } : {}),
  })
  const reconstruction = prepared.variant.method === 'ai_reference'
    ? readCarouselEditableReconstruction(prepared.variant.renderMetadata)
    : null
  if (prepared.document.classification !== 'unavailable') {
    try {
      await validateEditableCarouselAssets(prepared.document, resolveAsset, {
        concurrency: 4,
        retries: 2,
        retryDelayMs: 150,
      })
    } catch (error) {
      logCanvaAssetFailure('preflight', id, variantId, error)
      return NextResponse.json({
        classification: 'unavailable',
        reasonCodes: [...prepared.document.reasonCodes, 'asset_unresolvable'],
        warnings: prepared.document.warnings,
        retryableAssetFailure: retryableAssetFailureFlag(error),
      })
    }
  }
  return NextResponse.json({
    classification: prepared.document.classification,
    reasonCodes: prepared.document.reasonCodes,
    warnings: prepared.document.warnings,
    slideIssues: describeCarouselExportSlideIssues(prepared.document, reconstruction),
    fonts: prepared.document.slides.flatMap((slide, slideIndex) => (slide.elements ?? [])
      .filter((element) => element.type === 'text' && element.detectedFontFamily)
      .map((element) => element.type === 'text' ? {
        slide: slideIndex + 1,
        role: element.name,
        detected: element.detectedFontFamily,
        selected: element.fontFamily,
        match: element.fontSelection === 'exact',
        requestedSizePx: element.requestedFontSizePx ?? element.fontSizePx,
        exportSizePx: element.fontSizePx,
        requestedSizePt: Number(((element.requestedFontSizePx ?? element.fontSizePx) * (8 * 72 / slide.canvas.width)).toFixed(1)),
        exportSizePt: Number((element.fontSizePx * (8 * 72 / slide.canvas.width)).toFixed(1)),
      } : null)
      .filter(Boolean)),
  })
}

export async function POST(
  request: NextRequest,
  routeContext: { params: Promise<{ id: string; variantId: string }> },
) {
  const { id, variantId } = await routeContext.params
  const loaded = await loadExportVariant(request, routeContext, 'write')
  if (loaded.response) return loaded.response
  const waiting = awaitingPreparation(loaded.variant, loaded.positions)
  if (waiting) {
    return NextResponse.json({
      error: 'Prepare the editable PPTX before downloading it.',
      classification: 'unavailable',
      requiresPreparation: true,
      preparationStatus: waiting.reconstruction?.status ?? 'not_started',
      reasonCodes: ['post_render_reconstruction_required'],
    }, { status: 409 })
  }
  const prepared = await prepareExport(loaded, id)
  if (prepared.response) return prepared.response
  const { document, context, variant, service, positions } = prepared
  const seedreamLayers = preparedPerSlide(variant, positions)
  const resolveAsset = createWorkspaceCarouselAssetResolver({
    serviceClient: service,
    workspaceId: variant.clientWorkspaceId,
    supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL,
    ...(seedreamLayers ? { maxTotalBytes: SEEDREAM_CANVA_ASSET_BUDGET_BYTES } : {}),
  })
  if (document.classification === 'unavailable') {
    return NextResponse.json({
      error: 'This carousel cannot be reconstructed safely for Canva yet.',
      classification: document.classification,
      reasonCodes: document.reasonCodes,
      warnings: document.warnings,
    }, { status: 422 })
  }
  const allowPartial = request.nextUrl.searchParams.get('allowPartial') === '1'
  if (document.classification === 'partial' && !allowPartial) {
    return NextResponse.json({
      error: 'This export is only partially editable because flattened artwork remains.',
      classification: document.classification,
      reasonCodes: document.reasonCodes,
      warnings: document.warnings,
    }, { status: 409 })
  }

  try {
    const generationStartedAt = Date.now()
    const pptx = await exportEditableCarouselPptx({
      document,
      resolveAsset: withTransientAssetRetries(resolveAsset),
      fitImagesToCanvasPixels: seedreamLayers,
    })
    const generationDurationMs = Date.now() - generationStartedAt
    const filename = safeFilename(positions
      ? `${context.articleTitle} slide ${positions.join('-')}`
      : context.articleTitle)
    const wantsJson = request.headers.get('accept')?.includes('application/json') === true
    if (wantsJson) {
      try {
        const stored = await storeCanvaPptxExport({
          serviceClient: service,
          workspaceId: variant.clientWorkspaceId,
          contentOutputId: id,
          variantId,
          filename,
          pptx,
        })
        console.log('[canva-export] stored PPTX export', {
          contentOutputId: id,
          variantId,
          workspaceId: variant.clientWorkspaceId,
          sizeBytes: stored.sizeBytes,
          storagePath: stored.storagePath,
          classification: document.classification,
          generationDurationMs,
          uploadDurationMs: stored.uploadDurationMs,
          signDurationMs: stored.signDurationMs,
        })
        return NextResponse.json({
          downloadUrl: stored.downloadUrl,
          filename: stored.filename,
          sizeBytes: stored.sizeBytes,
          expiresAt: stored.expiresAt,
          classification: document.classification,
        })
      } catch (storageError) {
        if (storageError instanceof CanvaExportTooLargeError) {
          return NextResponse.json({
            error: 'Canva export is larger than the 50 MB storage limit.',
            classification: document.classification,
            sizeBytes: storageError.sizeBytes,
          }, { status: 413 })
        }
        if (storageError instanceof CanvaExportStorageError) {
          console.error('[canva-export] storage delivery failed', {
            contentOutputId: id,
            variantId,
            workspaceId: variant.clientWorkspaceId,
            category: storageError.category,
          })
          return NextResponse.json({
            error: storageError.category === 'sign_failed'
              ? 'Canva export was created but the download link could not be prepared.'
              : 'Canva export was created but could not be stored for download.',
            classification: document.classification,
          }, { status: 500 })
        }
        console.error('[canva-export] unexpected storage delivery failure', {
          contentOutputId: id,
          variantId,
          workspaceId: variant.clientWorkspaceId,
          message: storageError instanceof Error ? storageError.message : 'unknown',
        })
        return NextResponse.json({
          error: 'Canva export was created but the download link could not be prepared.',
          classification: document.classification,
        }, { status: 500 })
      }
    }
    return new NextResponse(new Uint8Array(pptx), {
      status: 200,
      headers: {
        'Content-Type': CANVA_EXPORT_MIME_TYPE,
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Content-Length': String(pptx.length),
        'X-A47-Canva-Editability': document.classification,
        'X-A47-Canva-Warnings': String(document.warnings.length + document.reasonCodes.length),
      },
    })
  } catch (error) {
    logCanvaAssetFailure('export', id, variantId, error)
    return NextResponse.json({
      error: isAssetSizeLimitFailure(error)
        ? 'These slides are too large to fit in one Canva file. Download fewer slides at a time.'
        : 'Canva export assets could not be prepared safely.',
      classification: 'unavailable',
      reasonCodes: [...document.reasonCodes, 'asset_unresolvable'],
      retryableAssetFailure: retryableAssetFailureFlag(error),
    }, { status: 422 })
  }
}
