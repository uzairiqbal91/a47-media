import { z } from 'zod'

export const CAROUSEL_QA_SNAPSHOT_VERSION = 1 as const

const qaStatusSchema = z.enum(['rendering', 'pass', 'needs_review', 'failed', 'unknown'])
const reasonCodeSchema = z.string().trim().min(1).max(100)
const optionalText = z.string().trim().min(1).max(2_048).optional()

const ADVERSE_ASSET_REASON_CODES = new Set([
  'no_eligible_real_image',
  'no_semantic_image_match',
  'vision_matcher_unavailable',
  'research_source_limit_exhausted',
  'real_image_fetch_failed',
  'rights_review_required',
  'ai_generation_failed',
  // ENG-763 — the only photo for this slide carried a publisher's mark and was refused.
  'source_photo_watermarked',
  'exact_person_photo_unavailable',
  'exact_event_photo_unavailable',
  // ENG-757 B — a photo the operator supplied went on the slide on their say-so; nobody verified
  // who is in it, so the reviewer looks. Not adverse in the failure sense, but it must be seen.
  'operator_supplied_photo',
  // ENG-757 C — a photo from the web photo search went on the slide (credited in the post caption,
  // ENG-845); and one that was admitted past an event/person check the default allows. The
  // reviewer looks at both.
  'web_photo_placed',
  'unverified_web_photo_admitted',
  // ENG-1893 — a still from the deck's own video on a named-person slide, its face unconfirmed: held
  // for a person's check before an unattended post (`publish-headless.ts`).
  'source_video_frame_unconfirmed',
  // ENG-2385 — a portrait of the person on a slide that mentions an event: held the same way.
  'named_person_portrait',
  // ENG-2444 — a portrait on a slide naming no event that only its own page names: held the same way.
  'named_person_page_portrait',
  // ENG-2444 — and confirmed by a second site's photo of the same face (beside it, never instead of it).
  'page_portrait_second_site',
  // ENG-2402 — a photo whose page names the person only by a short form of their name: held the same way.
  'person_named_by_short_name',
  // ENG-720 — the generated picture drew a figure on a named-person slide and was refused; or the
  // check that would have caught one did not run, so the picture shipped unchecked.
  'generated_figure_refused',
  'generated_figure_check_unavailable',
  // ENG-1358 — a photo-style story picture failed its check and no illustration replaced it.
  'photo_style_picture_refused',
  // ENG-889 — the first picture drew a figure that could read as a named person and its redraw with
  // objects and setting only passed; the reviewer checks the redraw suits the slide. Or the redraw
  // was tried and produced nothing usable (it threw, or its check could not run).
  'generated_figure_redrawn',
  'generated_figure_redraw_failed',
  // ENG-722 — the picture's share of the render's time was under one attempt, so none was drawn.
  // The raw path lifts it onto the slide's codes itself; here it waits for a layered caller that
  // passes a deadline (none does today), so that caller need not remember this file.
  'content_picture_out_of_time',
  // ENG-2231 (Andre, 22 Nov) — the picture is an AI likeness of a real person no real photo was found for:
  // held for a person before any unattended publish (`publish-headless.ts`). A review hold, not a failure.
  'ai_person_likeness',
  // ENG-2446 — a likeness drawn from a real photo of the person, shipped as a drawing: a note, never a hold.
  'person_drawn_from_photo',
  // ENG-2231 — that slide's "AI-generated image" label could not be drawn: the reviewer adds it or re-renders.
  'ai_image_label_failed',
  // ENG-2231 review — the picture note names someone nobody could confirm is or is not a real person.
  'picture_note_person_unconfirmed',
  'picture_person_undecided',
  // ENG-2231 PR B — a note: every image model refused to make the person, so the slide shows no person.
  'ai_person_likeness_refused',
])

const HARD_CAROUSEL_QA_REASON_CODES = new Set([
  // ENG-416: required copy that leaves its safe region is a render defect. Overlapping a detected
  // logo is NOT — the selected reference owns that placement — so it stays a review note.
  'required_copy_outside_safe_area',
  'body_incomplete',
  'headline_required',
  'body_required',
  'headline_forbidden',
  'body_forbidden',
  'headline_overflow',
  'body_overflow',
  'copy_fit_exhausted',
  'required_copy_unrenderable',
  'missing_rendered_slide',
  'render_failed',
])

const fontSnapshotSchema = z.object({
  requestedFamily: optionalText,
  resolvedFamily: optionalText,
  file: optionalText,
  source: optionalText,
  selectionSource: optionalText,
  confidence: z.number().min(0).max(1).nullable().optional(),
  exact: z.boolean().optional(),
  loaded: z.boolean(),
  fallbackReason: optionalText,
})

const slotMetricSchema = z.object({
  x: z.number(),
  y: z.number(),
  width: z.number(),
  height: z.number(),
  lines: z.number().int().min(0),
  overflow: z.boolean(),
})

const normalizedBoxSchema = z.object({
  x: z.number(),
  y: z.number(),
  width: z.number(),
  height: z.number(),
})

/** ENG-416 evidence: what the resolver decided, and what the renderer actually placed. */
const safeAreaSnapshotSchema = z.object({
  status: z.enum(['pass', 'needs_review', 'fail', 'unknown']),
  reasonCodes: z.array(reasonCodeSchema).max(50),
  margins: z.object({
    top: z.number(),
    right: z.number(),
    bottom: z.number(),
    left: z.number(),
  }),
  safeArea: normalizedBoxSchema,
  protectedRegions: z.array(z.object({
    kind: z.string().trim().min(1).max(40),
    box: normalizedBoxSchema,
  })).max(16),
  slots: z.array(z.object({
    name: z.string().trim().min(1).max(40),
    presence: z.string().trim().min(1).max(20),
    box: normalizedBoxSchema,
    requestedBox: normalizedBoxSchema,
    maxLines: z.number().int().min(0),
    maxWords: z.number().int().min(0),
    maxCharacters: z.number().int().min(0),
    minFontSizePx: z.number().min(0),
    language: z.string().trim().min(1).max(20),
    lines: z.number().int().min(0).nullable(),
    fontSizePx: z.number().nullable(),
    truncated: z.boolean(),
    adjustments: z.array(z.string().trim().min(1).max(60)).max(6),
  })).max(8),
})

export const carouselQaSlideSnapshotSchema = z.object({
  position: z.number().int().positive(),
  status: qaStatusSchema,
  reasonCodes: z.array(reasonCodeSchema).max(50),
  rendered: z.boolean(),
  style: z.object({
    archetypeId: optionalText,
    archetypeRole: optionalText,
    referenceArchetype: optionalText,
    paletteSource: optionalText,
  }),
  asset: z.object({
    type: optionalText,
    reasonCode: optionalText,
    /** ENG-476 — medium asked of a generated image (`illustration`; ENG-1358 `photographic`). Absent on real photos. */
    imageRegister: z.enum(['illustration', 'photographic']).optional(),
    /** ENG-476 — researched photo pool size when this slide fell back. */
    candidateCount: z.number().int().min(0).nullable().optional(),
    sourceUrl: optionalText,
    /** ENG-845 — the photo's credit ("Photo: outlet" for a web-found photo); the caption prints it. */
    credit: optionalText,
    candidateId: optionalText,
    matchScore: z.number().nullable().optional(),
    assigned: z.boolean(),
    rendered: z.boolean(),
  }),
  fonts: z.object({
    heading: fontSnapshotSchema,
    body: fontSnapshotSchema,
    bodyBold: fontSnapshotSchema,
    accent: fontSnapshotSchema,
  }),
  safeArea: safeAreaSnapshotSchema.optional(),
  copyFit: z.object({
    status: z.enum(['pass', 'rewrite_failed', 'blocked', 'unknown']),
    reasons: z.array(reasonCodeSchema).max(50),
    rewriteAttempts: z.number().int().min(0),
    fitScale: z.number().nullable(),
    headlineLines: z.number().int().min(0),
    bodyLines: z.number().int().min(0),
    headlineOverflow: z.boolean(),
    bodyOverflow: z.boolean(),
    slots: z.record(z.string(), slotMetricSchema).optional(),
  }),
})

export const carouselQaSummarySchema = z.object({
  status: qaStatusSchema,
  renderedCount: z.number().int().min(0),
  expectedCount: z.number().int().min(0),
  reasonCodes: z.array(reasonCodeSchema).max(50),
  safeSummary: z.string().trim().min(1).max(1_000),
})

export const carouselQaSnapshotSchema = carouselQaSummarySchema.extend({
  version: z.literal(CAROUSEL_QA_SNAPSHOT_VERSION),
  generatedAt: z.string().datetime({ offset: true }),
  runId: z.string().trim().min(1).max(500),
  contentOutputId: z.string().trim().min(1).max(500),
  paletteStatus: z.enum(['pass', 'degraded', 'unknown']),
  slides: z.array(carouselQaSlideSnapshotSchema).max(30),
})

export type CarouselQaStatus = z.infer<typeof qaStatusSchema>
export type CarouselQaSummary = z.infer<typeof carouselQaSummarySchema>
export type CarouselQaSnapshot = z.infer<typeof carouselQaSnapshotSchema>

type BuildCarouselQaSnapshotInput = Readonly<{
  runId: string
  contentOutputId: string
  phase: 'rendering' | 'complete' | 'failed'
  expectedSlideCount: number
  imageUrls: readonly string[]
  renderMetadata: Record<string, unknown>
}>

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
}

function records(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.map(record) : []
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

function number(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function boolean(value: unknown): boolean | undefined {
  return typeof value === 'boolean' ? value : undefined
}

function boundedReasonCodes(values: Iterable<unknown>): string[] {
  return Array.from(new Set(Array.from(values)
    .map(text)
    .filter((value): value is string => Boolean(value))
    .map((value) => value.slice(0, 100))))
    .slice(0, 50)
}

function fontSnapshot(input: {
  requestedFamily?: unknown
  provenance?: unknown
  loaded?: unknown
}): z.infer<typeof fontSnapshotSchema> {
  const provenance = record(input.provenance)
  return {
    requestedFamily: text(input.requestedFamily),
    resolvedFamily: text(provenance.family),
    file: text(provenance.file),
    source: text(provenance.source),
    selectionSource: text(provenance.selectionSource),
    confidence: number(provenance.confidence) ?? null,
    exact: boolean(provenance.exact),
    loaded: boolean(input.loaded) ?? false,
    fallbackReason: text(provenance.fallbackReason),
  }
}

function normalizedBox(value: unknown): { x: number; y: number; width: number; height: number } {
  const box = record(value)
  return {
    x: number(box.x) ?? 0,
    y: number(box.y) ?? 0,
    width: number(box.width) ?? 0,
    height: number(box.height) ?? 0,
  }
}

/**
 * ENG-416 evidence read off `layout_metrics[].safeArea`. Absent for legacy renders and for the
 * AI whole-slide path before its own OCR verification lands — the snapshot stays valid either way.
 */
function safeAreaSnapshot(
  metric: Record<string, unknown>,
): z.infer<typeof safeAreaSnapshotSchema> | undefined {
  const audit = record(metric.safeArea)
  if (!audit.slots && !audit.safeArea) return undefined
  const margins = record(audit.margins)
  const status = audit.status === 'pass' || audit.status === 'needs_review' || audit.status === 'fail'
    ? audit.status
    : 'unknown'
  const parsed = safeAreaSnapshotSchema.safeParse({
    status,
    reasonCodes: boundedReasonCodes(
      Array.isArray(metric.safeAreaReasonCodes) ? metric.safeAreaReasonCodes : [],
    ),
    margins: {
      top: number(margins.top) ?? 0,
      right: number(margins.right) ?? 0,
      bottom: number(margins.bottom) ?? 0,
      left: number(margins.left) ?? 0,
    },
    safeArea: normalizedBox(audit.safeArea),
    protectedRegions: records(audit.protectedRegions).map((region) => ({
      kind: text(region.kind) ?? 'unknown',
      box: normalizedBox(region.box),
    })),
    slots: records(audit.slots).map((slot) => {
      const budget = record(slot.budget)
      return {
        name: text(slot.name) ?? 'unknown',
        presence: text(slot.presence) ?? 'optional',
        box: normalizedBox(slot.box),
        requestedBox: normalizedBox(slot.requestedBox),
        maxLines: Math.max(0, Math.trunc(number(budget.maxLines) ?? 0)),
        maxWords: Math.max(0, Math.trunc(number(budget.maxWords) ?? 0)),
        maxCharacters: Math.max(0, Math.trunc(number(budget.maxCharacters) ?? 0)),
        minFontSizePx: Math.max(0, number(budget.minFontSizePx) ?? 0),
        language: text(budget.language) ?? 'latin',
        lines: number(slot.lines) ?? null,
        fontSizePx: number(slot.fontSizePx) ?? null,
        truncated: boolean(slot.truncated) ?? false,
        adjustments: Array.isArray(slot.adjustments)
          ? slot.adjustments.map(text).filter((value): value is string => Boolean(value)).slice(0, 6)
          : [],
      }
    }).slice(0, 8),
  })
  return parsed.success ? parsed.data : undefined
}

/**
 * ENG-856 — the slide-level code for a slide that is text-only because the operator said "no
 * illustrations" and no real photo passed. Defined here (this module has no renderer imports) and
 * re-exported by `render-html-carousel.ts` as `NO_REAL_PHOTO_TEXT_ONLY`.
 */
export const NO_REAL_PHOTO_TEXT_ONLY_CODE = 'no_real_photo_text_only'

/**
 * ENG-981 — a slide whose LAYOUT holds no picture, on a "no illustrations" deck (the operator's ask or
 * the client's photo-only lessons). No photo was searched for it, so the chat is not asked about it,
 * but the painter must not carry STYLE's picture onto it as artwork either: it is typography only.
 */
export const NO_ILLUSTRATIONS_TEXT_CARD_CODE = 'no_illustrations_text_card'

/** A slide the painter must paint with no picture at all: text-only by the "no illustrations" rule. */
export function paintsNoPictureByRequest(reasonCodes: readonly string[] | undefined): boolean {
  return Boolean(reasonCodes?.some((code) => code === NO_REAL_PHOTO_TEXT_ONLY_CODE || code === NO_ILLUSTRATIONS_TEXT_CARD_CODE))
}

/**
 * ENG-856 — the chat's sentence naming the text-only slides, or undefined when there are none. It
 * rides `safeSummary`, the field both pipeline producers hand the model as the render's result.
 */
export function noRealPhotoTextOnlyNote(positions: readonly number[], byLessons = false): string | undefined {
  const list = slideListLabel(positions)
  if (!list) return undefined
  return `No suitable real photo for ${list.label}, so ${list.count === 1 ? 'it is' : 'they are'} text-only (${
    byLessons ? "no illustrations: this client's lessons ask for real photos only" : 'no illustrations, as asked'}).`
}

/**
 * ENG-981 — the render's "no illustrations" came from the client's photo-only lessons, not the
 * operator's ask (`render_metadata.no_illustrations_lessons`).
 */
export function noIllustrationsFromLessons(renderMetadata: unknown): boolean {
  const lessons = renderMetadata && typeof renderMetadata === 'object' && !Array.isArray(renderMetadata)
    ? (renderMetadata as Record<string, unknown>).no_illustrations_lessons
    : undefined
  return Array.isArray(lessons) && lessons.length > 0
}

/**
 * ENG-917 (Andre, 30 Sep) — a "no illustrations" slide no real photo passed for, painted as artwork in
 * the style set's look anyway: on an UNATTENDED run (automation, the morning editorial — nobody in chat
 * to ask), or because the operator chose artwork for that slide in chat. Both keep every artwork guard
 * (never reads as a photo, a confirmed person gets no likeness).
 */
export const NO_REAL_PHOTO_ARTWORK_UNATTENDED_CODE = 'no_real_photo_artwork_unattended'
export const NO_REAL_PHOTO_ARTWORK_CHOSEN_CODE = 'no_real_photo_artwork_chosen'

/** Who let a "no illustrations" slide be painted as artwork. */
export type NoPhotoArtworkBy = 'unattended' | 'operator'

/** ENG-917 — the review note naming the slides painted as artwork on a "no illustrations" deck. */
export function noRealPhotoArtworkNote(positions: readonly number[], by: NoPhotoArtworkBy): string | undefined {
  const list = slideListLabel(positions)
  if (!list) return undefined
  return by === 'unattended'
    ? `No real photo passed for ${list.label}; given a photo-style AI picture in the set's style, with no person the story names (no operator to ask).`
    : `No real photo passed for ${list.label}; given a photo-style AI picture in the set's style, as the operator chose.`
}

/**
 * ENG-761 — the operator asked for illustrations only, so the slide's picture was generated with no
 * photo tried. Defined here (no renderer imports) and re-exported by `render-html-carousel.ts` as
 * `ILLUSTRATIONS_BY_REQUEST`.
 */
export const ILLUSTRATIONS_BY_REQUEST_CODE = 'illustrations_by_request'

/**
 * ENG-1358 — what a slide's AI picture is made AS when no real photo is behind it: `photographic` (a
 * realistic photo look in STYLE's light and colour, with no people, writing or real places) or
 * `illustration` (ENG-476 / ENG-889 artwork).
 */
export type NoPhotoPictureRegister = 'photographic' | 'illustration'

/**
 * ENG-1358 — a photo-style story picture failed its check (or went unread) and was drawn as an
 * illustration instead (`resolveAiAsset`). Re-exported by `render-html-carousel.ts`.
 */
export const PHOTO_STYLE_PICTURE_ILLUSTRATED_CODE = 'photo_style_picture_illustrated'

/**
 * ENG-1358 (Andre, 20 Oct) — a slide with no real photo gets a PHOTOGRAPHIC-style AI picture, for every
 * client. Two asks keep illustrations exactly as before: "illustrations only" (the policy, or its
 * slide code — ENG-1162's later photo ask has already turned that policy into `real_photos`, so such a
 * deck reads photographic here), and a "no illustrations" deck (ENG-856 / ENG-917), whose no-photo
 * slides stay text-only or the illustrated artwork the operator or the unattended run allowed.
 */
/**
 * ENG-2292 (Andre, 23 Nov: "keep drawing, hold it") — a slide meant to carry a photo-style picture shipped the
 * drawn backup (the ENG-1132 / ENG-1358 repaint ladder) in a carousel whose style set is not drawn: one drawing among
 * photos breaks the one-picture-style rule (ENG-2233), so a person approves it before it posts.
 */
export const DRAWN_IN_PHOTO_CAROUSEL_CODE = 'drawn_in_photo_carousel'
/**
 * ENG-2431 (Andre, 27 Nov) — the slide's AI picture is drawn because its words name a real venue or landmark (Anfield,
 * Zayed Sports City Stadium): a photo-style picture of one reads as a real photo of it. On the story picture's asset, so
 * the paint keeps the register it was made in.
 */
export const LANDMARK_DRAWN_CODE = 'landmark_drawn'
/** ENG-2431 — that drawing in a carousel of photos: held for a person, as ENG-2292's drawing among photos is. */
export const LANDMARK_DRAWN_AMONG_PHOTOS_CODE = 'landmark_drawn_among_photos'

export function noPhotoPictureRegister(params: {
  photoPolicy?: string | null
  noIllustrations?: boolean
  reasonCodes?: readonly string[]
  /**
   * ENG-2233 PR B — every picture in the deck's style set is a drawing (`styleReferencesReadDrawn`): its AI
   * pictures are drawn to match, unless the operator said "no illustrations".
   */
  styleSetDrawn?: boolean
  /** ENG-2431 — the slide's words name a real venue or landmark (`landmarksNamedIn`): drawn, unless "no illustrations". */
  namesLandmark?: boolean
}): NoPhotoPictureRegister {
  if (params.styleSetDrawn && !params.noIllustrations) return 'illustration'
  // ENG-2038 (Andre, 11 Nov: AI pictures look like real photos everywhere, never a real person) — only
  // an explicit "illustrations only" ask still gets drawn artwork; "no illustrations" and the ENG-917
  // artwork codes now take the photo-style picture (objects and setting, no people the story names).
  if (params.photoPolicy === 'illustrations_only' || params.photoPolicy === 'illustrations_with_people') return 'illustration'
  const codes = params.reasonCodes ?? []
  // The current policy wins over a stale slide code: a slide kept from an "illustrations only" render
  // still carries it after ENG-1162's later photo ask made the policy a photo-placing one.
  const placesPhotos = params.photoPolicy === 'real_photos' || params.photoPolicy === 'real_photos_with_people'
  if ((codes.includes(ILLUSTRATIONS_BY_REQUEST_CODE) && !placesPhotos)
    // The layered check swapped this slide's story picture for an illustration: it stays one.
    || codes.includes(PHOTO_STYLE_PICTURE_ILLUSTRATED_CODE)
    || paintsNoPictureByRequest(codes)) return 'illustration'
  if ((params.namesLandmark || codes.includes(LANDMARK_DRAWN_CODE)) && !params.noIllustrations) return 'illustration'
  return 'photographic'
}

/**
 * ENG-2431 — the slide is drawn ONLY because it names a landmark, on a slide that would otherwise be photo-style: a
 * drawing among photos, held for a person (Andre, 27 Nov). PURE.
 */
export function landmarkDrawnAmongPhotos(params: Parameters<typeof noPhotoPictureRegister>[0]): boolean {
  if (!(params.namesLandmark || params.reasonCodes?.includes(LANDMARK_DRAWN_CODE)) || params.noIllustrations) return false
  return noPhotoPictureRegister({ ...params, namesLandmark: false, reasonCodes: params.reasonCodes?.filter((code) => code !== LANDMARK_DRAWN_CODE) }) === 'photographic'
}

/** "slide 2", "slides 2 and 3", "slides 1, 3 and 4" — undefined for none. */
export function slideListLabel(positions: readonly number[]): { label: string; count: number } | undefined {
  const sorted = Array.from(new Set(positions)).sort((a, b) => a - b)
  if (sorted.length === 0) return undefined
  const label = sorted.length === 1
    ? `slide ${sorted[0]}`
    : `slides ${sorted.slice(0, -1).join(', ')} and ${sorted[sorted.length - 1]}`
  return { label, count: sorted.length }
}

/**
 * ENG-889 — the painted slides a reviewer must look at for their LOOK or their WORDS, by name: the
 * ones that came out text-only where the style set shows a picture, and the ones whose painted words
 * are not the copy after their one repaint. Undefined when there are none.
 */
export function paintedSlideReviewNote(params: {
  styleTextOnly: readonly number[]
  paintedTextMismatch: readonly number[]
  /** ENG-889 — painted as a photograph of a person with no real photo behind it. */
  personWithoutSource?: readonly number[]
  /** Staging, 29 Sep — meant to be painted artwork (no photo passed the desk), but it would pass for a photograph. */
  artworkReadsAsPhoto?: readonly number[]
  /** Staging, 29 Sep (item 16) — painted with the cover's picture subject again. */
  repeatsCoverSubject?: readonly number[]
  /** ENG-1501 — its picture shows the same subject as another slide's (not the cover's). */
  repeatsOtherSlide?: readonly number[]
  /** ENG-1501 (C6) — its picture has nothing to do with its words. */
  offCopy?: readonly number[]
  /** ENG-891 (staging run 51373c39) — the photo window stops well short of where the style set's photo reaches. */
  windowShort?: readonly number[]
  /** ENG-985 — painted as a photo of people or signs, still so after its illustrated repaint: drawn text-only. */
  photorealTextOnly?: readonly number[]
  /** ENG-985 — the same, shipped as painted only because the text-only template could not be drawn. */
  photorealPeopleOrSigns?: readonly number[]
  /** ENG-1346 — repainted as an illustration, words checked, picture not checked for a photo look. */
  pictureUnchecked?: readonly number[]
  /** ENG-2292 — a drawing shipped in a photo carousel, after its photo-style picture failed its checks. */
  drawnInPhotoCarousel?: readonly number[]
}): string | undefined {
  const textOnly = slideListLabel(params.styleTextOnly)
  const mismatch = slideListLabel(params.paintedTextMismatch)
  const person = slideListLabel(params.personWithoutSource ?? [])
  const artwork = slideListLabel(params.artworkReadsAsPhoto ?? [])
  const repeat = slideListLabel(params.repeatsCoverSubject ?? [])
  const repeatOther = slideListLabel(params.repeatsOtherSlide ?? [])
  const offCopy = slideListLabel(params.offCopy ?? [])
  const short = slideListLabel(params.windowShort ?? [])
  const photorealTextOnly = slideListLabel(params.photorealTextOnly ?? [])
  const photorealShipped = slideListLabel(params.photorealPeopleOrSigns ?? [])
  const unchecked = slideListLabel(params.pictureUnchecked ?? [])
  const drawnInPhotos = slideListLabel(params.drawnInPhotoCarousel ?? [])
  const capitalised = (list: { label: string; count: number }) => `${list.count === 1 ? 'Slide' : 'Slides'} ${list.label.replace(/^slides? /, '')}`
  const sentences = [
    photorealTextOnly ? `${capitalised(photorealTextOnly)} ${photorealTextOnly.count === 1 ? 'was' : 'were'} painted to look like a real photograph with no real photo behind ${photorealTextOnly.count === 1 ? 'it' : 'them'}, and repainting it as an illustration did not fix it in the time there was, so ${photorealTextOnly.count === 1 ? 'it was' : 'they were'} drawn text-only with the template; attach a real photo or approve knowingly.` : '',
    photorealShipped ? `${capitalised(photorealShipped)} ${photorealShipped.count === 1 ? 'was' : 'were'} painted to look like a real photo of people, signs or buildings with no real photo behind ${photorealShipped.count === 1 ? 'it' : 'them'}; replace or approve knowingly.` : '',
    drawnInPhotos ? `${capitalised(drawnInPhotos)} ${drawnInPhotos.count === 1 ? 'is a drawing' : 'are drawings'} in a carousel of photos: the photo-style picture failed its check for people, signs or places, so a simple drawing was made instead. ${drawnInPhotos.count === 1 ? 'It waits' : 'They wait'} for your approval; retry ${drawnInPhotos.count === 1 ? 'it' : 'them'} or attach a real photo to keep one picture style.` : '',
    unchecked ? `${capitalised(unchecked)} ${unchecked.count === 1 ? 'was' : 'were'} repainted as an illustration, but the check for a real-photo look could not run; make sure ${unchecked.count === 1 ? 'it' : 'they'} cannot pass for a real photo before approving.` : '',
    person ? `${capitalised(person)} ${person.count === 1 ? 'was' : 'were'} painted as a photo of a person with no real photo behind it; make sure it cannot pass for a real person before approving.` : '',
    artwork ? `${capitalised(artwork)} ${artwork.count === 1 ? 'was' : 'were'} meant to be painted artwork, not a photo, but ${artwork.count === 1 ? 'it looks like a real photograph' : 'they look like real photographs'}; replace or approve knowingly.` : '',
    repeat ? `${capitalised(repeat)} ${repeat.count === 1 ? 'repeats' : 'repeat'} the cover's picture subject; retry ${repeat.count === 1 ? 'it' : 'them'} for a picture of ${repeat.count === 1 ? 'its' : 'their'} own.` : '',
    repeatOther ? `${capitalised(repeatOther)} ${repeatOther.count === 1 ? 'repeats' : 'repeat'} another slide's picture subject; retry ${repeatOther.count === 1 ? 'it' : 'them'} for a picture of ${repeatOther.count === 1 ? 'its' : 'their'} own.` : '',
    offCopy ? `${capitalised(offCopy)} ${offCopy.count === 1 ? 'has a picture' : 'have pictures'} with nothing to do with ${offCopy.count === 1 ? 'its' : 'their'} words; retry ${offCopy.count === 1 ? 'it' : 'them'} or approve knowingly.` : '',
    textOnly ? `${capitalised(textOnly)} came out text-only where the style set shows a picture.` : '',
    mismatch ? `The painted words on ${mismatch.label} do not match the copy; check the spelling before approving.` : '',
    // ENG-891 review, round 1 — the lowest-stakes note last: the 1,000-character bound drops it first.
    short ? `The photo on ${short.label} stops well short of where the style set's photo reaches (the copy was set large); check ${short.count === 1 ? 'it reads' : 'they read'} as a full photo before approving.` : '',
  ].filter(Boolean)
  return sentences.length ? sentences.join(' ') : undefined
}

/** The note first, so the 1,000-character bound can never cut the one sentence the chat must say. */
export function withTextOnlyNote(summary: string, note: string | undefined): string {
  return (note ? `${note} ${summary}` : summary).slice(0, 1_000)
}

/**
 * ENG-866 — the slide-level review code for a slide whose copy the copy-fit fallback fitted: its own
 * words set smaller, the planned copy, the writer's highlight phrase, or its leading words.
 */
export const COPY_FIT_FALLBACK_USED_CODE = 'copy_fit_fallback_used'
/** ENG-2219 — type set under this share of the style's size goes to a reviewer. */
export const COPY_FIT_SCALE_THRESHOLD = 0.94
export const COPY_FIT_BELOW_THRESHOLD_CODE = 'copy_fit_below_threshold'
/** ENG-2219 — a template headline's letters run past its box over other content, and no room or size cleared them. */
export const HEADLINE_OVER_CONTENT_CODE = 'headline_over_other_content'
/** ENG-2413 — a template slide's second text block was too long for its box even at its smallest: it ends on "…". */
export const SECONDARY_BODY_SHORTENED_CODE = 'secondary_body_shortened'
/** ENG-2337 — words in a right-to-left script or letter the template cannot draw: held for a person. */
export const UNDRAWABLE_SCRIPT_CODE = 'undrawable_script'

type WithheldSlide = {
  position: number
  rendered: boolean
  style: { archetypeRole?: string }
  copyFit: { status: string; reasons: readonly string[]; headlineOverflow: boolean; bodyOverflow: boolean }
}

/**
 * ENG-866 — the chat's sentence for each slide the copy fit withheld, naming the slide and why. Only
 * when nothing sensible fitted: production `bbc11a3e` told the operator "4 of 5 slides" and nothing
 * about which one was missing (the cover) or what to do. Undefined when no slide was withheld for copy.
 */
export function withheldCopyNote(slides: readonly WithheldSlide[]): string | undefined {
  const sentences = slides
    .filter((slide) => !slide.rendered && slide.copyFit.status === 'blocked')
    .sort((a, b) => a.position - b.position)
    .map((slide) => {
      const name = slide.position === 1 || slide.style.archetypeRole === 'cover'
        ? `Slide ${slide.position} (the cover)`
        : `Slide ${slide.position}`
      const reasons = slide.copyFit.reasons
      const why = reasons.includes('headline_required')
        ? 'it has no headline, and its layout requires one'
        : reasons.includes('body_required')
          ? 'it has no body text, and its layout requires some'
          : slide.copyFit.headlineOverflow || reasons.includes('headline_overfilled')
            ? 'its headline does not fit the style\'s headline box, even in the smallest readable type or cut to its key words'
            : slide.copyFit.bodyOverflow || reasons.includes('body_overfilled')
              ? 'its body text does not fit the style\'s text box, even in the smallest readable type or cut to its first sentence'
              : 'its text could not be fitted to the style\'s layout'
      return `${name} is missing: ${why}.`
    })
  if (sentences.length === 0) return undefined
  return `${sentences.join(' ')} Ask for shorter text on ${sentences.length === 1 ? 'that slide' : 'those slides'} and re-render, or choose a style with a bigger text box there.`
}

function safeSummary(
  status: CarouselQaStatus,
  renderedCount: number,
  expectedCount: number,
  reasonCodes: string[],
): string {
  if (status === 'rendering') return `Rendering carousel slides (${renderedCount}/${expectedCount}).`
  if (status === 'pass') return `Rendered ${renderedCount}/${expectedCount} slides; all runtime checks passed.`
  if (status === 'failed') {
    return `Carousel render failed (${renderedCount}/${expectedCount} slides available). Review: ${reasonCodes.join(', ') || 'render_failed'}.`
  }
  if (status === 'needs_review') {
    return `Rendered ${renderedCount}/${expectedCount} slides; review required for: ${reasonCodes.join(', ')}.`
  }
  return 'Carousel QA evidence is unavailable.'
}

export function buildCarouselQaSnapshot(input: BuildCarouselQaSnapshotInput): CarouselQaSnapshot {
  const metadata = input.renderMetadata
  const metrics = records(metadata.layout_metrics)
  const decisions = records(metadata.asset_decisions)
  const resolvedTheme = record(metadata.resolved_theme)
  const provenance = record(resolvedTheme.font_provenance)
  const palette = record(metadata.palette_analysis)
  const paletteStatus = palette.status === 'pass' || palette.status === 'degraded'
    ? palette.status
    : 'unknown'
  const renderedCount = input.imageUrls.filter(Boolean).length

  const slides = Array.from({ length: input.expectedSlideCount }, (_, index) => {
    const position = index + 1
    const metric = metrics.find((candidate) => number(candidate.position) === position) ?? {}
    const decision = decisions.find((candidate) => number(candidate.position) === position) ?? {}
    const reasons: unknown[] = []
    const rendered = Boolean(input.imageUrls[index])

    if (!rendered) reasons.push('missing_rendered_slide')
    if (metric.copyFitStatus === 'rewrite_failed') reasons.push('copy_rewrite_failed')
    // ENG-760 — the shortener's cuts are review notes: the slide shipped, and the reviewer reads what went.
    if (Array.isArray(metric.copyShortening)) {
      reasons.push(...metric.copyShortening.filter((code): code is string => typeof code === 'string'))
    }
    // ENG-890 review round 3, findings 7 and 8 — what the copy passes left for a human (a meaning
    // reason still standing, the operator's unsupported claim): the slide ships, a reviewer looks.
    if (Array.isArray(metric.copyReviewNotes)) {
      reasons.push(...metric.copyReviewNotes.filter((code): code is string => typeof code === 'string'))
    }
    if (metric.copyFitStatus === 'blocked') {
      reasons.push('copy_fit_exhausted', 'required_copy_unrenderable')
      if (Array.isArray(metric.copyFitReasons)) reasons.push(...metric.copyFitReasons)
    }
    // ENG-866 — the slide shipped with fallback copy (set smaller, or shorter words of its own); a human looks.
    if (metric.copyFitFallback && typeof metric.copyFitFallback === 'object') reasons.push(COPY_FIT_FALLBACK_USED_CODE)
    const safeArea = safeAreaSnapshot(metric)
    if (safeArea) reasons.push(...safeArea.reasonCodes)
    if (Array.isArray(metric.legibilityPanels) && metric.legibilityPanels.length > 0) reasons.push('legibility_panel_added')
    // ENG-857 — two text blocks still overlap (the renderer moved what the canvas allowed).
    if (metric.textOverlap === true) reasons.push('text_blocks_overlap')
    if (metric.undrawableScript === true) reasons.push(UNDRAWABLE_SCRIPT_CODE)
    if (metric.secondaryBodyShortened === true) reasons.push(SECONDARY_BODY_SHORTENED_CODE)
    if (metric.headlineOverflow === true) reasons.push('headline_overflow')
    if (metric.bodyOverflow === true) reasons.push('body_overflow')
    // ENG-890 — type set smaller BY DESIGN (the cover's meaning floor, the operator's own words) is
    // information, not a failure: the scale alone does not put the slide in front of a reviewer.
    if ((number(metric.fitScale) ?? 1) < COPY_FIT_SCALE_THRESHOLD && !metric.setSmallerByDesign) reasons.push(COPY_FIT_BELOW_THRESHOLD_CODE)
    if (record(metric.headlineClear).outcome === 'left') reasons.push(HEADLINE_OVER_CONTENT_CODE)
    if (metric.headingFontLoaded === false && (number(metric.headlineLines) ?? 0) > 0) {
      reasons.push('heading_font_not_loaded')
    }
    if (metric.uploadedFont === 'unusable') {
      reasons.push('uploaded_heading_font_unusable')
    }
    // ENG-2204 — the brand chose a catalogue font, but its static face was not on disk: a stand-in typeset.
    const catalog = metric.catalogFonts as { heading?: string; body?: string } | undefined
    if (catalog?.heading === 'unusable') reasons.push('chosen_heading_font_unavailable')
    if (catalog?.body === 'unusable') reasons.push('chosen_body_font_unavailable')
    if (metric.bodyFontLoaded === false && (number(metric.bodyLines) ?? 0) > 0) {
      reasons.push('body_font_not_loaded')
    }
    if (decision.image_assigned === true && decision.image_rendered === false) {
      reasons.push('assigned_image_not_rendered')
    }
    // ENG-761 — an illustration the operator ASKED for is not a fallback; the note says so instead.
    const illustrationByRequest = Array.isArray(decision.reason_codes)
      && decision.reason_codes.includes('illustrations_by_request')
    if (decision.asset_type === 'ai_fallback') reasons.push(illustrationByRequest ? 'illustrations_by_request' : 'ai_fallback_used')
    // ENG-762 — a text card whose layout has no picture box is not a fallback; nothing to review.
    // ENG-856 — a slide text-only by the operator's "no illustrations" says so instead.
    const textOnlyByRequest = Array.isArray(decision.reason_codes)
      && decision.reason_codes.includes(NO_REAL_PHOTO_TEXT_ONLY_CODE)
    if (decision.asset_type === 'typographic_fallback' && decision.reason_code !== 'layout_has_no_picture') {
      reasons.push(textOnlyByRequest ? NO_REAL_PHOTO_TEXT_ONLY_CODE : 'typographic_fallback_used')
    }
    // ENG-917 — a "no illustrations" slide given a picture anyway is a review note, by name.
    if (Array.isArray(decision.reason_codes)) {
      for (const code of [NO_REAL_PHOTO_ARTWORK_UNATTENDED_CODE, NO_REAL_PHOTO_ARTWORK_CHOSEN_CODE]) {
        if (decision.reason_codes.includes(code)) reasons.push(code)
      }
    }
    if (Array.isArray(decision.reason_codes)) {
      reasons.push(...decision.reason_codes.filter(
        (reason): reason is string => typeof reason === 'string' && ADVERSE_ASSET_REASON_CODES.has(reason),
      ))
      // ENG-2431 — a landmark drawn among photos is held for a person: only when it shipped, and another slide of the deck
      // does show a photo (a real one, or a photo-style AI picture). A deck drawn throughout has no photos to stand out from.
      const amongPhotos = decisions.some((other) => number(other.position) !== position && other.image_rendered !== false
        && (other.asset_type === 'real_photo' || (other.asset_type === 'ai_fallback' && other.image_register === 'photographic')))
      if (decision.reason_codes.includes(LANDMARK_DRAWN_AMONG_PHOTOS_CODE) && decision.image_rendered !== false && amongPhotos) {
        reasons.push(LANDMARK_DRAWN_AMONG_PHOTOS_CODE)
      }
    }
    if (typeof decision.reason_code === 'string' && ADVERSE_ASSET_REASON_CODES.has(decision.reason_code)) {
      reasons.push(decision.reason_code)
    }

    const reasonCodes = boundedReasonCodes(reasons)
    const status: CarouselQaStatus = input.phase === 'rendering'
      ? 'rendering'
      : !rendered
        ? 'failed'
        : reasonCodes.length > 0
          ? 'needs_review'
          : 'pass'

    const slotResult = z.record(z.string(), slotMetricSchema).safeParse(metric.slotMetrics)
    const copyReasons = boundedReasonCodes([
      ...(Array.isArray(metric.copyFitReasons) ? metric.copyFitReasons : []),
    ])

    return {
      position,
      status,
      reasonCodes,
      rendered,
      style: {
        archetypeId: text(decision.style_archetype_id),
        archetypeRole: text(decision.style_archetype_role),
        referenceArchetype: text(decision.reference_archetype),
        paletteSource: text(decision.palette_source),
      },
      asset: {
        type: text(decision.asset_type),
        reasonCode: text(decision.reason_code),
        imageRegister: decision.image_register === 'illustration' || decision.image_register === 'photographic' ? decision.image_register : undefined,
        candidateCount: number(decision.candidate_count) ?? null,
        sourceUrl: text(decision.source_url),
        // Bounded: an over-long credit must never fail the whole snapshot parse.
        credit: text(decision.credit)?.slice(0, 200),
        candidateId: text(decision.candidate_id),
        matchScore: number(decision.match_score) ?? null,
        assigned: boolean(decision.image_assigned) ?? false,
        rendered: boolean(decision.image_rendered) ?? false,
      },
      fonts: {
        heading: fontSnapshot({
          requestedFamily: resolvedTheme.heading_font,
          provenance: provenance.heading,
          loaded: metric.headingFontLoaded,
        }),
        body: fontSnapshot({
          provenance: provenance.body,
          loaded: metric.bodyFontLoaded,
        }),
        bodyBold: fontSnapshot({
          provenance: provenance.bodyBold,
          loaded: metric.bodyBoldFontLoaded,
        }),
        accent: fontSnapshot({
          provenance: provenance.accent,
          loaded: metric.accentFontLoaded,
        }),
      },
      ...(safeArea ? { safeArea } : {}),
      copyFit: {
        status: metric.copyFitStatus === 'pass' ||
          metric.copyFitStatus === 'rewrite_failed' ||
          metric.copyFitStatus === 'blocked'
          ? metric.copyFitStatus
          : 'unknown',
        reasons: copyReasons,
        rewriteAttempts: Math.max(0, Math.trunc(number(metric.copyRewriteAttempts) ?? 0)),
        fitScale: number(metric.fitScale) ?? null,
        headlineLines: Math.max(0, Math.trunc(number(metric.headlineLines) ?? 0)),
        bodyLines: Math.max(0, Math.trunc(number(metric.bodyLines) ?? 0)),
        headlineOverflow: boolean(metric.headlineOverflow) ?? false,
        bodyOverflow: boolean(metric.bodyOverflow) ?? false,
        ...(slotResult.success ? { slots: slotResult.data } : {}),
      },
    }
  })

  const summaryReasons: unknown[] = slides.flatMap((slide) => slide.reasonCodes)
  if (paletteStatus === 'degraded') summaryReasons.push('palette_measurement_unavailable')
  if (input.phase === 'failed') summaryReasons.push('render_failed')
  if (input.phase !== 'rendering' && renderedCount < input.expectedSlideCount) {
    summaryReasons.push('missing_rendered_slide')
  }
  const reasonCodes = boundedReasonCodes(summaryReasons)
  const status: CarouselQaStatus = input.phase === 'rendering'
    ? 'rendering'
    : input.phase === 'failed' || renderedCount < input.expectedSlideCount
      ? 'failed'
      : reasonCodes.length > 0
        ? 'needs_review'
        : 'pass'

  return carouselQaSnapshotSchema.parse({
    version: CAROUSEL_QA_SNAPSHOT_VERSION,
    generatedAt: new Date().toISOString(),
    runId: input.runId,
    contentOutputId: input.contentOutputId,
    status,
    renderedCount,
    expectedCount: input.expectedSlideCount,
    reasonCodes,
    // ENG-856 — the text-only slides by name, once the render has an answer to give.
    // ENG-866 — and the slides withheld for copy, by name and reason, ahead of it.
    safeSummary: withTextOnlyNote(
      safeSummary(status, renderedCount, input.expectedSlideCount, reasonCodes),
      input.phase === 'rendering'
        ? undefined
        : [
            withheldCopyNote(slides),
            noRealPhotoTextOnlyNote(slides
              .filter((slide) => slide.reasonCodes.includes(NO_REAL_PHOTO_TEXT_ONLY_CODE))
              .map((slide) => slide.position), noIllustrationsFromLessons(metadata)),
            noRealPhotoArtworkNote(slides
              .filter((slide) => slide.reasonCodes.includes(NO_REAL_PHOTO_ARTWORK_UNATTENDED_CODE))
              .map((slide) => slide.position), 'unattended'),
            noRealPhotoArtworkNote(slides
              .filter((slide) => slide.reasonCodes.includes(NO_REAL_PHOTO_ARTWORK_CHOSEN_CODE))
              .map((slide) => slide.position), 'operator'),
          ].filter(Boolean).join(' ') || undefined,
    ),
    paletteStatus,
    slides,
  })
}

// Takes either shape: it reads only the five fields `carouselQaSummarySchema` requires, which
// every renderer writes. ENG-526 widened the parameter so an `ai_reference` snapshot — which
// satisfies the summary but not the layered per-slide schema — can be summarized too.
export function summarizeCarouselQa(
  snapshot: CarouselQaSnapshot | CarouselQaSummary,
): CarouselQaSummary {
  return carouselQaSummarySchema.parse({
    status: snapshot.status,
    renderedCount: snapshot.renderedCount,
    expectedCount: snapshot.expectedCount,
    reasonCodes: snapshot.reasonCodes,
    safeSummary: snapshot.safeSummary,
  })
}

export function readCarouselQaSnapshot(value: unknown): CarouselQaSnapshot | null {
  const parsed = carouselQaSnapshotSchema.safeParse(value)
  return parsed.success ? parsed.data : null
}

/**
 * Read the five fields EVERY renderer writes, whatever else its snapshot carries.
 *
 * One spelling of a projection that existed in three places — `deriveQaFromSnapshot`
 * (`render-carousel-variants.ts`), the agent's checkpoint read (`handlers/content.ts`) and the
 * gate reader below. They were not identical, so they could drift on the next schema change, which
 * is the divergence `carouselRequiresQaEvidence` exists to prevent.
 *
 * Fails CLOSED on a version it does not know. `carouselQaSummarySchema` carries no `version`
 * field, so without this guard a future `version: 2` snapshot — or a v1 snapshot invalidated by a
 * later tightening of `carouselQaSlideSnapshotSchema` — would silently degrade to five fields and
 * be judged under v1 semantics. Declaring a version means declaring THIS one.
 */
export function readCarouselQaSummary(value: unknown): CarouselQaSummary | null {
  const snapshot = record(value)
  if ('version' in snapshot && snapshot.version !== CAROUSEL_QA_SNAPSHOT_VERSION) return null
  const parsed = carouselQaSummarySchema.safeParse({
    status: snapshot.status,
    renderedCount: snapshot.renderedCount,
    expectedCount: snapshot.expectedCount,
    reasonCodes: snapshot.reasonCodes,
    safeSummary: snapshot.safeSummary,
  })
  return parsed.success ? parsed.data : null
}

/**
 * ENG-526 — read the evidence, whichever renderer wrote it.
 *
 * `carouselQaSnapshotSchema` describes what `html_css` can measure: it lays the slide out itself,
 * so every slide carries `style`, `asset`, `fonts` and `copyFit`. `ai_reference` asks the model to
 * draw the whole slide — there is no text object to measure — so it writes none of those four and
 * its snapshot never satisfied the full schema. The reader returned null, the gate read null as
 * "not rendered yet", and 254 of 277 gated carousels on production could be neither approved nor
 * published. Re-rendering, the remedy the gate's own comment recommends, reproduced it exactly.
 *
 * The per-slide shape is the whole cause for most of them and not quite all of it: measured on
 * production 2026-09-04, 236 of 259 `ai_reference` snapshots DO carry `runId`, `generatedAt`,
 * `contentOutputId` and `paletteStatus`, and fail the full schema only on their slides; the
 * remaining 23 lack those four as well. Either way the summary is the part all 259 do write.
 *
 * This is not a relaxation. `carouselQaHasHardBlocker` reads `status`, `reasonCodes` and the two
 * counts — all required by `carouselQaSummarySchema` — and is already typed to accept a summary. A
 * failed or short render is still refused. Evidence that is genuinely absent, too thin to satisfy
 * even the summary, or stamped with a version we do not know still returns null and still blocks,
 * which is what keeps the ENG-197 gate a gate.
 *
 * What it does NOT establish is anything measured per slide. `ai_reference` writes no
 * `layout_metrics`, so `buildCarouselQaSnapshot` never runs for it and it can emit no safe-area
 * evidence: `required_copy_outside_safe_area` (ENG-416) is unreachable on this path, and for a
 * COMPLETE `ai_reference` render no reason code it can produce is in
 * `HARD_CAROUSEL_QA_REASON_CODES`. The gate here therefore means "every slide rendered, under a
 * version we understand" — which is the whole of what this renderer can evidence — and the visual
 * check remains a human one. Do not read a passing gate as a measured layout.
 *
 * The agent path at `handlers/content.ts` already parsed its checkpoint QA this way. The HTTP
 * routes disagreeing with it is the divergence `carouselRequiresQaEvidence` exists to prevent.
 */
export function readCarouselQaFromCarouselCopy(
  value: unknown,
): CarouselQaSnapshot | CarouselQaSummary | null {
  const copy = record(value)
  const metadata = record(copy.render_metadata)
  return readCarouselQaSnapshot(metadata.qa_snapshot) ?? readCarouselQaSummary(metadata.qa_snapshot)
}

/**
 * Is this carousel subject to the ENG-197 QA gate at all?
 *
 * THE ONE PREDICATE. The review route, the publish route and the agent's `review` capability all
 * ask this — they must not each spell it out, because they must not be able to disagree.
 *
 * WHY IT IS NOT "does it have slides". That was the first spelling, and it was retroactive: it
 * demanded a snapshot from every carousel ever made, including the 979 on production that predate
 * this feature entirely. Their only remedy would have been a full re-render, which itself resets
 * the piece to `draft` — so 35 items awaiting review and 2 already approved became permanently
 * un-approvable, and 3 approved ones un-publishable. A gate that no existing row can satisfy is
 * not a gate, it is an outage.
 *
 * `render_metadata.renderer` is the discriminator because it is written by exactly the renderers
 * that also emit `qa_snapshot`, and by nothing before them. Measured on production: 979 legacy
 * carousels carry no `renderer` key at all; every carousel that has one came from this pipeline.
 * So the gate binds precisely the population that can satisfy it, and binds every future render.
 *
 * A carousel WITH a renderer key but NO snapshot stays gated on purpose — that is a render which
 * did not finish its verification, and re-rendering is the honest remedy.
 */
export function carouselRequiresQaEvidence(carouselCopy: unknown): boolean {
  const copy = record(carouselCopy)
  if (!Array.isArray(copy.slides) || copy.slides.length === 0) return false
  const renderer = record(copy.render_metadata).renderer
  return typeof renderer === 'string' && renderer.trim() !== ''
}

export function carouselQaHasHardBlocker(
  qa: CarouselQaSnapshot | CarouselQaSummary | null | undefined,
): boolean {
  if (!qa) return false
  if (qa.status === 'failed') return true
  // A short render is a blocker on its own arithmetic. The full schema's mandatory `slides` array
  // was the only structural corroboration that an incomplete render also says `status: 'failed'`,
  // and a summary does not carry it — so check the counts the summary DOES carry, rather than
  // trusting a writer we have not seen to set the status. Measured on production 2026-09-04:
  // 0 of 277 gated carousels are newly blocked by this line, so it guards the future, not the past.
  if (qa.renderedCount < qa.expectedCount) return true
  return qa.reasonCodes.some((reason) => HARD_CAROUSEL_QA_REASON_CODES.has(reason))
}
