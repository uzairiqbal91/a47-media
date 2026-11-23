import type { SupabaseClient } from '@supabase/supabase-js'
import sharp from 'sharp'

import { SEEDREAM_PRO_MODEL } from '@/lib/ai/ai-image-models'
import {
  seedreamEditSelectionSchema,
  type SeedreamBoundingBoxSelection,
  type SeedreamEditSelection,
} from '@/lib/content/carousel-seedream-edit'
import {
  completeCarouselRenderVariant,
  createCarouselRenderVariant,
  mapCarouselRenderVariant,
  type CarouselRenderVariant,
} from '@/lib/content/carousel-render-variants'
import { EDIT_VISIBLE_CHANGE_KEY } from '@/lib/content/slide-edit-card'
import { slideEditVisibleChange } from '@/lib/content/slide-edit-visible-change'
import { probedCarouselFrameHeight } from '@/lib/content/carousel-slide-canvas'
import { CAROUSEL_RENDER_HEIGHT } from '@/lib/content/carousel-render-contract'
import { readVariantCanvas, variantCanvasIsStored } from '@/lib/content/variant-canvas'
import { safeFetch } from '@/lib/net/safe-fetch'
import { withoutEditedSlideRecords } from '@/lib/content/edited-slide-records'
import {
  checkEditedSlidePeople,
  deckCodesAfterEdit,
  EDIT_PEOPLE_CHECK_KEY,
  EDIT_PEOPLE_MIN_BUDGET_MS,
  EDIT_REASON_CODES_KEY,
  editAsksForFaceChange,
  editAsksForSketch,
  editedSlideCodes,
  qaReasonCodes,
  slideShowsRealPhoto,
  type EditPeopleDeps,
} from '@/lib/content/edited-slide-people'
import { fetchStoredPicture } from '@/lib/storage/stored-picture-fetch'
import { paintedSlideLabelAvoid, type AiImageLabelBox } from '@/lib/content/ai-image-label'
import { collectPaintedWords } from '@/lib/content/carousel-painted-text'
import { createLazyCarouselOcrSession } from '@/lib/content/eval/carousel-ocr-worker'

const PROMPT_VERSION = 'carousel-seedream-edit-v1'

/**
 * The painted version a single-slide edit starts from, checked to belong to this piece and workspace. A 3:4 slide, or
 * one that could not be read, is refused before anything is saved: one edited slide cannot mix two shapes.
 */
export async function loadSlideEditSource(params: {
  client: SupabaseClient
  workspaceId: string
  contentOutputId: string
  sourceVariantId: string
  source?: CarouselRenderVariant
}): Promise<CarouselRenderVariant> {
  let source = params.source
  if (!source) {
    const { data, error } = await params.client.from('content_render_variants').select('*')
      .eq('id', params.sourceVariantId)
      .eq('content_output_id', params.contentOutputId)
      .eq('client_workspace_id', params.workspaceId)
      .eq('method', 'ai_reference')
      .single()
    if (error || !data) throw new Error('AI carousel render variant was not found.')
    source = mapCarouselRenderVariant(data as Record<string, unknown>)
  }
  if (!variantCanvasIsStored(source.renderMetadata)) {
    const first = source.imageUrls[0]
    const probed = first ? await probedCarouselFrameHeight(first) : null
    if (probed !== CAROUSEL_RENDER_HEIGHT) {
      throw new Error('This carousel was made at a different shape, so one slide cannot be edited without mixing the two shapes. Nothing was changed.')
    }
  }
  return source
}

/** Stores the edited slide beside its new version and returns the source's slides with that one swapped in. */
export async function uploadSwappedSlide(params: {
  client: SupabaseClient
  source: CarouselRenderVariant
  variantId: string
  slideIndex: number
  png: Buffer
}): Promise<string[]> {
  const path = `CarouselVariants/${params.source.runId}/${params.variantId}/slide-${params.slideIndex + 1}.png`
  const { error } = await params.client.storage.from('A47').upload(path, params.png, { contentType: 'image/png', upsert: true })
  if (error) throw new Error(`Edited image upload failed: ${error.message}`)
  const imageUrls = [...params.source.imageUrls]
  imageUrls[params.slideIndex] = params.client.storage.from('A47').getPublicUrl(path).data.publicUrl
  return imageUrls
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

/** `slides` with `entry` placed before the first record at a higher position (at the end when none is). PURE. */
function insertAtPosition(slides: unknown[], entry: unknown, position: number): unknown[] {
  const index = slides.findIndex((slide) => Number(record(slide).position) > position)
  return index < 0 ? [...slides, entry] : [...slides.slice(0, index), entry, ...slides.slice(index)]
}

/** ENG-2231 — the most the people checks may take on one edit. */
const PEOPLE_CHECK_MAX_MS = 60_000
/** What the upload, the switch-in (up to 20 s waiting on another change) and the settle need after the checks. */
const AFTER_PEOPLE_RESERVE_MS = 45_000

/** ENG-2294 — the most, and the least worth starting, a label's word read may take on an edit. */
const LABEL_WORDS_MAX_MS = 20_000
const LABEL_WORDS_MIN_MS = 3_000

/**
 * ENG-2294 — the words on an edited slide, in its pixels, read by the painter's OCR: where an "AI-generated image" label
 * must not go. Null when the read failed or ran out of time (never throws). An earlier edit drops the slide's stored
 * measurements (staging `cab04f83`: the record had none, and the label sat on "him as CEO"), so the picture is read.
 */
export async function readEditedSlideWordBoxes(png: Buffer, timeoutMs: number): Promise<AiImageLabelBox[] | null> {
  const ocr = createLazyCarouselOcrSession()
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const result = await Promise.race([
      ocr.worker.recognize(png, {}, { blocks: true }),
      new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), timeoutMs) }),
    ])
    if (!result) return null
    return collectPaintedWords(result).map((word) => ({ x: word.x0, y: word.y0, width: word.x1 - word.x0, height: word.y1 - word.y0 }))
  } catch {
    return null
  } finally {
    clearTimeout(timer)
    await ocr.terminate().catch(() => undefined)
  }
}

/** ENG-2231 — the slide before the edit, at the edited picture's size; null when it cannot be read (never throws). */
async function readSourceSlide(url: string | undefined, canvas: { width: number; height: number }, timeoutMs: number): Promise<Buffer | null> {
  if (!url) return null
  try {
    const response = await fetchStoredPicture(url, { signal: AbortSignal.timeout(Math.max(1_000, timeoutMs)) }, safeFetch)
    if (!response.ok) return null
    return await sharp(Buffer.from(await response.arrayBuffer())).resize(canvas.width, canvas.height, { fit: 'cover', position: 'centre' }).png().toBuffer()
  } catch {
    return null
  }
}

export async function persistSeedreamCarouselEditResult(params: {
  client: SupabaseClient
  resultVariantId?: string
  workspaceId: string
  contentOutputId: string
  sourceVariantId: string
  slideIndex: number
  instruction: string
  selection: SeedreamEditSelection
  protectedAreas?: SeedreamBoundingBoxSelection[]
  resultUrl: string
  source?: CarouselRenderVariant
  /**
   * ENG-2027 — the editor that ACTUALLY made the picture, when Seedream refused and a fallback
   * editor made it. Absent = Seedream 5.0 Pro, as before.
   */
  editor?: { id: string; label: string }
  /** ENG-2231 — test seam for the people checks. */
  peopleDeps?: EditPeopleDeps
  /** ENG-2294 — test seam: reads the edited slide's words (`readEditedSlideWordBoxes`). */
  readLabelWords?: (png: Buffer, timeoutMs: number) => Promise<AiImageLabelBox[] | null>
  /**
   * ENG-2231 — when the calling step's function budget runs out. The people checks get what is left, less the time
   * the upload, the switch-in and the settle need; without it they get their own caps.
   */
  stepDeadlineAt?: number
}): Promise<CarouselRenderVariant> {
  const editorId = params.editor?.id ?? 'seedream-pro'
  const editorLabel = params.editor?.label ?? 'Seedream 5.0 Pro'
  const selection = seedreamEditSelectionSchema.parse(params.selection)
  const instruction = params.instruction.trim().slice(0, 1_000)
  if (instruction.length < 3) throw new Error('Edit instruction must be at least 3 characters.')
  const source = await loadSlideEditSource(params)
  const variant = await createCarouselRenderVariant({
    client: params.client,
    id: params.resultVariantId,
    contentOutputId: params.contentOutputId,
    runId: source.runId,
    clientWorkspaceId: params.workspaceId,
    method: 'ai_reference',
    promptVersion: PROMPT_VERSION,
  })
  if (
    params.resultVariantId
    && variant.status === 'needs_review'
    && variant.renderMetadata.seedream_edit_id === params.resultVariantId
  ) {
    return variant
  }
  try {
    const response = await safeFetch(params.resultUrl, {
      signal: AbortSignal.timeout(30_000),
    })
    if (!response.ok) throw new Error(`Edited image download failed (${response.status}).`)
    // ENG-708 — the edited picture keeps the source's canvas (a Graphic may be 1:1 or 9:16).
    const canvas = readVariantCanvas(source.renderMetadata)
    const edited = await sharp(Buffer.from(await response.arrayBuffer()))
      .resize(canvas.width, canvas.height, { fit: 'cover', position: 'centre' })
      .png()
      .toBuffer()
    // ENG-2231 — the people rules, before the slide is stored: a real photo's faces are put back as they were; any
    // other slide is checked for a drawn person, and flagged and held when it shows one.
    // The edited slide's saved logo and word records no longer match its pixels: the patched list is the base.
    const patched = withoutEditedSlideRecords(source.renderMetadata, params.slideIndex + 1)
    const sourceSlides = Array.isArray(patched.slides) ? patched.slides as unknown[] : []
    const isEdited = (slide: unknown) => Number((slide as { position?: unknown } | null)?.position) === params.slideIndex + 1
    const sourceSlide = sourceSlides.find(isEdited)
    // Only a real photo's faces need the slide as it was.
    const peopleBudgetMs = params.stepDeadlineAt === undefined
      ? PEOPLE_CHECK_MAX_MS
      : Math.min(PEOPLE_CHECK_MAX_MS, params.stepDeadlineAt - Date.now() - AFTER_PEOPLE_RESERVE_MS)
    const peopleStartedAt = Date.now()
    const sourcePng = slideShowsRealPhoto(sourceSlide) === false || peopleBudgetMs < EDIT_PEOPLE_MIN_BUDGET_MS
      ? null
      : await readSourceSlide(source.imageUrls[params.slideIndex], canvas, Math.min(30_000, peopleBudgetMs / 3))
    const people = await checkEditedSlidePeople({
      sourceSlide, sourcePng, resultPng: edited, selection, deps: params.peopleDeps,
      budgetMs: peopleBudgetMs - (Date.now() - peopleStartedAt),
      attribution: { workspaceId: params.workspaceId },
      ...(editAsksForSketch(instruction) ? { sketchAsked: true } : {}),
      // ENG-2231 — faces are put back unless the edit asked to change one.
      ...(editAsksForFaceChange(instruction) ? { faceChangeAsked: true } : {}),
      // ENG-2294 — a label keeps clear of the words read off the edited picture, and of the words and logo as they were
      // painted (the source's own record: the patched one dropped them).
      labelAvoid: async (png: Buffer) => {
        const recorded = paintedSlideLabelAvoid({
          width: canvas.width,
          height: canvas.height,
          slide: (Array.isArray(source.renderMetadata.slides) ? source.renderMetadata.slides as unknown[] : []).find(isEdited),
        })
        const leftMs = params.stepDeadlineAt === undefined
          ? LABEL_WORDS_MAX_MS
          : Math.min(LABEL_WORDS_MAX_MS, params.stepDeadlineAt - Date.now() - AFTER_PEOPLE_RESERVE_MS)
        const read = leftMs >= LABEL_WORDS_MIN_MS ? await (params.readLabelWords ?? readEditedSlideWordBoxes)(png, leftMs) : null
        return [...(read ?? []), ...recorded]
      },
    })
    const png = people.png
    const editedRecord = { ...((sourceSlide as Record<string, unknown> | undefined) ?? { position: params.slideIndex + 1 }), reason_codes: editedSlideCodes(sourceSlide, people.reasonCodes, qaReasonCodes(source.qaSnapshot)), [EDIT_PEOPLE_CHECK_KEY]: people.record }
    // A deck's edited slide always has a record after an edit (added, in position order, when it had none), so its
    // codes stay its own. A Graphic with no slide records gets none: its one picture is re-decided by every edit.
    const slides = sourceSlide
      ? sourceSlides.map((slide) => (isEdited(slide) ? editedRecord : slide))
      : sourceSlides.length > 0
        ? insertAtPosition(sourceSlides, editedRecord, params.slideIndex + 1)
        : []
    // This edit's own codes; the source's carry forward, less a people code this edit cleared.
    const ownCodes = ['seedream_targeted_edit', 'human_review_required', ...people.reasonCodes]
    // ENG-2133 — whether the marked region visibly changed (null when it could not be checked), run
    // alongside the upload: the check never fails or delays the edit beyond the upload itself.
    const [visibleChange, imageUrls] = await Promise.all([
      slideEditVisibleChange({ sourceUrl: source.imageUrls[params.slideIndex], result: png, selection, canvas }),
      uploadSwappedSlide({ client: params.client, source, variantId: variant.id, slideIndex: params.slideIndex, png }),
    ])
    return await completeCarouselRenderVariant({
      client: params.client,
      variantId: variant.id,
      status: 'needs_review',
      imageUrls,
      model: editorId,
      qaSnapshot: {
        version: 1,
        status: 'needs_review',
        renderedCount: imageUrls.filter(Boolean).length,
        expectedCount: imageUrls.length,
        // ENG-2231 — the source's hold reasons carry forward (an edit never clears one), with this edit's own.
        reasonCodes: deckCodesAfterEdit({ before: qaReasonCodes(source.qaSnapshot), position: params.slideIndex + 1, slidesAfter: slides, own: ownCodes }),
        safeSummary: `Slide ${params.slideIndex + 1} was edited with ${editorLabel}. Compare it with the source before selecting.`,
        // ENG-2273 — the per-slide checks go with the version (as the painter writes them, the same list as
        // `render_metadata.slides`): the caption's photo credits and AI line, and the review's photo notes, read them.
        ...(slides.length > 0 ? { slides } : {}),
      },
      renderMetadata: {
        ...source.renderMetadata,
        // ENG-2229 / ENG-2237 — the edited slide's saved layers and measurements no longer match its pixels: they go,
        // the other slides' stay.
        ...patched,
        ...(slides.length > 0 ? { slides } : {}),
        [EDIT_REASON_CODES_KEY]: ownCodes,
        // ENG-976 — a slide change in flight holds the SOURCE render, never its edit.
        slide_change_claim: null,
        // ENG-2010 — how the SOURCE was put in use (and what it was stacked from, and an artwork repaint
        // holding it) describes the source, never this edit: an inherited `edit_apply` read as "already
        // applied" and the edit was never switched in.
        edit_apply: null,
        stacked_from_variant_id: null,
        no_photo_claim: null,
        renderer: 'seedream_targeted_edit',
        version: 1,
        parent_variant_id: source.id,
        seedream_edit_id: params.resultVariantId ?? null,
        edited_slide_index: params.slideIndex,
        selection,
        protected_areas: params.protectedAreas ?? [],
        instruction,
        model: editorId,
        model_id: params.editor ? params.editor.id : SEEDREAM_PRO_MODEL,
        ...(params.editor ? { fell_back_from: 'seedream-pro' } : {}),
        prompt_version: PROMPT_VERSION,
        flattened_output: true,
        [EDIT_VISIBLE_CHANGE_KEY]: visibleChange,
      },
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    await completeCarouselRenderVariant({
      client: params.client,
      variantId: variant.id,
      status: 'failed',
      imageUrls: source.imageUrls,
      model: editorId,
      qaSnapshot: {
        version: 1,
        status: 'failed',
        renderedCount: 0,
        expectedCount: 1,
        reasonCodes: ['seedream_targeted_edit_failed'],
        safeSummary: 'The targeted Seedream edit failed; the source variant was not changed.',
      },
      renderMetadata: {
        renderer: 'seedream_targeted_edit',
        parent_variant_id: source.id,
        edited_slide_index: params.slideIndex,
        selection,
        error: message,
      },
    }).catch(() => undefined)
    throw error
  }
}
