import type { SupabaseClient } from '@supabase/supabase-js'
import sharp from 'sharp'
import { generateGraphicImage } from '@/lib/ai/generate-graphic-image'
import {
  buildCarouselAiGuidanceContract,
  buildCarouselAiReferencePrompt,
  CAROUSEL_AI_REFERENCE_PROMPT_VERSION,
} from '@/lib/content/carousel-ai-reference-prompt'
import {
  buildCarouselReferenceManifests,
  carouselBrandIsolationReasonCodes,
  sanitizeCarouselReferenceManifest,
  type CarouselReferenceManifest,
} from '@/lib/content/carousel-reference-manifest'
import {
  completeCarouselRenderVariant,
  createCarouselRenderVariant,
  type CarouselRenderVariant,
} from '@/lib/content/carousel-render-variants'
import type { CarouselRenderSlide } from '@/lib/content/carousel-render-contract'
import { loadHtmlCarouselContext } from '@/lib/content/render-html-carousel'
import {
  CAROUSEL_AI_MAX_CONCURRENCY,
  DEFAULT_CAROUSEL_AI_IMAGE_MODEL,
  carouselAiPerSlideBudgetMs,
  type CarouselAiImageModel,
} from '@/lib/content/carousel-ai-models'
import {
  resolveCarouselHeadingTypography,
} from '@/lib/content/carousel-typography-resolution'
import {
  DEFAULT_CAROUSEL_TYPOGRAPHY_MODE,
  type CarouselTypographyMode,
} from '@/lib/content/carousel-typography-mode'

const WIDTH = 1080
const HEIGHT = 1350
// Five bounded workers keep even the 20-slide input ceiling inside a 300s request while avoiding
// an unbounded provider burst. Each worker reuses the shared generated-graphic ladder below.

export async function materializeResolvedContentReferences(params: {
  runId: string
  variantId: string
  slides: CarouselRenderSlide[]
  client: SupabaseClient
}): Promise<Array<string | undefined>> {
  return Promise.all(params.slides.map(async (slide, index) => {
    const resolved = slide.resolvedImageUrl?.trim()
    if (!resolved) return undefined
    if (/^https?:\/\//i.test(resolved)) return resolved
    const match = /^data:image\/[a-z0-9.+-]+;base64,(.+)$/i.exec(resolved)
    if (!match) return undefined

    try {
      const png = await sharp(Buffer.from(match[1], 'base64')).png().toBuffer()
      const path = `CarouselVariants/${params.runId}/${params.variantId}/references/slide-${index + 1}-content.png`
      const { error } = await params.client.storage.from('A47').upload(path, png, {
        contentType: 'image/png',
        upsert: true,
      })
      if (error) throw new Error(error.message)
      const { data: signed, error: signedError } = await params.client.storage
        .from('A47')
        .createSignedUrl(path, 3_600)
      if (signedError) throw new Error(signedError.message)
      if (!signed?.signedUrl) throw new Error('signed content reference URL was not returned')
      return signed.signedUrl
    } catch (error) {
      console.warn(`[ai-reference-carousel] existing slide asset ${index + 1} could not be materialized:`, error)
      return undefined
    }
  }))
}

export interface RenderAiReferenceCarouselResult {
  ok: boolean
  skipped?: boolean
  rendered: number
  total: number
  imageUrls: string[]
  variant?: CarouselRenderVariant
  error?: string
}

export async function renderAiReferenceCarouselForRun(params: {
  runId: string
  serviceClient: SupabaseClient
  expectedWorkspaceId?: string | null
  imageModel?: CarouselAiImageModel
  typographyMode?: CarouselTypographyMode
}): Promise<RenderAiReferenceCarouselResult> {
  const context = await loadHtmlCarouselContext(
    params.runId,
    params.serviceClient,
    params.expectedWorkspaceId,
    // Content-asset fallbacks here are only REFERENCES into the whole-slide manifest — generate
    // them with single-rung Seedream Lite instead of the auto ladder, whose GPT-Image-2 first rung
    // timed out on 5/5 attempts (~45s each, serial) in the 2026-08-14 live probe.
    { contentAssetModel: 'seedream' },
  )
  if (!context) {
    return { ok: false, skipped: true, rendered: 0, total: 0, imageUrls: [], error: 'Not a carousel' }
  }

  const workspaceId = params.expectedWorkspaceId ?? await (async () => {
    const { data } = await params.serviceClient
      .from('runs')
      .select('client_workspace_id')
      .eq('id', params.runId)
      .single()
    return (data as { client_workspace_id?: string | null } | null)?.client_workspace_id ?? null
  })()
  if (!workspaceId) {
    return { ok: false, rendered: 0, total: context.input.slides.length, imageUrls: [], error: 'Workspace is required' }
  }

  const variant = await createCarouselRenderVariant({
    client: params.serviceClient,
    contentOutputId: context.input.contentOutputId,
    runId: params.runId,
    clientWorkspaceId: workspaceId,
    method: 'ai_reference',
    promptVersion: CAROUSEL_AI_REFERENCE_PROMPT_VERSION,
  })
  const urls = new Array<string>(context.input.slides.length).fill('')
  const slideMetadata = new Array<Record<string, unknown>>(context.input.slides.length)
  const models = new Set<string>()
  let manifests: CarouselReferenceManifest[] = []
  const requestedModel = params.imageModel ?? DEFAULT_CAROUSEL_AI_IMAGE_MODEL
  const typographyMode = params.typographyMode ?? DEFAULT_CAROUSEL_TYPOGRAPHY_MODE
  const perSlideBudgetMs = carouselAiPerSlideBudgetMs(
    context.input.slides.length,
    requestedModel,
  )
  try {
    const contentReferenceUrls = await materializeResolvedContentReferences({
      runId: params.runId,
      variantId: variant.id,
      slides: context.input.slides,
      client: params.serviceClient,
    })
    manifests = await buildCarouselReferenceManifests({
      client: params.serviceClient,
      input: context.input,
      styleReferenceAssetIds: context.styleReferenceAssetIds,
      contentReferenceUrls,
    })
    let nextIndex = 0
    const renderNext = async (): Promise<void> => {
      while (nextIndex < context.input.slides.length) {
        const index = nextIndex++
        const slide = context.input.slides[index]
        const manifest = manifests[index]
        const typographyResolution = resolveCarouselHeadingTypography({
          input: context.input,
          slide,
          mode: typographyMode,
        })
        const guidance = buildCarouselAiGuidanceContract({
          input: context.input,
          slide,
          typographyResolution,
        })
        try {
          // Reuse the production graphic tool. The carousel default is explicit Seedream Pro;
          // operators may still select the shared automatic provider ladder in the UI.
          const result = await generateGraphicImage({
            prompt: buildCarouselAiReferencePrompt({
              input: context.input,
              slide,
              manifest,
              guidance,
            }),
            model: requestedModel,
            aspectRatio: '4:5',
            seedreamSize: `${WIDTH}x${HEIGHT}`,
            referenceImageUrls: manifest.entries.map((entry) => entry.url),
            referenceLabels: manifest.entries.map((entry) => entry.role),
            budgetMs: perSlideBudgetMs,
            quality: 'medium',
            // The carousel is normalized to 1080x1350 below. Asking GPT Image 2 for 2K only adds
            // provider latency and was the last avoidable source of 180-second foreground aborts.
            resolution: '1K',
          })
          models.add(result.model)
          const png = await sharp(result.bytes)
            .resize(WIDTH, HEIGHT, { fit: 'cover', position: 'centre' })
            .png()
            .toBuffer()
          // Deliberately outside Graphic/{runId}: that namespace has a storage trigger which projects
          // uploads into the legacy selected output. A comparison render must remain isolated.
          const path = `CarouselVariants/${params.runId}/${variant.id}/slide-${index + 1}.png`
          const { error: uploadError } = await params.serviceClient.storage.from('A47').upload(path, png, {
            contentType: 'image/png',
            upsert: true,
          })
          if (uploadError) throw new Error(`upload failed: ${uploadError.message}`)
          urls[index] = params.serviceClient.storage.from('A47').getPublicUrl(path).data.publicUrl
          slideMetadata[index] = {
            position: slide.position,
            status: 'needs_review',
            reason_codes: [
              'ai_generated_whole_slide',
              'exact_copy_ocr_pending',
              ...carouselBrandIsolationReasonCodes(manifest),
            ],
            model: result.model,
            requested_model: requestedModel,
            fell_back_from: result.fellBackFrom,
            reference_manifest: sanitizeCarouselReferenceManifest(manifest),
            reference_trace: result.referenceTrace,
            guidance_contract: guidance,
            typography_resolution: typographyResolution,
          }
        } catch (error) {
          slideMetadata[index] = {
            position: slide.position,
            status: 'failed',
            reason_codes: ['ai_reference_render_failed'],
            error: error instanceof Error ? error.message : String(error),
            requested_model: requestedModel,
            reference_manifest: sanitizeCarouselReferenceManifest(manifest),
            guidance_contract: guidance,
            typography_resolution: typographyResolution,
          }
        }
      }
    }
    await Promise.all(
      Array.from({
        length: Math.min(CAROUSEL_AI_MAX_CONCURRENCY, context.input.slides.length),
      }, () => renderNext()),
    )
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    const failed = await completeCarouselRenderVariant({
      client: params.serviceClient,
      variantId: variant.id,
      status: 'failed',
      imageUrls: [],
      qaSnapshot: {
        version: 1,
        status: 'failed',
        renderedCount: 0,
        expectedCount: context.input.slides.length,
        reasonCodes: ['ai_reference_setup_failed'],
        safeSummary: 'AI-reference rendering could not prepare its selected references.',
        error: message,
      },
      renderMetadata: {
        renderer: 'ai_reference',
        version: 1,
        prompt_version: CAROUSEL_AI_REFERENCE_PROMPT_VERSION,
        expected_count: context.input.slides.length,
        error: message,
      },
    })
    return {
      ok: false,
      rendered: 0,
      total: context.input.slides.length,
      imageUrls: [],
      variant: failed,
      error: message,
    }
  }

  const rendered = urls.filter(Boolean).length
  const complete = rendered === context.input.slides.length
  const final = await completeCarouselRenderVariant({
    client: params.serviceClient,
    variantId: variant.id,
    status: complete ? 'needs_review' : 'failed',
    imageUrls: urls.filter(Boolean),
    model: models.size === 1 ? [...models][0] : models.size > 1 ? 'mixed' : null,
    qaSnapshot: {
      version: 1,
      status: complete ? 'needs_review' : 'failed',
      renderedCount: rendered,
      expectedCount: context.input.slides.length,
      reasonCodes: complete
        ? [
            'ai_generated_whole_slide',
            'exact_copy_ocr_pending',
            ...Array.from(new Set(manifests.flatMap(carouselBrandIsolationReasonCodes))),
          ]
        : ['missing_rendered_slide', 'ai_reference_render_failed'],
      safeSummary: complete
        ? 'AI-reference slides rendered. Compare visually and verify exact copy before selecting.'
        : `AI-reference render produced ${rendered}/${context.input.slides.length} slides.`,
      slides: slideMetadata,
    },
    renderMetadata: {
      renderer: 'ai_reference',
      version: 1,
      prompt_version: CAROUSEL_AI_REFERENCE_PROMPT_VERSION,
      typography_mode: typographyMode,
      width: WIDTH,
      height: HEIGHT,
      expected_count: context.input.slides.length,
      style_reference_asset_ids: context.styleReferenceAssetIds,
      reference_policy: 'layout_style_content_workspace_logo_max_4_brand_isolated',
      brand_isolation_policy: 'template_logo_slot_only_workspace_logo_artwork_v1',
      content_reference_policy: 'reuse_resolved_real_or_ai_asset',
      generation_tool: 'generateGraphicImage',
      requested_model: requestedModel,
      provider_ladder: requestedModel !== 'auto'
        ? [requestedModel]
        : ['gpt-image-2', 'nano-banana-pro', 'seedream'],
      concurrency: CAROUSEL_AI_MAX_CONCURRENCY,
      per_slide_budget_ms: perSlideBudgetMs,
      slides: slideMetadata,
    },
  })

  return {
    ok: complete,
    rendered,
    total: context.input.slides.length,
    imageUrls: urls.filter(Boolean),
    variant: final,
    ...(!complete ? { error: `AI-reference render produced ${rendered}/${context.input.slides.length} slides` } : {}),
  }
}
