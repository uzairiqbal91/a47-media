import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'
import { mapCarouselRenderVariant } from '@/lib/content/carousel-render-variants'
import { loadHtmlCarouselContext } from '@/lib/content/render-html-carousel'
import { buildEditableCarouselDocument } from '@/lib/content/build-editable-carousel-document'
import {
  createSafeCarouselAssetResolver,
  exportEditableCarouselPptx,
  validateEditableCarouselAssets,
} from '@/lib/content/export-editable-carousel-pptx'

export const maxDuration = 60

function safeFilename(value: string): string {
  const slug = value.toLocaleLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60)
  return `${slug || 'carousel'}-canva-editable.pptx`
}

async function prepareExport(
  { params }: { params: Promise<{ id: string; variantId: string }> },
) {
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

  const context = await loadHtmlCarouselContext(
    String(output.run_id),
    service,
    String(output.client_workspace_id),
    { assetResolution: 'stored_only' },
  )
  if (!context || context.input.contentOutputId !== id) {
    return { response: NextResponse.json({ error: 'Carousel export context is unavailable' }, { status: 422 }) }
  }
  const document = buildEditableCarouselDocument({ input: context.input, variant })
  return { document, context }
}

export async function GET(
  _request: NextRequest,
  routeContext: { params: Promise<{ id: string; variantId: string }> },
) {
  const prepared = await prepareExport(routeContext)
  if (prepared.response) return prepared.response
  if (prepared.document.classification !== 'unavailable') {
    try {
      await validateEditableCarouselAssets(prepared.document, createSafeCarouselAssetResolver())
    } catch {
      return NextResponse.json({
        classification: 'unavailable',
        reasonCodes: [...prepared.document.reasonCodes, 'asset_unresolvable'],
        warnings: prepared.document.warnings,
      })
    }
  }
  return NextResponse.json({
    classification: prepared.document.classification,
    reasonCodes: prepared.document.reasonCodes,
    warnings: prepared.document.warnings,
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
  const prepared = await prepareExport(routeContext)
  if (prepared.response) return prepared.response
  const { document, context } = prepared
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
    const pptx = await exportEditableCarouselPptx({
      document,
      resolveAsset: createSafeCarouselAssetResolver(),
    })
    return new NextResponse(new Uint8Array(pptx), {
      status: 200,
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        'Content-Disposition': `attachment; filename="${safeFilename(context.articleTitle)}"`,
        'Content-Length': String(pptx.length),
        'X-A47-Canva-Editability': document.classification,
        'X-A47-Canva-Warnings': String(document.warnings.length + document.reasonCodes.length),
      },
    })
  } catch (error) {
    return NextResponse.json({
      error: error instanceof Error ? error.message : 'Canva export failed',
      classification: 'unavailable',
      reasonCodes: [...document.reasonCodes, 'asset_unresolvable'],
    }, { status: 422 })
  }
}
