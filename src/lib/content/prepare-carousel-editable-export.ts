import type { SupabaseClient } from '@supabase/supabase-js'
import { downloadImageAsBase64 } from '@/lib/net/safe-fetch'
import { loadHtmlCarouselContext } from './render-html-carousel'
import {
  patchCarouselRenderVariantMetadata,
  mapCarouselRenderVariant,
} from './carousel-render-variants'
import {
  CAROUSEL_EDITABLE_RECONSTRUCTION_VERSION,
  readCarouselEditableReconstruction,
} from './carousel-editable-reconstruction'
import { analyseReferenceSlide } from './eval/carousel-reference-analysis'
import { createLazyCarouselOcrSession } from './eval/carousel-ocr-worker'
import {
  carouselArtworkBoxes,
  createCarouselCleanPlate,
  isCarouselArtworkMark,
  type CarouselCleanPlateBox,
} from './create-carousel-clean-plate'
import { recoverPrimaryCarouselMediaLayer } from './extract-carousel-media-layer'
import {
  bindDetectedCarouselComponents,
  compilePostRenderEditableManifest,
  ensureEditableManifestContrast,
} from './reconstruct-ai-carousel-slide'
import {
  loadCarouselFontCandidates,
  matchCarouselFont,
  type CarouselFontCandidate,
  type CarouselFontMatch,
} from './match-carousel-font'
import { parseEditableCarouselManifest } from './editable-carousel-manifest'
import { extractCarouselStylizedTextLayer } from './extract-carousel-stylized-text-layer'
import { evaluateCarouselTextReconstruction } from './evaluate-carousel-text-reconstruction'
import type {
  CarouselEditableReconstruction,
  CarouselEditableReconstructionSlide,
} from './carousel-editable-reconstruction'

export interface PrepareCarouselEditableExportResult {
  status: 'ready' | 'partial' | 'failed' | 'duplicate'
  completedSlides: number
  expectedSlides: number
}

function safeError(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).slice(0, 1_000)
}

function residualContent(
  analysis: Awaited<ReturnType<typeof analyseReferenceSlide>>,
  artworkBoxes: CarouselCleanPlateBox[],
): boolean {
  // Marks printed inside a picture are kept on purpose, so they are not leftover copy.
  return analysis.components.some((component) =>
    !isCarouselArtworkMark(component, artworkBoxes)
    && component.evidence.confidence >= 0.62
    && (component.role === 'logo'
      || component.role === 'headline'
      || component.role === 'body'
      || component.role === 'footer'
      || component.role === 'progress'
      || (component.role === 'pill' && component.textPresent !== false)),
  )
}

function recoveryDowngradeReasons(recovery: Awaited<ReturnType<typeof recoverPrimaryCarouselMediaLayer>>): string[] {
  const nonBlocking = new Set(['media_not_detected', 'alpha_mask_rectangular'])
  return recovery.reasonCodes.filter((reason) => !nonBlocking.has(reason))
}

async function createCleanPlateWithRetry(
  params: Parameters<typeof createCarouselCleanPlate>[0],
): Promise<Awaited<ReturnType<typeof createCarouselCleanPlate>>> {
  try {
    return await createCarouselCleanPlate(params)
  } catch (error) {
    const message = safeError(error).toLocaleLowerCase()
    const transient = ['timeout', 'timed out', 'rate limit', '429', '503', 'temporar'].some((token) => message.includes(token))
    if (!transient) throw error
    const retried = await createCarouselCleanPlate(params)
    return { ...retried, reasonCodes: [...retried.reasonCodes, 'clean_plate_retry_used'] }
  }
}

async function uploadDerivedImage(params: {
  client: SupabaseClient
  runId: string
  variantId: string
  position: number
  bytes: Buffer
  name: string
}): Promise<string> {
  const path = `CarouselVariants/${params.runId}/${params.variantId}/editable-v1/slide-${params.position}/${params.name}`
  const { error } = await params.client.storage.from('A47').upload(path, params.bytes, {
    contentType: 'image/png',
    upsert: true,
  })
  if (error) throw new Error(`editable asset upload failed: ${error.message}`)
  return params.client.storage.from('A47').getPublicUrl(path).data.publicUrl
}

async function loadVariant(client: SupabaseClient, variantId: string) {
  const { data, error } = await client
    .from('content_render_variants')
    .select('*')
    .eq('id', variantId)
    .maybeSingle()
  if (error) throw new Error(`editable variant load failed: ${error.message}`)
  if (!data) throw new Error('Editable variant not found')
  return mapCarouselRenderVariant(data as Record<string, unknown>)
}

export async function prepareCarouselEditableExport(params: {
  client: SupabaseClient
  variantId: string
  workflowRunId: string
  requestToken: string
}): Promise<PrepareCarouselEditableExportResult> {
  let variant = await loadVariant(params.client, params.variantId)
  if (variant.method !== 'ai_reference') throw new Error('Only AI-reference variants need reconstruction')
  if (!variant.isSelected || !['pass', 'needs_review'].includes(variant.status)) {
    throw new Error('Selected settled AI-reference variant is required')
  }
  const existing = readCarouselEditableReconstruction(variant.renderMetadata)
  if (existing?.status === 'ready' || existing?.status === 'partial') {
    return {
      status: existing.status,
      completedSlides: existing.completedSlides,
      expectedSlides: existing.expectedSlides,
    }
  }
  const dispatchMarker = `dispatching:${params.requestToken}`
  if (existing?.workflowRunId && existing.workflowRunId !== dispatchMarker && existing.workflowRunId !== params.workflowRunId) {
    return {
      status: 'duplicate',
      completedSlides: existing.completedSlides,
      expectedSlides: existing.expectedSlides,
    }
  }

  const context = await loadHtmlCarouselContext(
    variant.runId,
    params.client,
    variant.clientWorkspaceId,
    { assetResolution: 'stored_only', semanticAssignmentSource: variant.renderMetadata },
  )
  if (!context || context.input.contentOutputId !== variant.contentOutputId) {
    throw new Error('Carousel export context is unavailable')
  }
  if (variant.imageUrls.length !== context.input.slides.length) {
    throw new Error('Selected carousel is missing one or more generated slides')
  }

  const now = new Date().toISOString()
  let reconstruction: CarouselEditableReconstruction = {
    version: CAROUSEL_EDITABLE_RECONSTRUCTION_VERSION,
    status: 'analysing',
    requestedAt: existing?.requestedAt ?? now,
    updatedAt: now,
    workflowRunId: params.workflowRunId,
    completedSlides: 0,
    expectedSlides: context.input.slides.length,
    slides: [],
  }
  variant = await patchCarouselRenderVariantMetadata({
    client: params.client,
    variantId: params.variantId,
    patch: { editable_reconstruction: reconstruction },
  })

  const ocr = createLazyCarouselOcrSession()
  let condensedCandidates: CarouselFontCandidate[] | null = null
  try {
    for (let batchStart = 0; batchStart < context.input.slides.length; batchStart += 2) {
      const batch = context.input.slides.slice(batchStart, batchStart + 2)
      const results = await Promise.all(batch.map(async (slide): Promise<CarouselEditableReconstructionSlide> => {
        const sourceImageUrl = variant.imageUrls[slide.position - 1]
        try {
          const downloaded = await downloadImageAsBase64(sourceImageUrl)
          if (!downloaded) throw new Error('Generated slide could not be downloaded')
          const source = Buffer.from(downloaded.base64, 'base64')
          const analysis = await analyseReferenceSlide({
            buffer: source,
            position: slide.position,
            ocrWorker: ocr.worker,
          })
          if (analysis.status !== 'analysed') throw new Error('Final-output layout analysis failed')

          const clean = await createCleanPlateWithRetry({
            source,
            sourceImageUrl,
            headline: slide.headline,
            analysis,
          })
          const recovery = await recoverPrimaryCarouselMediaLayer({
            source,
            cleanBackground: clean.bytes,
            sourceImageUrl,
            headline: slide.headline,
            analysis,
          }).catch(() => ({
            status: 'fallback' as const,
            reasonCodes: ['media_recovery_failed'],
          }))
          const editableBackground = recovery.status === 'extracted'
            ? recovery.baseBackgroundBytes
            : clean.bytes
          const cleanBackgroundUrl = await uploadDerivedImage({
            client: params.client,
            runId: variant.runId,
            variantId: variant.id,
            position: slide.position,
            bytes: editableBackground,
            name: recovery.status === 'extracted' ? 'base-background.png' : 'clean-background.png',
          })
          const primaryMediaUrl = recovery.status === 'extracted'
            ? await uploadDerivedImage({
                client: params.client,
                runId: variant.runId,
                variantId: variant.id,
                position: slide.position,
                bytes: recovery.mediaBytes,
                name: 'primary-media.png',
              })
            : undefined
          const cleanPlateAnalysis = await analyseReferenceSlide({
            buffer: editableBackground,
            position: slide.position,
            ocrWorker: ocr.worker,
          })
          const fontMatches: Partial<Record<'headline', CarouselFontMatch>> = {}
          const fontMatchReasonCodes: string[] = []
          const headlineBinding = bindDetectedCarouselComponents(analysis, slide)
            .filter((binding) => binding.sourceField === 'headline')
            .sort((left, right) => right.confidence - left.confidence)[0]
          const headlineComponent = headlineBinding
            ? analysis.components[headlineBinding.componentIndex]
            : undefined
          if (headlineComponent?.typography?.family === 'condensed_sans') {
            condensedCandidates ??= await loadCarouselFontCandidates({ category: 'condensed_sans' })
            // Font scoring is an enhancement to the editable reconstruction. A malformed or
            // unsupported catalog face must not discard the clean plate, text geometry, and media
            // layers already recovered for this slide.
            let fontMatchFailed = false
            const match = await matchCarouselFont({
              source,
              box: headlineComponent.box,
              canvas: { width: context.input.width, height: context.input.height },
              text: slide.headline,
              lineCount: headlineComponent.lineCount,
              color: headlineComponent.typography.color,
              referencedFamily: context.input.theme.headingFontResolvedName ?? context.input.theme.headingFont,
              candidates: condensedCandidates,
            }).catch(() => {
              fontMatchFailed = true
              return null
            })
            if (match) fontMatches.headline = match
            if (fontMatchFailed) fontMatchReasonCodes.push('headline_font_match_failed')
          }
          const headlineComponents = bindDetectedCarouselComponents(analysis, slide)
            .filter((binding) => binding.sourceField === 'headline')
            .map((binding) => analysis.components[binding.componentIndex])
            .filter(Boolean)
          const stylizedHeadlineBox = headlineComponents.length > 0
            ? {
                x: Math.min(...headlineComponents.map((component) => component.box.x)),
                y: Math.min(...headlineComponents.map((component) => component.box.y)),
                width: Math.max(...headlineComponents.map((component) => component.box.x + component.box.width))
                  - Math.min(...headlineComponents.map((component) => component.box.x)),
                height: Math.max(...headlineComponents.map((component) => component.box.y + component.box.height))
                  - Math.min(...headlineComponents.map((component) => component.box.y)),
              }
            : undefined
          let stylizedTextFailure: string | null = null
          const stylizedHeadline = headlineComponent?.typography?.family === 'condensed_sans' && stylizedHeadlineBox
            ? await extractCarouselStylizedTextLayer({
                source,
                cleanBackground: editableBackground,
                box: stylizedHeadlineBox,
              }).catch(() => {
                stylizedTextFailure = 'stylized_text_extraction_failed'
                return null
              })
            : null
          const stylizedHeadlineUrl = stylizedHeadline?.status === 'extracted'
            ? await uploadDerivedImage({
                client: params.client,
                runId: variant.runId,
                variantId: variant.id,
                position: slide.position,
                bytes: stylizedHeadline.bytes,
                name: 'stylized-headline.png',
              })
            : undefined
          const headlineReconstruction = stylizedHeadline?.status === 'extracted'
            && fontMatches.headline
            && condensedCandidates
            && headlineComponents.length > 0
            ? await evaluateCarouselTextReconstruction({
                sourceLayer: stylizedHeadline.bytes,
                box: stylizedHeadline.box,
                canvas: { width: context.input.width, height: context.input.height },
                canonicalText: slide.headline,
                components: headlineComponents.map((component) => ({
                  text: component.text,
                  box: component.box,
                  lineCount: component.lineCount,
                })),
                fontMatch: fontMatches.headline,
                candidates: condensedCandidates,
                requestedFontSizePx: headlineComponent?.typography?.sizePx ?? 64,
                lineHeight: headlineComponent?.typography?.lineHeight ?? 1.05,
                letterSpacingEm: headlineComponent?.typography?.letterSpacingEm ?? 0,
                align: headlineComponent?.align ?? 'left',
                // The compiler owns the shared safe-area contract and downgrades a passing visual
                // reconstruction if this detected box violates it.
                insideSafeArea: true,
              }).catch(() => ({
                mode: 'visual_fallback' as const,
                lines: [slide.headline],
                fontFamily: fontMatches.headline!.family,
                fontWeight: fontMatches.headline!.weight,
                fontSizePx: headlineComponent?.typography?.sizePx ?? 64,
                lineHeight: headlineComponent?.typography?.lineHeight ?? 1.05,
                letterSpacingEm: headlineComponent?.typography?.letterSpacingEm ?? 0,
                align: headlineComponent?.align ?? 'left',
                fontMatchScore: fontMatches.headline!.score,
                layoutSimilarity: 0,
                reasonCodes: ['headline_reconstruction_failed'],
              }))
            : undefined
          const compiled = compilePostRenderEditableManifest({
            input: context.input,
            slide,
            total: context.input.slides.length,
            analysis,
            cleanBackgroundUrl,
            primaryMedia: recovery.status === 'extracted' && primaryMediaUrl
              ? {
                  url: primaryMediaUrl,
                  box: recovery.candidate.box,
                  fit: recovery.candidate.fit,
                  confidence: recovery.candidate.confidence,
                }
              : undefined,
            sourceVariantId: variant.id,
            fontMatches,
            headlineReconstruction,
            stylizedHeadline: stylizedHeadline?.status === 'extracted' && stylizedHeadlineUrl
              ? {
                  url: stylizedHeadlineUrl,
                  box: stylizedHeadline.box,
                  confidence: headlineComponent?.evidence.confidence ?? 0,
                }
              : undefined,
          })
          const manifest = await ensureEditableManifestContrast({
            manifest: compiled.manifest,
            cleanBackground: editableBackground,
            input: context.input,
          })
          const reasonCodes = [...new Set([
            ...clean.reasonCodes,
            ...compiled.reasonCodes,
            ...recoveryDowngradeReasons(recovery),
            ...fontMatchReasonCodes,
            ...(stylizedTextFailure ? [stylizedTextFailure] : []),
            ...(stylizedHeadline?.status === 'fallback' ? [stylizedHeadline.reasonCode] : []),
            ...(residualContent(cleanPlateAnalysis, [
              ...carouselArtworkBoxes(analysis),
              ...(recovery.status === 'extracted' ? [recovery.candidate.box] : []),
            ]) ? ['clean_plate_residual_content'] : []),
          ])]
          const blockingReasonCodes = reasonCodes.filter((reason) => reason !== 'clean_plate_retry_used')
          return {
            position: slide.position,
            status: blockingReasonCodes.length > 0 ? 'partial' : 'ready',
            sourceImageUrl,
            cleanBackgroundUrl,
            primaryMediaUrl,
            primaryMediaMethod: recovery.status === 'extracted' ? recovery.mediaMethod : undefined,
            primaryMediaBaseMethod: recovery.status === 'extracted' ? recovery.baseMethod : undefined,
            primaryMediaDiagnostics: recovery.status === 'extracted' ? recovery.alphaDiagnostics : undefined,
            analysis,
            cleanPlateAnalysis,
            sourceBindings: compiled.bindings,
            manifest,
            reasonCodes,
            cleanPlateMethod: clean.method,
          }
        } catch (error) {
          if (sourceImageUrl) {
            return {
              position: slide.position,
              status: 'partial',
              sourceImageUrl,
              sourceBindings: [],
              manifest: parseEditableCarouselManifest({
                manifestVersion: 1,
                revision: 1,
                canvas: {
                  width: context.input.width,
                  height: context.input.height,
                  background: context.input.theme.background,
                },
                provenance: {
                  fixture: 'post_render_reconstruction_v1_flat_fallback',
                  sourceVariantId: variant.id,
                  sourceMethod: 'ai_reference',
                },
                elements: [{
                  id: `slide-${slide.position}-faithful-fallback`,
                  name: 'Original generated slide',
                  type: 'image',
                  src: sourceImageUrl,
                  box: { x: 0, y: 0, width: 1, height: 1 },
                  zIndex: 0,
                  locked: true,
                  origin: 'operator',
                  warnings: ['This slide remains flattened because editable reconstruction failed.'],
                  fit: 'fill',
                  objectPosition: '50% 50%',
                  alt: slide.headline,
                }],
              }),
              reasonCodes: ['editable_reconstruction_slide_fallback', safeError(error)],
            }
          }
          return {
            position: slide.position,
            status: 'failed',
            sourceImageUrl,
            sourceBindings: [],
            reasonCodes: ['editable_reconstruction_slide_failed', safeError(error)],
          }
        }
      }))
      reconstruction = {
        ...reconstruction,
        status: 'reconstructing',
        updatedAt: new Date().toISOString(),
        completedSlides: reconstruction.completedSlides + results.length,
        slides: [...reconstruction.slides, ...results].sort((left, right) => left.position - right.position),
      }
      await patchCarouselRenderVariantMetadata({
        client: params.client,
        variantId: params.variantId,
        patch: { editable_reconstruction: reconstruction },
      })
    }

    const hasFailed = reconstruction.slides.some((slide) => slide.status === 'failed')
    const hasPartial = reconstruction.slides.some((slide) => slide.status === 'partial')
    const hasUsableSlide = reconstruction.slides.some((slide) => slide.manifest)
    const status = hasFailed && !hasUsableSlide ? 'failed' as const
      : hasFailed || hasPartial ? 'partial' as const
        : 'ready' as const
    reconstruction = {
      ...reconstruction,
      status,
      updatedAt: new Date().toISOString(),
      completedAt: new Date().toISOString(),
      ...(hasFailed ? { error: 'One or more slides could not be reconstructed safely.' } : {}),
    }
    await patchCarouselRenderVariantMetadata({
      client: params.client,
      variantId: params.variantId,
      patch: { editable_reconstruction: reconstruction },
    })
    return {
      status,
      completedSlides: reconstruction.completedSlides,
      expectedSlides: reconstruction.expectedSlides,
    }
  } catch (error) {
    reconstruction = {
      ...reconstruction,
      status: 'failed',
      updatedAt: new Date().toISOString(),
      completedAt: new Date().toISOString(),
      error: safeError(error),
    }
    await patchCarouselRenderVariantMetadata({
      client: params.client,
      variantId: params.variantId,
      patch: { editable_reconstruction: reconstruction },
    }).catch(() => undefined)
    return {
      status: 'failed',
      completedSlides: reconstruction.completedSlides,
      expectedSlides: reconstruction.expectedSlides,
    }
  } finally {
    await ocr.terminate().catch(() => undefined)
  }
}
