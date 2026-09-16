import type { SupabaseClient } from '@supabase/supabase-js'
import sharp from 'sharp'
import { generateGraphicImage, GraphicModerationError } from '@/lib/ai/generate-graphic-image'
import {
  buildCarouselAiGuidanceContract,
  buildCarouselAiRawReferencePrompt,
  buildCarouselAiReferencePrompt,
  CAROUSEL_AI_RAW_REFERENCE_PROMPT_VERSION,
  CAROUSEL_AI_REFERENCE_PROMPT_VERSION,
  type CarouselAiProviderCanvas,
} from '@/lib/content/carousel-ai-reference-prompt'
import { isGptImageModelId } from '@/lib/ai/ai-image-models'
import {
  GPT_IMAGE_PROVIDER_ASPECT,
  projectSafeMarginsOntoProviderCanvas,
} from '@/lib/content/carousel-safe-areas'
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
import { composeHtmlFallbackSlide, loadHtmlCarouselContext } from '@/lib/content/render-html-carousel'
import { downloadImageAsBase64 } from '@/lib/net/safe-fetch'
import { serializeCarouselSemanticAssignments } from '@/lib/content/carousel-semantic-assignment'
import {
  CAROUSEL_AI_MAX_CONCURRENCY,
  DEFAULT_CAROUSEL_AI_IMAGE_MODEL,
  DEFAULT_CAROUSEL_AI_REFERENCE_MODE,
  DEFAULT_RAW_CAROUSEL_AI_IMAGE_MODEL,
  carouselAiPerSlideBudgetMs,
  type CarouselAiReferenceMode,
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

/**
 * ENG-711 — the canvas a model really paints on, so the prompt's safe area is stated for THAT canvas.
 *
 * GPT Image has no 4:5: `openrouter.ts` sends 3:4 and the `.resize(..., { fit: 'cover' })` below
 * centre-crops the result to 1080x1350 — 45 rows off the top and 45 off the bottom of whatever was
 * painted. The prompt used to describe a 1080x1350 canvas with 54 px margins that the model never
 * had, and 35% of a week's slides (343 measured, 2026-09-10 → 16) ended with text inside the bottom
 * margin, 15% cut through. Seedream paints 1080x1350 exactly and gets no projection.
 */
function providerCanvasFor(model: string): CarouselAiProviderCanvas | undefined {
  return isGptImageModelId(model) ? { aspect: GPT_IMAGE_PROVIDER_ASPECT } : undefined
}

/** What the crop below removes for a given model, recorded per slide so a reviewer can see it. */
function cropPxFor(model: string): number {
  const providerCanvas = providerCanvasFor(model)
  if (!providerCanvas) return 0
  return projectSafeMarginsOntoProviderCanvas({
    margins: { top: 0, right: 0, bottom: 0, left: 0 },
    canvas: { width: WIDTH, height: HEIGHT },
    providerAspect: providerCanvas.aspect,
  }).cropPx
}
// Five bounded workers keep even the 20-slide input ceiling inside a 300s request while avoiding
// an unbounded provider burst. Each worker reuses the shared generated-graphic ladder below.

/**
 * Parse an in-memory image without running a multi-megabyte payload through a greedy regexp.
 * Generated fallback assets can be several MB; prefix/index parsing is constant-stack and keeps
 * malformed data inside the per-slide recovery boundary below.
 */
function dataImagePayload(value: string): string | null {
  if (!value.startsWith('data:image/')) return null
  const separator = value.indexOf(',')
  if (separator < 0 || !/;base64$/i.test(value.slice(0, separator))) return null
  // Buffer's base64 decoder accepts ASCII whitespace, so avoid scanning/copying a potentially
  // multi-megabyte payload merely to normalize line wrapping.
  const payload = value.slice(separator + 1)
  return payload.length > 0 ? payload : null
}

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

    try {
      const payload = dataImagePayload(resolved)
      if (!payload) return undefined
      const png = await sharp(Buffer.from(payload, 'base64')).png().toBuffer()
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
  referenceMode?: CarouselAiReferenceMode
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

  const referenceMode = params.referenceMode ?? DEFAULT_CAROUSEL_AI_REFERENCE_MODE
  const promptVersion = referenceMode === 'raw'
    ? CAROUSEL_AI_RAW_REFERENCE_PROMPT_VERSION
    : CAROUSEL_AI_REFERENCE_PROMPT_VERSION
  const variant = await createCarouselRenderVariant({
    client: params.serviceClient,
    contentOutputId: context.input.contentOutputId,
    runId: params.runId,
    clientWorkspaceId: workspaceId,
    method: 'ai_reference',
    promptVersion,
  })
  const urls = new Array<string>(context.input.slides.length).fill('')
  const slideMetadata = new Array<Record<string, unknown>>(context.input.slides.length)
  const models = new Set<string>()
  // ENG-615 — clean text-free backgrounds for the slides that fell back to the template, so the
  // Canva export layers editable text on these instead of OCR-reconstructing one from a composite
  // that already has the text baked in. Read off `render_metadata.layout_metrics[position].backgroundUrl`.
  const fallbackLayoutMetrics: Array<{ position: number; backgroundUrl: string }> = []
  let manifests: CarouselReferenceManifest[] = []
  const requestedModel = params.imageModel ?? (
    referenceMode === 'raw'
      ? DEFAULT_RAW_CAROUSEL_AI_IMAGE_MODEL
      : DEFAULT_CAROUSEL_AI_IMAGE_MODEL
  )
  const typographyMode = params.typographyMode ?? DEFAULT_CAROUSEL_TYPOGRAPHY_MODE
  const perSlideBudgetMs = carouselAiPerSlideBudgetMs(
    context.input.slides.length,
    requestedModel,
  )
  let setupStage = 'materialize_content_references'
  try {
    const contentReferenceUrls = await materializeResolvedContentReferences({
      runId: params.runId,
      variantId: variant.id,
      slides: context.input.slides,
      client: params.serviceClient,
    })
    setupStage = 'build_reference_manifests'
    manifests = await buildCarouselReferenceManifests({
      client: params.serviceClient,
      input: context.input,
      styleReferenceAssetIds: context.styleReferenceAssetIds,
      adHocStyleReferenceUrls: context.adHocStyleReferenceUrls,
      contentReferenceUrls,
      mode: referenceMode,
    })
    setupStage = 'render_slides'

    // ENG-615 — the workspace brand mark for an HTML fallback, downloaded LAZILY: a render with no
    // refusal (the common case) pays no extra network round-trip. The promise is memoized so the
    // concurrent workers share ONE fetch on the first fallback. Absent is fine — satori renders
    // without a logo.
    let fallbackLogoPromise: Promise<Buffer | undefined> | null = null
    const loadFallbackLogo = (): Promise<Buffer | undefined> => {
      if (!fallbackLogoPromise) {
        const brandMarkUrl = context.input.theme.brandMarkUrl
        fallbackLogoPromise = brandMarkUrl
          ? downloadImageAsBase64(brandMarkUrl)
              .then((downloaded) => (downloaded ? Buffer.from(downloaded.base64, 'base64') : undefined))
              .catch(() => undefined)
          : Promise.resolve(undefined)
      }
      return fallbackLogoPromise
    }

    let nextIndex = 0
    const renderNext = async (): Promise<void> => {
      while (nextIndex < context.input.slides.length) {
        const index = nextIndex++
        const slide = context.input.slides[index]
        const manifest = manifests[index]
        const typographyResolution = referenceMode === 'structured'
          ? resolveCarouselHeadingTypography({
              input: context.input,
              slide,
              mode: typographyMode,
            })
          : undefined
        const guidance = typographyResolution
          ? buildCarouselAiGuidanceContract({
              input: context.input,
              slide,
              typographyResolution,
            })
          : undefined
        try {
          // Reuse the production graphic tool. Raw whole-slide defaults to GPT Image 2; operators
          // can still choose another explicit provider or the shared fallback ladder in the UI.
          const result = await generateGraphicImage({
            prompt: referenceMode === 'raw'
              ? buildCarouselAiRawReferencePrompt({
                  input: context.input,
                  slide,
                  manifest,
                  providerCanvas: providerCanvasFor(requestedModel),
                })
              : buildCarouselAiReferencePrompt({
                  input: context.input,
                  slide,
                  manifest,
                  guidance,
                  providerCanvas: providerCanvasFor(requestedModel),
                }),
            model: requestedModel,
            aspectRatio: '4:5',
            seedreamSize: `${WIDTH}x${HEIGHT}`,
            referenceImageUrls: manifest.entries.map((entry) => entry.url),
            referenceLabels: manifest.entries.map((entry) => entry.role),
            // ENG-527 — raw mode follows the reference faithfully, which is the point and also the
            // defect: it copied the reference's own landmarks and people onto unrelated stories in
            // 5 of 6 reproductions. Describing the style in words tells the model which parts are
            // the style, instead of leaving it to infer that from pixels alone. Structured mode is
            // anchored to a detected layout contract and does not need it.
            describeStyleReferences: referenceMode === 'raw',
            budgetMs: perSlideBudgetMs,
            quality: 'medium',
            // The carousel is normalized to 1080x1350 below. Asking GPT Image 2 for 2K only adds
            // provider latency and was the last avoidable source of 180-second foreground aborts.
            resolution: '1K',
          })
          models.add(result.model)
          // ENG-711 — for a 3:4 provider this centre crop removes `cropPxFor(model)` rows top and
          // bottom; the prompt above was built for that canvas, so the safe area survives the crop.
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
              // ENG-422: surfaced as a reason code, not left buried in the trace, so a reviewer can
              // see at a glance that a likeness was removed from this slide's references.
              ...(result.referenceTrace.some((entry) => (entry.facesMasked ?? 0) > 0)
                ? ['reference_faces_masked']
                : []),
              ...(result.referenceTrace.some((entry) => entry.faceScanFailed)
                ? ['reference_face_scan_failed']
                : []),
            ],
            model: result.model,
            requested_model: requestedModel,
            fell_back_from: result.fellBackFrom,
            reference_manifest: sanitizeCarouselReferenceManifest(manifest),
            reference_trace: result.referenceTrace,
            // ENG-422. Two different code paths produce a slide's CONTENT image — a generated one
            // (`ai_fallback`) and a researched photograph (`real_photo`) — and both arrive here as a
            // data URI materialized to the same storage path. Without this the record cannot say
            // which ran, and the question "where did that face come from?" is unanswerable after
            // the fact. It was unanswerable for run 86c897a4, which is why it is recorded now.
            content_asset: {
              asset_type: slide.asset?.assetType,
              reason_code: slide.asset?.reasonCode,
              ...(slide.asset?.sourceUrl ? { source_url: slide.asset.sourceUrl } : {}),
            },
            ...(guidance ? { guidance_contract: guidance } : {}),
            ...(typographyResolution ? { typography_resolution: typographyResolution } : {}),
            reference_mode: referenceMode,
            // ENG-711 — the canvas the painting model was given and what the normalization cut.
            provider_aspect: providerCanvasFor(result.model)
              ? `${GPT_IMAGE_PROVIDER_ASPECT.width}:${GPT_IMAGE_PROVIDER_ASPECT.height}`
              : '4:5',
            crop_px: cropPxFor(result.model),
          }
        } catch (error) {
          // ENG-615 — the image model refused this slide (safety) or failed to render it (timeout,
          // provider error). Do NOT lose the piece: compose THIS slide with the brand template so
          // the card completes with a template-styled slide in the gap. A refusal never gets its
          // prompt shopped to another vendor — that invariant lives in `generateGraphicImage`; this
          // is a different renderer, not a second model.
          const message = error instanceof Error ? error.message : String(error)
          const refused =
            error instanceof GraphicModerationError
            || (error as { name?: string } | null)?.name === 'GraphicModerationError'
          const causeCode = refused ? 'image_model_refused' : 'ai_reference_render_failed'
          try {
            const fallback = await composeHtmlFallbackSlide({
              context,
              slide,
              logo: await loadFallbackLogo(),
            })
            const path = `CarouselVariants/${params.runId}/${variant.id}/slide-${index + 1}.png`
            const { error: uploadError } = await params.serviceClient.storage.from('A47').upload(path, fallback.composite, {
              contentType: 'image/png',
              upsert: true,
            })
            if (uploadError) throw new Error(`fallback upload failed: ${uploadError.message}`)
            urls[index] = params.serviceClient.storage.from('A47').getPublicUrl(path).data.publicUrl
            // The clean background beside the composite, so the editable export prefers it over the
            // flattened composite (which carries baked text).
            const bgPath = `CarouselVariants/${params.runId}/${variant.id}/slide-${index + 1}-bg.png`
            const { error: bgError } = await params.serviceClient.storage.from('A47').upload(bgPath, fallback.background, {
              contentType: 'image/png',
              upsert: true,
            })
            if (!bgError) {
              fallbackLayoutMetrics.push({
                position: slide.position,
                backgroundUrl: params.serviceClient.storage.from('A47').getPublicUrl(bgPath).data.publicUrl,
              })
            }
            models.add('html')
            slideMetadata[index] = {
              position: slide.position,
              status: 'needs_review',
              reason_codes: [
                'html_fallback',
                causeCode,
                ...carouselBrandIsolationReasonCodes(manifest),
              ],
              model: 'html',
              requested_model: requestedModel,
              // `fell_back_from` names the model that declined and why, so "why is this slide a
              // template render?" is answerable from the row. `.model` is the refusing provider on a
              // refusal, else the requested model.
              fell_back_from: [
                { model: refused ? (error as GraphicModerationError).model : requestedModel, error: message },
              ],
              reference_manifest: sanitizeCarouselReferenceManifest(manifest),
              content_asset: {
                asset_type: slide.asset?.assetType,
                reason_code: slide.asset?.reasonCode,
                ...(slide.asset?.sourceUrl ? { source_url: slide.asset.sourceUrl } : {}),
              },
              ...(guidance ? { guidance_contract: guidance } : {}),
              ...(typographyResolution ? { typography_resolution: typographyResolution } : {}),
              reference_mode: referenceMode,
            }
          } catch (fallbackError) {
            // The template rescue itself failed (a satori error, say). This slide is a genuine gap;
            // it counts against `rendered` and the piece fails honestly, naming both causes.
            slideMetadata[index] = {
              position: slide.position,
              status: 'failed',
              reason_codes: refused
                ? ['ai_reference_render_failed', 'image_model_refused']
                : ['ai_reference_render_failed'],
              error: message,
              fallback_error: fallbackError instanceof Error ? fallbackError.message : String(fallbackError),
              requested_model: requestedModel,
              reference_manifest: sanitizeCarouselReferenceManifest(manifest),
              ...(guidance ? { guidance_contract: guidance } : {}),
              ...(typographyResolution ? { typography_resolution: typographyResolution } : {}),
              reference_mode: referenceMode,
            }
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
    console.error('[ai-reference-carousel] setup failed', {
      runId: params.runId,
      variantId: variant.id,
      stage: setupStage,
      errorName: error instanceof Error ? error.name : 'UnknownError',
      message,
      stack: error instanceof Error ? error.stack : undefined,
    })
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
        stage: setupStage,
      },
      renderMetadata: {
        renderer: 'ai_reference',
        version: 1,
        prompt_version: promptVersion,
        generation_strategy: referenceMode === 'raw' ? 'raw_reference_first' : 'structured_reference',
        guidance_mode: referenceMode,
        expected_count: context.input.slides.length,
        error: message,
        error_stage: setupStage,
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
    // ENG-454 — POSITION-ALIGNED, so a failed slide leaves a gap rather than shifting the rest up.
    //
    // This was `urls.filter(Boolean)`, which compacted the array. Proven on prod variant 52c13615
    // (slides 1, 2 and 5 failed): `image_urls[0]` was slide-3.png and `[1]` was slide-4.png. Two
    // slides rendered fine and neither appeared where it belonged, because every consumer pairs by
    // index — `ContentDetailPanel` does `variant.imageUrls[index]`, and the regenerate-slide route
    // does `result.imageUrls[slideIndex]`. That is why a failed render "reads as a styling bug":
    // the pictures were not missing, they were in the wrong places.
    //
    // `select_content_render_variant` already documents this contract and depends on it — its
    // `invalid_url_count` guard looks for exactly these '' entries and could never fire while they
    // were being deleted before the row was written. One change repairs both.
    imageUrls: urls,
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
            // ENG-615 — surfaced at the SUMMARY level (not only per-slide) so the QA panel and the
            // publish gate can see the variant carries a template-rendered slide. Deliberately NOT a
            // hard-blocker: a fallback slide is a valid, shippable slide — the piece completing was
            // the point — it just looks like the template rather than the AI whole-slide.
            //
            // ⚠ Keyed on `models.has('html')`, NOT on `fallbackLayoutMetrics`. `models` gains 'html'
            // the moment a fallback composite uploads; the clean background is a SEPARATE, cosmetic
            // upload for the Canva export. Keying the safety signal on the background would let a
            // transient bg-upload failure drop 'html_fallback' from the summary and auto-publish an
            // unreviewed template slide — the exact thing the routine hold exists to stop.
            ...(models.has('html') ? ['html_fallback'] : []),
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
      prompt_version: promptVersion,
      generation_strategy: referenceMode === 'raw' ? 'raw_reference_first' : 'structured_reference',
      guidance_mode: referenceMode,
      ...(referenceMode === 'structured' ? { typography_mode: typographyMode } : {}),
      width: WIDTH,
      height: HEIGHT,
      expected_count: context.input.slides.length,
      style_reference_asset_ids: context.styleReferenceAssetIds,
      reference_policy: referenceMode === 'raw'
        ? 'raw_style_content_workspace_logo_brand_isolated'
        : 'layout_style_content_workspace_logo_max_4_brand_isolated',
      brand_isolation_policy: 'template_logo_slot_only_workspace_logo_artwork_v1',
      content_reference_policy: 'reuse_resolved_real_or_ai_asset',
      // ENG-615 — only the slides that fell back to the template. The Canva export reads
      // `layout_metrics[position].backgroundUrl` and prefers this clean plate over the flattened
      // composite, so a template slide is not double-texted on export.
      ...(fallbackLayoutMetrics.length > 0 ? { layout_metrics: fallbackLayoutMetrics } : {}),
      // ENG-409 — the subject/event contract and the per-position photo decision. The HTML renderer
      // writes these through `saveSlideUrls`, which this path does not call; without them an
      // ai_reference variant exports by array position, which is the bug the manifest exists to end.
      subject_requirements: context.subjectRequirements.map((requirement) => ({
        position: requirement.position,
        kind: requirement.kind,
        protected_entities: requirement.protectedEntities,
        requires_exact_event: requirement.requiresExactEvent,
        event_label: requirement.eventLabel,
        reason_codes: requirement.reasonCodes,
      })),
      semantic_image_assignments: serializeCarouselSemanticAssignments(context.semanticAssignments),
      image_matcher: {
        model: context.imageMatch.model,
        status: context.imageMatch.status,
        error: context.imageMatch.error,
        gate_results: context.imageMatch.gateResults,
      },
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
    // ENG-454 — POSITION-ALIGNED, so a failed slide leaves a gap rather than shifting the rest up.
    //
    // This was `urls.filter(Boolean)`, which compacted the array. Proven on prod variant 52c13615
    // (slides 1, 2 and 5 failed): `image_urls[0]` was slide-3.png and `[1]` was slide-4.png. Two
    // slides rendered fine and neither appeared where it belonged, because every consumer pairs by
    // index — `ContentDetailPanel` does `variant.imageUrls[index]`, and the regenerate-slide route
    // does `result.imageUrls[slideIndex]`. That is why a failed render "reads as a styling bug":
    // the pictures were not missing, they were in the wrong places.
    //
    // `select_content_render_variant` already documents this contract and depends on it — its
    // `invalid_url_count` guard looks for exactly these '' entries and could never fire while they
    // were being deleted before the row was written. One change repairs both.
    imageUrls: urls,
    variant: final,
    ...(!complete ? { error: `AI-reference render produced ${rendered}/${context.input.slides.length} slides` } : {}),
  }
}
