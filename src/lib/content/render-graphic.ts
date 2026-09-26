/**
 * ENG-708 — paint ONE Graphic from its picture brief, on the carousel's brand plumbing.
 *
 * A Graphic is stored like a one-slide carousel (`carousel_copy.slides[0]` + `picture_brief`), so
 * everything around the painting is the carousel's: the brand identity, theme and style profile
 * come from `loadHtmlCarouselContext`; the STYLE / LOGO references from
 * `buildCarouselReferenceManifests`; the variant row, the storage layout
 * (`A47/CarouselVariants/{runId}/{variantId}/slide-1.png`), the OCR crop + 5 % floor gate and the
 * `select_content_render_variant` auto-select are all reused untouched. What is new is the prompt
 * (brief-led, `graphic-paint-prompt.ts`), the word-check with its one redraw, and a paint plan that
 * splits the render window in two so the redraw has time (the carousel plans one paint per slide).
 * ENG-848 (A8): the first attempt is two paints at once, and the first whose words pass ships
 * (`raceFirstPassingPaint`); the redraw runs only when both mismatch.
 *
 * Three things a carousel does that this deliberately does NOT:
 *  - no content-picture stage (`assetResolution: 'stored_only'`): a diagram or a cover is composed
 *    from the brief, not from a matched photo; a stored real photo still reaches the manifest as
 *    CONTENT and the prompt says when to use it;
 *  - no template rescue: a word past the safe area or a refused paint has no HTML slide to fall
 *    back to — the piece is flagged (`required_copy_outside_safe_area`) or fails, said out loud;
 *  - no second image model on a moderation refusal (the ladder's rule, kept).
 *
 * The returned shape is the carousel renderer's, so `renderCarouselVariantsForRun` needs no new
 * branch beyond the dispatch.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import { MIN_LADDER_RUNG_MS } from '@/lib/ai/graphic-ladder-limits'
import {
  createReferencePrewarm,
  generateGraphicImage,
  GraphicModerationError,
  type GraphicImageResult,
  type GraphicModel,
} from '@/lib/ai/generate-graphic-image'
import { buildGraphicPaintPrompt, GRAPHIC_PAINT_PROMPT_VERSION } from '@/lib/ai/graphic-paint-prompt'
import { pictureBriefWords, readPictureBrief, type PictureBrief } from '@/lib/ai/picture-brief-prompts'
import { resolvePromptSafeMargins } from '@/lib/content/carousel-ai-reference-prompt'
import {
  DEFAULT_RAW_CAROUSEL_AI_IMAGE_MODEL,
  carouselAiProviderWindowMs,
  carouselAiSlidePlan,
  type CarouselAiImageModel,
} from '@/lib/content/carousel-ai-models'
import { brandTokensFor, paintedTextSafeArea } from '@/lib/content/carousel-painted-text'
import {
  buildCarouselReferenceManifests,
  carouselBrandIsolationReasonCodes,
  sanitizeCarouselReferenceManifest,
  type CarouselReferenceManifest,
} from '@/lib/content/carousel-reference-manifest'
import { isNamedPersonSlideAsset } from '@/lib/content/carousel-render-contract'
import {
  completeCarouselRenderVariant,
  createCarouselRenderVariant,
} from '@/lib/content/carousel-render-variants'
import { resolveCarouselSafeAreaContract } from '@/lib/content/carousel-safe-areas'
import { DEFAULT_CAROUSEL_STYLE_PROFILE } from '@/lib/content/carousel-style-profile'
import { createLazyCarouselOcrSession, type LazyCarouselOcrSession } from '@/lib/content/eval/carousel-ocr-worker'
import {
  checkGraphicWords,
  PAINTED_TEXT_CUT_AT_EDGE_CODE,
  PAINTED_TEXT_MISMATCH_CODE,
  WORD_CHECK_UNAVAILABLE_CODE,
  WORD_CHECK_MIN_TIMEOUT_MS,
  WORD_CHECK_TIMEOUT_MS,
  type GraphicWordCheck,
} from '@/lib/content/graphic-word-check'
import { readFormatIntent } from '@/lib/content/format-intent'
import {
  graphicAspectRatioFrom,
  graphicCanvasFor,
  graphicCropPxFor,
  graphicProviderCanvasFor,
  seedreamSizeFor,
} from '@/lib/content/graphic-canvas'
import {
  normalizePaintedSlide,
  paintedTextReasonCodes,
  type RenderAiReferenceCarouselResult,
} from '@/lib/content/render-ai-reference-carousel'
import { loadHtmlCarouselContext } from '@/lib/content/render-html-carousel'
import sharp from 'sharp'
import { brandLogoOverlay } from '@/lib/content/carousel-satori-compositor'
import { downloadImageAsBase64 } from '@/lib/net/safe-fetch'
import type { LogoPlacement } from '@/lib/brand/logo-placement'

/** How many paints a Graphic may spend: the first, and one redraw when the words came out wrong. */
export const GRAPHIC_MAX_PAINT_ATTEMPTS = 2

/**
 * ENG-848 (A8) — the FIRST attempt paints this many candidates at once and keeps the first whose
 * words pass. Prod (26 Sep): 4 of 7 Graphics failed the word check on their first paint and spent
 * ~45 s on a redraw. Two independent paints of the same prompt make "both wrong" far rarer than
 * "one wrong", and the winner is whichever passes first. Same model, same prompt, same budget,
 * same word check; only the paint count doubles (cost approved, Andre 26 Sep).
 */
export const GRAPHIC_FIRST_PASS_CANDIDATES = 2

/** One candidate of the first pass, as it settled before the decision. */
export type GraphicCandidateOutcome<A> =
  | { candidate: number; status: 'painted'; attempt: A }
  | { candidate: number; status: 'failed'; error: unknown }

/**
 * ENG-848 (A8) — run `candidates` paints at once; keep the first whose word check passes.
 *
 * The rules, each the single-paint rule it replaces:
 *  - A candidate whose check is `match` wins at once; the others are abandoned (their provider calls
 *    finish upstream and are ignored — `paint` is told, so it skips its normalise and check). An
 *    abandoned candidate answers `null`.
 *  - A MODERATION REFUSAL from any candidate, before a winner, fails the Graphic as a refusal —
 *    exactly as a refused single paint did. The sibling is NOT kept: its ladder may have reached
 *    another model, and taking a second paint's "yes" after a "no" is the provider-shopping the
 *    ladder refuses (PR #898). A refusal after a winner is irrelevant: the winner never saw it.
 *  - With no `match`, once every candidate has settled: the first whose check was `unavailable`
 *    ships (a single paint whose check was unavailable shipped without a redraw); else the first
 *    `mismatch` is the kept attempt and the caller redraws from ITS misspellings, as before.
 *  - Every candidate failed on availability: the first failure is thrown, as a single paint threw.
 */
export async function raceFirstPassingPaint<A extends { check: GraphicWordCheck }>(params: {
  candidates: number
  paint: (candidate: number, abandoned: () => boolean) => Promise<A | null>
}): Promise<{ kept: A; settled: Array<GraphicCandidateOutcome<A>> }> {
  const settled: Array<GraphicCandidateOutcome<A>> = []
  let decided = false
  const abandoned = () => decided
  return await new Promise((resolve, reject) => {
    let remaining = params.candidates
    const finishIfAllSettled = () => {
      remaining -= 1
      if (remaining > 0 || decided) return
      decided = true
      const painted = settled.flatMap((outcome) => (outcome.status === 'painted' ? [outcome.attempt] : []))
      const kept = painted.find((attempt) => attempt.check.status === 'unavailable')
        ?? painted.find((attempt) => attempt.check.status === 'mismatch')
      if (kept) {
        resolve({ kept, settled })
        return
      }
      const firstFailure = settled.find((outcome) => outcome.status === 'failed')
      reject(firstFailure?.status === 'failed' ? firstFailure.error : new Error('no graphic candidate painted'))
    }
    for (let candidate = 1; candidate <= params.candidates; candidate++) {
      // Started in the same tick: the candidates run concurrently by construction.
      Promise.resolve()
        .then(() => params.paint(candidate, abandoned))
        .then((attempt) => {
          if (decided) return
          if (attempt) {
            settled.push({ candidate, status: 'painted', attempt })
            if (attempt.check.status === 'match') {
              decided = true
              resolve({ kept: attempt, settled })
              return
            }
          }
          finishIfAllSettled()
        }, (error: unknown) => {
          if (decided) return
          settled.push({ candidate, status: 'failed', error })
          if (error instanceof GraphicModerationError) {
            decided = true
            reject(error)
            return
          }
          finishIfAllSettled()
        })
    }
  })
}

/**
 * ENG-708 — the paint plan for one picture with a redraw in reserve.
 *
 * The first paint gets exactly what a carousel slide gets (`carouselAiSlidePlan` on the standard
 * provider window: up to the model's own ceiling plus its availability fallback). The FIRST prod
 * Graphic (Myco 742c87a0) was starved by a plan that halved that window "to leave room for a
 * redraw": 105 s, and GPT Image aborted at the timeout — a redraw reserve is worth nothing when the
 * first paint cannot finish. The redraw is paid for out of what the 600 s render lease has left
 * instead: a Graphic runs no content-picture stage, so the lease that fits an 8-slide deck has room
 * for one picture, a check, a second picture and a second check. Below the ladder floor the redraw
 * is not started — a mismatch is recorded instead of an attempt that would be cut.
 */
export function graphicPaintPlan(params: {
  model: CarouselAiImageModel
  /** The standard provider window (`carouselAiProviderWindowMs`), or undefined with no deadline. */
  windowMs: number | undefined
  /** Everything the lease has left above the route headroom — the redraw's purse. */
  leaseRemainingMs?: number
}): { firstBudgetMs: number; fallbackModels: GraphicModel[]; windowMs: number | undefined } {
  const plan = params.windowMs === undefined
    ? carouselAiSlidePlan(1, params.model)
    : carouselAiSlidePlan(1, params.model, { windowMs: params.windowMs })
  return {
    firstBudgetMs: plan.budgetMs,
    fallbackModels: plan.fallbackModels,
    windowMs: params.leaseRemainingMs ?? params.windowMs,
  }
}

/** Route headroom the carousel keeps between its provider window and the caller's deadline. */
const GRAPHIC_LEASE_HEADROOM_MS = 60_000

interface PaintAttempt {
  result: GraphicImageResult
  normalized: Awaited<ReturnType<typeof normalizePaintedSlide>>
  check: GraphicWordCheck
}

export async function renderGraphicForRun(params: {
  runId: string
  serviceClient: SupabaseClient
  expectedWorkspaceId?: string | null
  imageModel?: CarouselAiImageModel
  deadlineAt?: number
}): Promise<RenderAiReferenceCarouselResult> {
  const startedAt = Date.now()
  const context = await loadHtmlCarouselContext(
    params.runId,
    params.serviceClient,
    params.expectedWorkspaceId,
    { assetResolution: 'stored_only', deadlineAt: params.deadlineAt },
  )
  if (!context) {
    return { ok: false, skipped: true, rendered: 0, total: 0, imageUrls: [], error: 'Not a graphic' }
  }
  const brief = readPictureBrief(
    { graphic_structure: { picture_brief: (context.carouselCopy as { picture_brief?: unknown }).picture_brief } },
  )
  if (!brief) {
    // A Graphic row with no brief must fail loudly, not quietly paint a carousel slide.
    return { ok: false, rendered: 0, total: 1, imageUrls: [], error: 'Graphic has no picture brief' }
  }
  const slide = context.input.slides[0]
  if (!slide) {
    return { ok: false, rendered: 0, total: 1, imageUrls: [], error: 'Graphic has no slide row' }
  }
  const { data: runRow } = await params.serviceClient
    .from('runs')
    .select('client_workspace_id, metadata')
    .eq('id', params.runId)
    .single()
  const run = runRow as { client_workspace_id?: string | null; metadata?: unknown } | null
  const workspaceId = params.expectedWorkspaceId ?? run?.client_workspace_id ?? null
  if (!workspaceId) {
    return { ok: false, rendered: 0, total: 1, imageUrls: [], error: 'Workspace is required' }
  }
  // ENG-708 — the shape the ask named (default 4:5) decides the canvas everything below is measured on.
  const aspectRatio = graphicAspectRatioFrom(readFormatIntent(run?.metadata)?.aspectRatio)
  const canvas = graphicCanvasFor(aspectRatio)

  const requestedModel = params.imageModel ?? DEFAULT_RAW_CAROUSEL_AI_IMAGE_MODEL
  const variant = await createCarouselRenderVariant({
    client: params.serviceClient,
    contentOutputId: context.input.contentOutputId,
    runId: params.runId,
    clientWorkspaceId: workspaceId,
    method: 'ai_reference',
    promptVersion: GRAPHIC_PAINT_PROMPT_VERSION,
  })

  const brandName = context.input.theme.brandName?.trim() ?? ''
  const expectedWords = pictureBriefWords(brief, { brandName })
  const namedPerson = isNamedPersonSlideAsset(slide.asset)
  let stage = 'build_reference_manifests'
  let ocr: LazyCarouselOcrSession | null = null
  let windowMs: number | undefined
  try {
    const [manifest] = await buildCarouselReferenceManifests({
      client: params.serviceClient,
      input: context.input,
      styleReferenceAssetIds: context.styleReferenceAssetIds,
      adHocStyleReferenceUrls: context.adHocStyleReferenceUrls,
      contentReferenceUrls: [slide.resolvedImageUrl],
      mode: 'raw',
    })
    stage = 'plan'
    const providerWindowMs = carouselAiProviderWindowMs({ deadlineAt: params.deadlineAt })
    const leaseRemainingMs = params.deadlineAt === undefined
      ? undefined
      : Math.max(0, params.deadlineAt - Date.now() - GRAPHIC_LEASE_HEADROOM_MS)
    const plan = graphicPaintPlan({ model: requestedModel, windowMs: providerWindowMs, leaseRemainingMs })
    windowMs = plan.windowMs
    if (plan.firstBudgetMs < MIN_LADDER_RUNG_MS) {
      stage = 'out_of_time_before_painting'
      throw new Error(`Out of time before painting: ${windowMs ?? 0} ms of the provider window left`)
    }

    ocr = createLazyCarouselOcrSession()
    ocr.warmUp()
    const brandTokens = brandTokensFor(brandName)
    const hasBrandMark = Boolean(context.input.theme.brandMarkUrl?.trim())
    const safeContract = paintedTextSafeArea(resolveCarouselSafeAreaContract({
      profile: context.input.styleProfile ?? DEFAULT_CAROUSEL_STYLE_PROFILE,
      slide,
      canvas,
      hasBrandMark,
      logoPlacement: context.input.theme.logoPlacement,
      copySample: expectedWords.join(' '),
    }))
    const promptFor = (model: string, misspelled: string[]) => {
      const providerCanvas = graphicProviderCanvasFor(model, aspectRatio)
      const { px, trim } = resolvePromptSafeMargins({
        canvas,
        margins: safeContract.margins,
        providerCanvas,
      })
      return buildGraphicPaintPrompt({
        brief,
        manifest,
        brandName,
        canvas,
        safeMarginsPx: px,
        trim,
        namedPerson,
        misspelled,
        logoPlacement: context.input.theme.logoPlacement,
      })
    }

    stage = 'paint'
    // ENG-848 (A8) — the first pass's candidates (and a redraw) share their style references: one
    // fetch, one description and one face scan, taken by every paint (`createReferencePrewarm`).
    const referencePrewarm = createReferencePrewarm()
    const styleUrls = manifest.entries.filter((entry) => entry.role === 'style').map((entry) => entry.url)
    if (styleUrls.length > 0) referencePrewarm.warm(styleUrls, 'style', { describeStyle: true })
    const paintOnce = async (paint: {
      budgetMs: number
      fallbackModels: GraphicModel[]
      misspelled: string[]
      abandoned?: () => boolean
    }): Promise<PaintAttempt | null> => {
      const result = await generateGraphicImage({
        prompt: (model) => promptFor(model, paint.misspelled),
        model: requestedModel,
        aspectRatio,
        seedreamSize: seedreamSizeFor(canvas),
        referenceImageUrls: manifest.entries.map((entry) => entry.url),
        referenceLabels: manifest.entries.map((entry) => entry.role),
        describeStyleReferences: true,
        referencePrewarm,
        budgetMs: paint.budgetMs,
        fallbackModels: paint.fallbackModels,
        quality: 'medium',
        resolution: '1K',
      })
      // A sibling already passed: this picture will never ship, so spend no OCR or check on it.
      if (paint.abandoned?.()) return null
      const normalized = await normalizePaintedSlide({
        bytes: result.bytes,
        ocr: ocr?.worker ?? null,
        contract: safeContract,
        brandTokens,
        target: canvas,
      })
      if (paint.abandoned?.()) return null
      const checkBudget = windowMs === undefined
        ? WORD_CHECK_TIMEOUT_MS
        : Math.max(0, windowMs - (Date.now() - startedAt))
      const check = await checkGraphicWords(normalized.png, {
        expected: expectedWords,
        allowed: brandName ? [brandName] : [],
        wordless: brief.wordless,
        timeoutMs: Math.max(checkBudget, 0) >= WORD_CHECK_MIN_TIMEOUT_MS ? checkBudget : 0,
      })
      return { result, normalized, check }
    }

    // Attempt 1: the candidates at once, each on the full first-paint plan (fallback included).
    const firstPass = await raceFirstPassingPaint({
      candidates: GRAPHIC_FIRST_PASS_CANDIDATES,
      paint: (_candidate, abandoned) => paintOnce({
        budgetMs: plan.firstBudgetMs,
        fallbackModels: plan.fallbackModels,
        misspelled: [],
        abandoned,
      }),
    })
    const attempts: Array<PaintAttempt & { attemptNumber: number; candidate?: number }> = firstPass.settled
      .flatMap((outcome) => (outcome.status === 'painted'
        ? [{ ...outcome.attempt, attemptNumber: 1, candidate: outcome.candidate }]
        : []))
    const firstPassFailures = firstPass.settled.flatMap((outcome) => (outcome.status === 'failed'
      ? [{ candidate: outcome.candidate, error: outcome.error instanceof Error ? outcome.error.message : String(outcome.error) }]
      : []))
    let final: PaintAttempt = firstPass.kept
    // Attempt 2: the redraw, exactly as before — only when the kept first-pass picture mismatched
    // (so every candidate did), told the kept picture's misspellings, with no fallback model.
    if (firstPass.kept.check.status === 'mismatch' && GRAPHIC_MAX_PAINT_ATTEMPTS > 1) {
      const kept = firstPass.kept.check
      const misspelled = [...kept.misspelled, ...kept.missing, ...kept.unexpectedText].slice(0, 12)
      const elapsed = Date.now() - startedAt
      const remaining = windowMs === undefined ? undefined : Math.max(0, windowMs - elapsed)
      const budgetMs = Math.min(plan.firstBudgetMs, Math.max(0, (remaining ?? plan.firstBudgetMs) - WORD_CHECK_TIMEOUT_MS))
      if (budgetMs >= MIN_LADDER_RUNG_MS) {
        const redraw = await paintOnce({ budgetMs, fallbackModels: [], misspelled })
        if (redraw) {
          attempts.push({ ...redraw, attemptNumber: 2 })
          final = redraw
        }
      }
    }

    stage = 'upload'
    // The redraw, when there was one, is what ships: a redraw that still mismatches is flagged, not
    // replaced by the first attempt (which mismatched too). Otherwise the first pass's kept picture.
    // ENG-803 — the brand set where its logo goes: stamp the exact file there now, AFTER the word
    // check (the logo must not read as unexpected text) and on the kept canvas (it cannot be trimmed).
    const stamp = await stampGraphicLogo({
      png: final.normalized.png,
      manifest,
      canvas,
      brandMarkUrl: context.input.theme.brandMarkUrl,
      logoPlacement: context.input.theme.logoPlacement,
    })
    const path = `CarouselVariants/${params.runId}/${variant.id}/slide-1.png`
    const { error: uploadError } = await params.serviceClient.storage.from('A47').upload(path, stamp.png, {
      contentType: 'image/png',
      upsert: true,
    })
    if (uploadError) throw new Error(`upload failed: ${uploadError.message}`)
    const url = params.serviceClient.storage.from('A47').getPublicUrl(path).data.publicUrl

    const wordCheckCodes = final.check.status === 'mismatch'
      ? [PAINTED_TEXT_MISMATCH_CODE]
      : final.check.status === 'unavailable'
        ? [WORD_CHECK_UNAVAILABLE_CODE]
        : []
    const outsideSafeArea = final.normalized.verdict?.status === 'outside_safe_area'
    // ENG-733 — the judge's edge reading stands beside the OCR gate's: it sees the display type the gate cannot.
    const cutAtEdge = final.check.status === 'unavailable' ? [] : final.check.cutAtEdge
    const slideRecord = {
      position: 1,
      status: 'needs_review',
      reason_codes: [
        'ai_generated_whole_slide',
        ...(final.result.fellBackFrom.length > 0 ? ['provider_fallback'] : []),
        ...(outsideSafeArea ? ['required_copy_outside_safe_area'] : paintedTextReasonCodes(final.normalized.geometry)),
        ...wordCheckCodes,
        ...(cutAtEdge.length > 0 ? [PAINTED_TEXT_CUT_AT_EDGE_CODE] : []),
        ...carouselBrandIsolationReasonCodes(manifest),
        ...stamp.reasonCodes,
        ...(final.result.referenceTrace.some((entry) => (entry.facesMasked ?? 0) > 0) ? ['reference_faces_masked'] : []),
      ],
      model: final.result.model,
      requested_model: requestedModel,
      fell_back_from: final.result.fellBackFrom,
      reference_manifest: sanitizeCarouselReferenceManifest(manifest),
      reference_trace: final.result.referenceTrace,
      reference_mode: 'raw',
      provider_aspect: (() => {
        const providerCanvas = graphicProviderCanvasFor(final.result.model, aspectRatio)
        return providerCanvas ? `${providerCanvas.aspect.width}:${providerCanvas.aspect.height}` : aspectRatio
      })(),
      crop_px: graphicCropPxFor(final.result.model, aspectRatio),
      text_geometry: final.normalized.geometry,
      // ENG-708 — the word-check record: every attempt's verdict, so "why is this needs_review?"
      // and "did the redraw help?" are both answerable from the row.
      word_check: {
        expected_words: expectedWords,
        wordless: brief.wordless,
        attempts: attempts.map((entry) => ({
          attempt: entry.attemptNumber,
          // ENG-848 (A8) — which first-pass candidate this was, and whether it is the one that shipped.
          ...(entry.candidate !== undefined ? { candidate: entry.candidate } : {}),
          ...(entry.result === final.result ? { shipped: true } : {}),
          model: entry.result.model,
          verdict: entry.check.status,
          ...(entry.check.status === 'mismatch'
            ? { misspelled: entry.check.misspelled, missing: entry.check.missing, unexpected_text: entry.check.unexpectedText }
            : {}),
          ...(entry.check.status === 'unavailable' ? { reason: entry.check.reason } : { cut_at_edge: entry.check.cutAtEdge }),
        })),
      },
    }
    const summaryCodes = Array.from(new Set([
      'ai_generated_whole_slide',
      ...slideRecord.reason_codes.filter((code) => code !== 'ai_generated_whole_slide'),
    ]))
    const completed = await completeCarouselRenderVariant({
      client: params.serviceClient,
      variantId: variant.id,
      status: 'needs_review',
      imageUrls: [url],
      model: final.result.model,
      qaSnapshot: {
        version: 1,
        status: 'needs_review',
        renderedCount: 1,
        expectedCount: 1,
        reasonCodes: summaryCodes,
        safeSummary: safeSummaryFor(final.check, outsideSafeArea, brief, cutAtEdge),
        slides: [slideRecord],
      },
      renderMetadata: {
        renderer: 'ai_reference',
        graphic: true,
        version: 1,
        prompt_version: GRAPHIC_PAINT_PROMPT_VERSION,
        generation_strategy: 'graphic_brief',
        guidance_mode: 'raw',
        width: canvas.width,
        height: canvas.height,
        // A numeric STRING: `select_content_render_variant` reads it as `^[1-9][0-9]*$`.
        expected_count: '1',
        aspect_ratio: aspectRatio,
        style_reference_asset_ids: context.styleReferenceAssetIds,
        reference_policy: 'raw_style_content_workspace_logo_brand_isolated',
        brand_isolation_policy: 'template_logo_slot_only_workspace_logo_artwork_v1',
        generation_tool: 'generateGraphicImage',
        requested_model: requestedModel,
        provider_ladder: [requestedModel, ...plan.fallbackModels],
        paint_attempts: attempts.length,
        // ENG-848 (A8) — the first pass painted this many at once. A candidate that failed on
        // availability is named; one abandoned because a sibling passed is absent from
        // `word_check.attempts` (it was never checked).
        first_pass_candidates: GRAPHIC_FIRST_PASS_CANDIDATES,
        ...(firstPassFailures.length > 0 ? { first_pass_failures: firstPassFailures } : {}),
        first_paint_budget_ms: plan.firstBudgetMs,
        provider_window_ms: windowMs ?? null,
        picture_brief: brief,
        slides: [slideRecord],
      },
    })
    return {
      ok: true,
      rendered: 1,
      total: 1,
      imageUrls: [url],
      variant: completed,
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    const refused = error instanceof GraphicModerationError
    console.error('[graphic] render failed', {
      runId: params.runId,
      variantId: variant.id,
      stage,
      errorName: error instanceof Error ? error.name : 'UnknownError',
      message,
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
        expectedCount: 1,
        reasonCodes: ['missing_rendered_slide', refused ? 'image_model_refused' : 'ai_reference_render_failed'],
        safeSummary: refused
          ? 'The image model declined to paint this graphic. Nothing was substituted; rephrase the request or choose a different picture.'
          : 'The graphic could not be painted.',
        error: message,
        stage,
      },
      renderMetadata: {
        renderer: 'ai_reference',
        graphic: true,
        version: 1,
        prompt_version: GRAPHIC_PAINT_PROMPT_VERSION,
        generation_strategy: 'graphic_brief',
        guidance_mode: 'raw',
        expected_count: '1',
        aspect_ratio: aspectRatio,
        width: canvas.width,
        height: canvas.height,
        error: message,
        error_stage: stage,
        provider_window_ms: windowMs ?? null,
      },
    })
    return { ok: false, rendered: 0, total: 1, imageUrls: [], variant: failed, error: message }
  } finally {
    await ocr?.terminate()
  }
}

function safeSummaryFor(check: GraphicWordCheck, outsideSafeArea: boolean, brief: PictureBrief, cutAtEdge: string[] = []): string {
  const parts: string[] = []
  if (check.status === 'mismatch') {
    const named = [...check.misspelled, ...check.missing, ...check.unexpectedText].slice(0, 4)
    parts.push(
      brief.wordless
        ? `The picture carries words it should not (${named.map((w) => `"${w}"`).join(', ')}) — check it before approving.`
        : `The words on the picture need a check: ${named.map((w) => `"${w}"`).join(', ')} did not come out as written, even after a redraw.`,
    )
  } else if (check.status === 'unavailable') {
    parts.push(`The words on the picture were not checked (${check.reason}) — read them before approving.`)
  } else {
    parts.push(brief.wordless ? 'Wordless graphic painted; no stray text found.' : 'Graphic painted; every word matched the brief.')
  }
  if (outsideSafeArea) parts.push('Some text sits inside the edge margin.')
  if (cutAtEdge.length > 0) {
    parts.push(`Text is cut off at the edge of the picture: ${cutAtEdge.slice(0, 3).map((line) => `"${line}"`).join(', ')} — check it before approving.`)
  }
  return parts.join(' ')
}

/**
 * ENG-803 — stamp the workspace logo onto a painted Graphic at the brand's chosen spot. A logo that
 * cannot be fetched leaves the picture unstamped and says so (`workspace_logo_stamp_failed`).
 */
async function stampGraphicLogo(params: {
  png: Buffer
  manifest: CarouselReferenceManifest
  canvas: { width: number; height: number }
  brandMarkUrl?: string
  logoPlacement?: LogoPlacement | null
}): Promise<{ png: Buffer; reasonCodes: string[] }> {
  if (!params.manifest.logoStamped || !params.brandMarkUrl) return { png: params.png, reasonCodes: [] }
  try {
    const downloaded = await downloadImageAsBase64(params.brandMarkUrl)
    const layer = downloaded
      ? await brandLogoOverlay({
          logo: Buffer.from(downloaded.base64, 'base64'),
          width: params.canvas.width,
          height: params.canvas.height,
          logoPlacement: params.logoPlacement,
        })
      : null
    if (!layer) return { png: params.png, reasonCodes: ['workspace_logo_stamp_failed'] }
    return { png: await sharp(params.png).composite([layer]).png().toBuffer(), reasonCodes: [] }
  } catch (error) {
    console.warn('[render-graphic] logo stamp failed', error instanceof Error ? error.message : String(error))
    return { png: params.png, reasonCodes: ['workspace_logo_stamp_failed'] }
  }
}
