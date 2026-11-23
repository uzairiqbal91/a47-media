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
 *  - no second image model on a moderation refusal (the ladder's rule, kept), except a likeness of a named real
 *    person (ENG-2231 PR C, the same narrow exception as the carousel's, `likeness-second-model.ts`).
 *
 * ENG-2231 PR C (Andre, 22 Nov) — a Graphic whose brief asks the picture to show a real, named person follows the
 * carousel's rules: a stored real photo first; else a likeness of them (photo-real, or drawn in a drawn look) with
 * the small "AI-generated image" label, `ai_person_likeness` (held for a person before any unattended publish) and
 * the caption line; a refusal tries one other model, and both refusing gives a picture with no person and a note.
 * A name the classifier cannot place keeps the figure ban and holds the graphic (`picture_note_person_unconfirmed`).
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
import { classifyCarouselEntities } from '@/lib/content/carousel-entity-classifier'
import { checkGeneratedFigure, FIGURE_CHECK_TIMEOUT_MS } from '@/lib/content/generated-figure-check'
import { LEGACY_SOURCE_ORDER_ASSIGNMENT_CODE } from '@/lib/content/carousel-semantic-assignment'
import { carouselEntityKey, classifiedKind, looksLikePersonName, pictureNotePhrases, redactProtectedPersonNames, requestedLikenessNames, unconfirmedNoteNames } from '@/lib/content/carousel-subject-requirement'
import { noPhotoPictureRegister } from '@/lib/content/carousel-qa-snapshot'
import {
  AI_IMAGE_LABEL_FAILED_CODE,
  AI_PERSON_LIKENESS_CODE,
  PICTURE_NOTE_PERSON_UNCONFIRMED_CODE,
  PICTURE_PERSON_UNDECIDED_CODE,
  personLikenessNames,
  type PersonLikenessDepiction,
} from '@/lib/content/no-photo-picture-subject'
import { stampAiImageLabel } from '@/lib/content/ai-image-label'
import {
  AI_PERSON_LIKENESS_REFUSED_CODE,
  likenessRefusal,
  likenessRefusedWhy,
  likenessSecondModel,
  likenessSecondModelFits,
  LIKENESS_SECOND_MODEL_USAGE_TAG,
  type LikenessModelFallback,
  type LikenessSecondOutcome,
} from '@/lib/ai/likeness-second-model'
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
import { raceFirstPassingPaint } from '@/lib/content/race-first-passing-paint'
import sharp from 'sharp'
import { brandLogoOverlay } from '@/lib/content/carousel-satori-compositor'
import { downloadImageAsBase64 } from '@/lib/net/safe-fetch'
import type { LogoPlacement } from '@/lib/brand/logo-placement'
import { withCostAttribution } from '@/lib/ai/cost-attribution-context'
import { runCostAttribution } from '@/lib/costs/attribution'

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

// ENG-1609 — every vendor call painting this Graphic is recorded against its run (its workspace and
// agent task are added once the row is read).
export async function renderGraphicForRun(params: Parameters<typeof renderGraphicForRunInScope>[0]): ReturnType<typeof renderGraphicForRunInScope> {
  return withCostAttribution({ runId: params.runId, workspaceId: params.expectedWorkspaceId ?? null }, () => renderGraphicForRunInScope(params))
}

async function renderGraphicForRunInScope(params: {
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
  // ENG-2231 PR C — the real person the brief asks the picture to show. A stored real photo comes first (it reaches
  // the manifest as CONTENT); otherwise the brief's visual direction is classified like an editor's picture note.
  // Not under the ENG-2233 sketch policy (`illustrations_with_people`): the carousel paints no likeness there either.
  // ENG-2231 (staging 22 Nov, Graphic 32673d06): a stored-only replay with no stored manifest pairs the run's source
  // photo N with slide N. That positional GUESS (the story's unrelated first photo) is no real photo of anyone the
  // brief names, so it never switches the person rules off, and a picture of a named person never takes it as CONTENT.
  const storedPhotoIsGuess = Boolean(slide.resolvedImageUrl)
    && (slide.asset?.reasonCodes ?? []).includes(LEGACY_SOURCE_ORDER_ASSIGNMENT_CODE)
  const hasRealPhoto = Boolean(slide.resolvedImageUrl) && slide.asset?.assetType === 'real_photo' && !storedPhotoIsGuess
  const sketchPolicy = context.photoPolicy === 'illustrations_with_people'
  const personRulesApply = !hasRealPhoto && !sketchPolicy
  const personPhrases = personRulesApply ? pictureNotePhrases(brief.visual_direction) : []
  // The context's own classification is reused (free); only the phrases it does not place are asked about.
  const knownKinds = context.subjectEntityClassification?.status === 'classified' ? context.subjectEntityClassification.kinds : undefined
  // Classifier keys are normalized (lower case): look the phrase up the same way, or the free reuse never hits.
  const unknownPhrases = personPhrases.filter((phrase) => !knownKinds || !(carouselEntityKey(phrase) in knownKinds))
  const personClassification = unknownPhrases.length > 0
    ? await classifyCarouselEntities({
        phrases: unknownPhrases,
        articleTitle: context.articleTitle,
        articleSummary: context.articleSummary,
        deadlineAt: params.deadlineAt,
      })
    : null
  const entityKinds = knownKinds || personClassification?.status === 'classified'
    ? { ...(knownKinds ?? {}), ...(personClassification?.status === 'classified' ? personClassification.kinds : {}) }
    : undefined
  const likenessNames = personRulesApply ? requestedLikenessNames(brief.visual_direction, entityKinds) : []
  // Every graphic has a visual direction, often with places and firms in it: only a PERSON-SHAPED name nobody could
  // place keeps the ban and holds the graphic ("Dubai Metro" with the classifier down is not a possible person).
  const unconfirmedNames = personRulesApply && likenessNames.length === 0
    ? unconfirmedNoteNames(brief.visual_direction, entityKinds).filter(looksLikePersonName)
    : []
  const depiction: PersonLikenessDepiction = noPhotoPictureRegister({
    photoPolicy: context.photoPolicy,
    noIllustrations: context.noIllustrations,
  }) === 'photographic' ? 'photo_real' : 'drawn'
  const askedLikeness = likenessNames.length > 0 ? { names: likenessNames, depiction } : null
  const namedPerson = isNamedPersonSlideAsset(slide.asset) || unconfirmedNames.length > 0
  /** The names a no-person paint must not see: the picture's subject is redacted, never painted under a ban. */
  const redactedNames = [...likenessNames, ...unconfirmedNames]
  /**
   * A person-shaped name in the brief that the classifier did not place as something else (a firm, a place): the
   * post-paint check looks for one when nothing else was decided.
   */
  const briefPersonNames = pictureNotePhrases(brief.visual_direction).filter((phrase) => {
    if (!looksLikePersonName(phrase)) return false
    const kind = classifiedKind(phrase, entityKinds)
    return kind === undefined || kind === 'person' || kind === 'unsure'
  })
  /** The decision on the record, so a reviewer (and the next staging test) can see why. */
  const personDecision: Record<string, unknown> = {
    named: briefPersonNames,
    rules_applied: personRulesApply,
    real_photo: hasRealPhoto ? 'stored' : storedPhotoIsGuess ? 'positional_guess_ignored' : 'none',
    ...(sketchPolicy ? { sketch_policy: true } : {}),
    classification: personClassification?.status ?? (knownKinds ? 'from_context' : 'not_asked'),
    likeness: likenessNames,
    unconfirmed: unconfirmedNames,
  }
  // The positional guess was never chosen for this picture: it never reaches the painter as CONTENT (it would be
  // painted in, or fight the brief). The manifest builder falls back to the slide's own photo, so the slide it is
  // handed carries none.
  const dropGuessedPhoto = storedPhotoIsGuess
  const manifestInput = dropGuessedPhoto
    ? { ...context.input, slides: context.input.slides.map((entry, index) => (index === 0 ? { ...entry, resolvedImageUrl: undefined } : entry)) }
    : context.input
  if (dropGuessedPhoto) personDecision.content_photo = 'guess_dropped'
  let stage = 'build_reference_manifests'
  let ocr: LazyCarouselOcrSession | null = null
  let windowMs: number | undefined
  try {
    const [manifest] = await buildCarouselReferenceManifests({
      client: params.serviceClient,
      input: manifestInput,
      styleReferenceAssetIds: context.styleReferenceAssetIds,
      adHocStyleReferenceUrls: context.adHocStyleReferenceUrls,
      contentReferenceUrls: [dropGuessedPhoto ? undefined : slide.resolvedImageUrl],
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
      // ENG-1539 — a Graphic is one picture, not a carousel slide: no slide counter, no carousel zone.
      instagramEnforcement: 'advisory',
    }))
    const promptFor = (model: string, misspelled: string[], person: GraphicPerson) => {
      const providerCanvas = graphicProviderCanvasFor(model, aspectRatio)
      const { px, trim } = resolvePromptSafeMargins({
        canvas,
        margins: safeContract.margins,
        providerCanvas,
      })
      return buildGraphicPaintPrompt({
        // ENG-2231 PR C review — a paint that must show no person never reads the person's name in its brief: a
        // "portrait of X" under a figure ban is refused again, or painted against the ban.
        brief: !person.likeness && person.ban && redactedNames.length > 0
          ? { ...brief, visual_direction: redactProtectedPersonNames(brief.visual_direction, redactedNames) }
          : brief,
        manifest,
        brandName,
        canvas,
        safeMarginsPx: px,
        trim,
        namedPerson: person.likeness ? false : person.ban,
        ...(person.likeness ? { likeness: person.likeness } : {}),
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
      model: CarouselAiImageModel | GraphicModel
      budgetMs: number
      fallbackModels: GraphicModel[]
      misspelled: string[]
      person: GraphicPerson
      usageTag: string
      abandoned?: () => boolean
    }): Promise<PaintAttempt | null> => {
      const result = await generateGraphicImage({
        prompt: (model) => promptFor(model, paint.misspelled, paint.person),
        model: paint.model as CarouselAiImageModel,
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
        usageTag: paint.usageTag,
        attribution: runCostAttribution(params.runId, { ...run, client_workspace_id: workspaceId }),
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
        attribution: runCostAttribution(params.runId, { ...run, client_workspace_id: workspaceId }),
      })
      return { result, normalized, check }
    }

    /** The whole paint of one picture: the first pass's candidates at once, and the redraw when every one mismatched. */
    const paintPicture = async (paint: {
      model: CarouselAiImageModel | GraphicModel
      fallbackModels: GraphicModel[]
      budgetMs: number
      person: GraphicPerson
      usageTag: string
      /** Whether a mismatch may be redrawn (never on the likeness's second model: tried ONCE). */
      redraw?: boolean
    }) => {
      // Attempt 1: the candidates at once, each on the full first-paint plan (fallback included). ENG-2231 PR C
      // review — a likeness is never hedged (`critical-invariants.md`): one paint, as on a carousel slide.
      const firstPass = await raceFirstPassingPaint({
        candidates: paint.person.likeness ? 1 : GRAPHIC_FIRST_PASS_CANDIDATES,
        paint: (_candidate, abandoned) => paintOnce({
          model: paint.model,
          budgetMs: paint.budgetMs,
          fallbackModels: paint.fallbackModels,
          misspelled: [],
          person: paint.person,
          usageTag: paint.usageTag,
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
      if (firstPass.kept.check.status === 'mismatch' && GRAPHIC_MAX_PAINT_ATTEMPTS > 1 && paint.redraw !== false) {
        const kept = firstPass.kept.check
        // ENG-1366 — a line painted twice is named to the redraw too.
        const misspelled = [...kept.misspelled, ...kept.missing, ...kept.unexpectedText, ...(kept.repeated ?? []).map((line) => `${line} (painted twice; paint it once)`)].slice(0, 12)
        const elapsed = Date.now() - startedAt
        const remaining = windowMs === undefined ? undefined : Math.max(0, windowMs - elapsed)
        const budgetMs = Math.min(paint.budgetMs, Math.max(0, (remaining ?? paint.budgetMs) - WORD_CHECK_TIMEOUT_MS))
        if (budgetMs >= MIN_LADDER_RUNG_MS) {
          // ENG-2231 PR C review — a REFUSED redraw of a likeness keeps the likeness already painted (its mismatch is
          // flagged, as any mismatch is); it never throws away a finished picture.
          const redraw = await paintOnce({ model: paint.model, budgetMs, fallbackModels: [], misspelled, person: paint.person, usageTag: paint.usageTag })
            .catch((error: unknown) => {
              if (paint.person.likeness && likenessRefusal(error, String(paint.model))) return null
              throw error
            })
          if (redraw) {
            attempts.push({ ...redraw, attemptNumber: 2 })
            final = redraw
          }
        }
      }
      return { attempts, firstPassFailures, final }
    }

    const firstPerson: GraphicPerson = { likeness: askedLikeness, ban: namedPerson }
    /** What the lease has left for a further paint (the first-paint budget when there is no deadline). */
    const leftMs = () => (windowMs === undefined ? plan.firstBudgetMs : Math.max(0, windowMs - (Date.now() - startedAt)))
    let shippedLikeness = askedLikeness
    let likenessFallback: LikenessModelFallback | undefined
    let likenessGaveUp: string | undefined
    let likenessRefusedBy: { refused_by: string; refused_models: string[]; error: string } | undefined
    let painted: Awaited<ReturnType<typeof paintPicture>>
    try {
      painted = await paintPicture({ model: requestedModel, fallbackModels: plan.fallbackModels, budgetMs: plan.firstBudgetMs, person: firstPerson, usageTag: 'graphic.paint' })
    } catch (error) {
      // ENG-2231 PR C — only a REFUSED likeness goes further; every other failure fails the graphic as before.
      const refusal = askedLikeness ? likenessRefusal(error) : null
      if (!askedLikeness || !refusal) throw error
      likenessRefusedBy = { refused_by: refusal.refusedBy, refused_models: refusal.refusedModels, error: (error instanceof Error ? error.message : String(error)).slice(0, 300) }
      const second = likenessSecondModel(refusal.refusedBy)
      let outcome: LikenessSecondOutcome = refusal.refusedModels.includes(second) ? 'refused' : 'skipped'
      let secondPainted: Awaited<ReturnType<typeof paintPicture>> | undefined
      if (outcome === 'skipped' && likenessSecondModelFits(leftMs(), WORD_CHECK_MIN_TIMEOUT_MS)) {
        stage = 'paint_likeness_second_model'
        try {
          secondPainted = await paintPicture({
            model: second,
            fallbackModels: [],
            budgetMs: Math.min(plan.firstBudgetMs, leftMs() - WORD_CHECK_MIN_TIMEOUT_MS),
            person: firstPerson,
            usageTag: LIKENESS_SECOND_MODEL_USAGE_TAG,
            redraw: false,
          })
          likenessFallback = { refused_by: refusal.refusedBy, made_by: secondPainted.final.result.model }
        } catch (secondError) {
          outcome = likenessRefusal(secondError, second) ? 'refused' : 'failed'
        }
      }
      if (secondPainted) {
        painted = secondPainted
      } else {
        // Both refused (or no time for the second): the picture shows no person, under the figure ban, and says why.
        likenessGaveUp = likenessRefusedWhy(personLikenessNames(askedLikeness.names), refusal.refusedBy, second, outcome)
        shippedLikeness = null
        if (!likenessSecondModelFits(leftMs(), WORD_CHECK_MIN_TIMEOUT_MS)) throw error
        stage = 'paint_without_person'
        painted = await paintPicture({
          model: requestedModel,
          fallbackModels: plan.fallbackModels,
          budgetMs: Math.min(plan.firstBudgetMs, leftMs() - WORD_CHECK_MIN_TIMEOUT_MS),
          person: { likeness: null, ban: true },
          usageTag: 'graphic.paint',
        })
      }
    }
    const { attempts, firstPassFailures } = painted
    const final: PaintAttempt = painted.final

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
    // ENG-2231 PR C — a likeness of a real person carries the small "AI-generated image" label, clear of the words
    // and the logo; one that could not be drawn is a review code.
    const label = shippedLikeness
      ? await stampAiImageLabel(stamp.png, {
          avoid: [
            // ENG-2294 — the word boxes are normalized (0–1); the label's are pixels.
            ...(final.normalized.wordBoxes ?? []).map((box) => ({ x: box.x * canvas.width, y: box.y * canvas.height, width: box.width * canvas.width, height: box.height * canvas.height })),
            ...(stamp.logoBox
              ? [{ x: stamp.logoBox.x * canvas.width, y: stamp.logoBox.y * canvas.height, width: stamp.logoBox.width * canvas.width, height: stamp.logoBox.height * canvas.height }]
              : []),
          ],
        })
      : null
    const shippedPng = label?.stamped ? label.png : stamp.png
    // ENG-2231 defence (staging 22 Nov): the brief names someone, and nothing decided a likeness, a ban or a hold. The
    // painted picture is checked for a person; one that is there (or a check that cannot say) holds the graphic, so a
    // real person is never shipped unlabelled and unheld because a decision upstream went missing.
    // A stored real photo is a decision (real photo first), so is the sketch policy; the picture is read BEFORE the
    // logo is stamped (a logo with a mascot or a face is not a person in the picture).
    const unheldPersonCheck = briefPersonNames.length > 0 && personRulesApply && !shippedLikeness && !likenessGaveUp
      && unconfirmedNames.length === 0
      ? await checkGeneratedFigure(final.normalized.png, personCheckOptions(params.deadlineAt))
      : null
    const unheldPersonHeld = unheldPersonCheck !== null && unheldPersonCheck.status !== 'clear'
    if (unheldPersonCheck) {
      personDecision.figure_check = unheldPersonCheck.status === 'figure'
        ? { status: 'figure', what: unheldPersonCheck.what }
        : unheldPersonCheck.status === 'unavailable'
          ? { status: 'unavailable', reason: unheldPersonCheck.reason }
          : { status: 'clear' }
    }
    const personCodes = [
      ...(shippedLikeness ? [AI_PERSON_LIKENESS_CODE] : []),
      ...(label && !label.stamped ? [AI_IMAGE_LABEL_FAILED_CODE] : []),
      ...(likenessGaveUp ? [AI_PERSON_LIKENESS_REFUSED_CODE] : []),
      ...(unconfirmedNames.length > 0 ? [PICTURE_NOTE_PERSON_UNCONFIRMED_CODE] : []),
      ...(unheldPersonHeld ? [PICTURE_PERSON_UNDECIDED_CODE] : []),
    ]
    const path = `CarouselVariants/${params.runId}/${variant.id}/slide-1.png`
    const { error: uploadError } = await params.serviceClient.storage.from('A47').upload(path, shippedPng, {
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
        ...personCodes,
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
      // ENG-2231 PR C — the real person this graphic shows, how, where its label went, and what became of a refusal.
      ...(shippedLikeness ? { person_likeness: shippedLikeness } : {}),
      ...(label?.stamped ? { ai_image_label: { box: label.box } } : {}),
      ...(likenessFallback ? { likeness_model_fallback: likenessFallback } : {}),
      ...(likenessGaveUp ? { person_likeness_refused: likenessGaveUp } : {}),
      ...(unconfirmedNames.length > 0 ? { picture_note_unconfirmed_names: unconfirmedNames } : {}),
      person_decision: personDecision,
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
        safeSummary: [
          safeSummaryFor(final.check, outsideSafeArea, brief, cutAtEdge),
          ...personSummary({ likeness: shippedLikeness, gaveUp: likenessGaveUp, unconfirmed: unconfirmedNames }),
          ...(unheldPersonHeld
            ? [`The brief names ${briefPersonNames.slice(0, 3).map((name) => `"${name}"`).join(', ')} and the picture ${unheldPersonCheck?.status === 'figure' ? 'shows a person' : 'could not be checked for a person'}, with no AI-image label. Check who it shows before approving.`]
            : []),
        ].join(' '),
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
        provider_ladder: [requestedModel, ...plan.fallbackModels, ...(likenessFallback ? [likenessFallback.made_by] : [])],
        // ENG-2231 PR C — the likeness's refused first paint, and the model that made it after (or none).
        ...(likenessRefusedBy ? { likeness_refusal: likenessRefusedBy } : {}),
        ...(likenessFallback ? { likeness_model_fallback: likenessFallback } : {}),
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

/** ENG-2231 PR C — what a Graphic's paint is told about a real person: show their likeness, or keep people out. */
interface GraphicPerson {
  likeness: { names: string[]; depiction: PersonLikenessDepiction } | null
  ban: boolean
}

/**
 * ENG-2231 — the post-paint person check runs inside the same lease headroom rule as the paint: it ends before
 * `deadlineAt - GRAPHIC_LEASE_HEADROOM_MS`, which is what the upload and the variant's completion are left. One attempt
 * when one attempt is all that fits (a retry gets the full timeout again); a budget under the check's minimum means the
 * check is not started, and the graphic is held as unchecked.
 */
export function personCheckOptions(deadlineAt: number | undefined, now = Date.now()): { timeoutMs: number; maxRetries: number } {
  if (deadlineAt === undefined) return { timeoutMs: FIGURE_CHECK_TIMEOUT_MS, maxRetries: 0 }
  const budgetMs = Math.max(0, deadlineAt - now - GRAPHIC_LEASE_HEADROOM_MS)
  return budgetMs >= 2 * FIGURE_CHECK_TIMEOUT_MS
    ? { timeoutMs: FIGURE_CHECK_TIMEOUT_MS, maxRetries: 1 }
    : { timeoutMs: Math.min(FIGURE_CHECK_TIMEOUT_MS, budgetMs), maxRetries: 0 }
}

/** ENG-2231 PR C — the reviewer's sentences about a real person on the graphic. */
export function personSummary(params: {
  likeness: { names: string[]; depiction: PersonLikenessDepiction } | null
  gaveUp?: string
  unconfirmed: readonly string[]
}): string[] {
  if (params.likeness) {
    return [`No real photo of ${personLikenessNames(params.likeness.names)} was available, so AI made an image of them, labelled "AI-generated image". It is held until someone checks it really looks like them.`]
  }
  if (params.gaveUp) return [params.gaveUp]
  if (params.unconfirmed.length > 0) {
    return [`The brief names ${params.unconfirmed.slice(0, 3).map((name) => `"${name}"`).join(', ')}, which could not be confirmed as a real person, so the picture leaves people out. Check it before approving.`]
  }
  return []
}

function safeSummaryFor(check: GraphicWordCheck, outsideSafeArea: boolean, brief: PictureBrief, cutAtEdge: string[] = []): string {
  const parts: string[] = []
  if (check.status === 'mismatch') {
    const named = [...check.misspelled, ...check.missing, ...check.unexpectedText].slice(0, 4)
    // ENG-1366 — a line set twice says so.
    const twice = (check.repeated ?? []).slice(0, 2)
    parts.push(
      brief.wordless
        ? `The picture carries words it should not (${named.map((w) => `"${w}"`).join(', ')}) — check it before approving.`
        : named.length
          ? `The words on the picture need a check: ${named.map((w) => `"${w}"`).join(', ')} did not come out as written, even after a redraw.`
          : `The words on the picture need a check: ${twice.map((w) => `"${w}"`).join(', ')} ${twice.length === 1 ? 'was' : 'were'} painted twice, even after a redraw.`,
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
}): Promise<{ png: Buffer; reasonCodes: string[]; logoBox?: { x: number; y: number; width: number; height: number } }> {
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
    return { png: await sharp(params.png).composite([layer]).png().toBuffer(), reasonCodes: [], logoBox: layer.stamped.box }
  } catch (error) {
    console.warn('[render-graphic] logo stamp failed', error instanceof Error ? error.message : String(error))
    return { png: params.png, reasonCodes: ['workspace_logo_stamp_failed'] }
  }
}
