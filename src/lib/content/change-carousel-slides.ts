import type { SupabaseClient } from '@supabase/supabase-js'
import sharp from 'sharp'

import { PreconditionRefusal } from '@/lib/agent/effects/precondition-refusal'
import { onContentEdited } from '@/lib/compliance/gate'
import { activeNoPhotoClaim, carouselCopyFingerprint, NO_PHOTO_CLAIM_EXPIRY_SECONDS } from '@/lib/content/carousel-no-photo-slides'
import { completeCarouselRenderVariant, createCarouselRenderVariant, updateCarouselRenderVariantMetadataIf, type StoredCarouselRenderMethod } from '@/lib/content/carousel-render-variants'
import {
  NO_REAL_PHOTO_ARTWORK_CHOSEN_CODE,
  NO_REAL_PHOTO_ARTWORK_UNATTENDED_CODE,
  NO_REAL_PHOTO_TEXT_ONLY_CODE,
  slideListLabel,
} from '@/lib/content/carousel-qa-snapshot'
import {
  addedPositions,
  addedSlideProblems,
  copyWithAddedSlides,
  copyWithRewrittenSlide,
  copyWithoutSlides,
  defaultInsertAfter,
  insertionKeptFrom,
  MAX_CHANGED_SLIDES,
  operatorNamedPlace,
  MAX_DECK_SLIDES,
  positionAfterRemoval,
  removalKeptFrom,
  rewrittenSlideProblems,
  slideRemovalProblem,
  type AddedSlideCopy,
  type CarouselSlideChangeAction,
  type RewrittenSlideCopy,
} from '@/lib/content/carousel-slide-change'
import { NAMED_PERSON_PAGE_PORTRAIT, NAMED_PERSON_PORTRAIT, PERSON_NAMED_BY_SHORT_NAME } from '@/lib/content/carousel-subject-requirement'
import { PHOTO_DESK_MIN_SHORT_SIDE_PX } from '@/lib/content/carousel-photo-desk'
import { appendPieceVersion, readPieceLogSnapshot, resolveCreator } from '@/lib/content/content-log'
import {
  asksForRealPhoto,
  cleanPhotoSubject,
  copyWithSlidePhotoRequests,
  lastSearchForSlide,
  searchAgainNote,
  slidePhotoResults,
  type SlidePhotoRequest,
} from '@/lib/content/carousel-slide-photo-request'
import { readFormatIntent } from '@/lib/content/format-intent'
import { renderAiReferenceCarouselForRun } from '@/lib/content/render-ai-reference-carousel'
import { postgrestErrorText } from '@/lib/supabase/pg-errors'
import { resolveWorkspaceReferences } from '@/lib/workspace/workspace-references'
import { numberCheckWithOperatorWords } from '@/lib/content/source-numbers'
import { writeCarouselCopy } from '@/lib/content/write-carousel-copy'
import {
  enforceLessonsOnCarouselCopy,
  mergedAddedSlidesLessonCheck,
  persistLessonCheck,
  refreshLessonCheckAfterRender,
  type LessonCheckRecord,
} from '@/lib/learning/lesson-check'

/**
 * ENG-976 + ENG-453 — add slides to a painted carousel, or redo named slides, from chat:
 *  1. `prepareCarouselSlideChange` — before anything is painted: the render is this piece's SELECTED
 *     painted render in this workspace, its copy unchanged since it was painted, nothing else in flight
 *     on it; for an ADD, the new slides pass the copy checks a fresh slide passes (ENG-975 exact copy,
 *     the deck's word counts, ENG-987 figures, ENG-989 lessons — the last one a model call, so it runs
 *     here, still before the paint);
 *  2. `applyCarouselSlideChange` — paints ONLY the added or redone slides into a new render of the same
 *     piece (every other slide is the source render's image, untouched), then, only if that render is
 *     complete and nothing changed meanwhile, saves the new copy (an add) and selects the new render.
 *     A render that fails leaves the piece exactly as it was, its earlier render still selected.
 * Every refusal says why, in words the assistant can pass to the operator.
 */
export class CarouselSlideChangeRefusal extends PreconditionRefusal {
  constructor(message: string) {
    super(message)
    this.name = 'CarouselSlideChangeRefusal'
  }
}

type Copy = Record<string, unknown>

export interface CarouselSlideChangeRequest {
  workspaceId: string
  /** Who holds the render while this change runs: the effect (stable across its replays), or the one call. */
  owner: string
  contentOutputId: string
  variantId?: string
  action: CarouselSlideChangeAction
  /** Redo: the slides to repaint (one-based). */
  slides?: readonly number[]
  /** Add: the new slides' words. */
  newSlides?: readonly AddedSlideCopy[]
  /** Add: the slide they go after; absent, "at the end" (before a closing call-to-action slide). */
  insertAfter?: number
  /** The operator's own message, verbatim: their figures pass the number check; an exact deck's words come from it. */
  operatorWords?: string
  /** Redo: the photo the slide showed is not placed again. Default true (false when `newCopy` is given). */
  differentPicture?: boolean
  /** ENG-1500 — redo ONE slide with new words: only the fields given change; nothing else on the deck does. */
  newCopy?: RewrittenSlideCopy
  /**
   * ENG-1849 — the "Fix slides" panel: several slides (at most MAX_CHANGED_SLIDES) in ONE repaint, each
   * with new words, a new picture, or both. A slide given new words keeps its picture unless it asks for
   * a new one; every slide not named stays exactly as it was. Takes the place of `slides` and `newCopy`.
   */
  slideFixes?: ReadonlyArray<SlideFix>
  /** ENG-921 — redo ONE slide with the operator's own photo on it: its attachment-manifest path. */
  operatorPhoto?: string
  /** ENG-921 — redo the slides with a fresh, wider photo search. */
  searchAgain?: boolean
  /** ENG-921 — what the photo should show, from the operator's words; implies `searchAgain`. */
  photoSubject?: string
  /**
   * ENG-1237 — redo the slides as artwork in the deck's own style, with no photo search: on a deck that
   * uses real photos only, after the operator agreed to it (Andre, 11 Oct: ask before painting).
   */
  paintArtwork?: boolean
  /**
   * ENG-2447 review — the operator asked for a REAL photo (the chat agent's own flag, so a search it rewords is still
   * real-only): searched, never painted in its place. Implies `searchAgain`.
   */
  realPhotoOnly?: boolean
  deadlineAt?: number
}

/** ENG-1849 — one slide of a "Fix slides" round: its new words (only the fields that change), a new picture, or both. */
export interface SlideFix {
  position: number
  words?: RewrittenSlideCopy
  newPicture?: boolean
  /**
   * ENG-1936 step 6 — the reviewer chose this photo for the slide (another still of the deck's video,
   * resolved and signed server-side from the run's own stored stills): placed as it is, like a kept photo.
   */
  photo?: Extract<SlidePhotoRequest, { kind: 'keep_photo' }> | Extract<SlidePhotoRequest, { kind: 'operator_photo' }>
  /**
   * ENG-2038 — what the reviewer wants the slide's new picture to show (keywords or a note): it leads
   * the web search, then Pexels, and guides the AI picture when neither passes.
   */
  pictureNote?: string
}

export interface CarouselSlideChangeTarget {
  action: CarouselSlideChangeAction
  runId: string
  contentOutputId: string
  workspaceId: string
  sourceVariantId: string
  /** The stored copy's fingerprint when the change was checked: a later edit voids the change. */
  copyFingerprint: string
  /** The slides painted, numbered as the deck the change makes. */
  positions: number[]
  differentPicture: boolean
  owner: string
  /** Redo: redone slides that were artwork on a "no illustrations" deck stay artwork. */
  artworkPositions?: number[]
  /**
   * ENG-921 — redo: what the operator asked for each slide's photo (their own photo, or a search
   * again), and the copy the repaint renders with those requests on its slides (never saved).
   */
  photo?: {
    kind: SlidePhotoRequest['kind']
    requests: Array<{ position: number; request: SlidePhotoRequest }>
    renderCopy: Copy
    /** ENG-2447 — the slides whose search was asked for a REAL photo (the flag, its subject or the operator's words): never painted in its place. */
    realOnly?: number[]
  }
  added?: {
    insertAfter: number
    carouselCopy: Copy
    keptFrom: Array<number | null>
    lessonCheck: LessonCheckRecord | null
  }
  /** ENG-1500 — redo with new words: the copy with the slide's words replaced, saved once the render is applied. */
  rewritten?: { carouselCopy: Copy; renderCopy?: Copy; photoSetAside?: boolean }
  /**
   * ENG-1849 — a "Fix slides" round: the slides whose picture must not come back (the others keep theirs),
   * and the slides given new words.
   */
  fixes?: {
    newPicture: number[]
    newWords: number[]
    chosenPhoto?: number[]
    chosenSources?: Array<{ position: number; sourceUrl: string }>
    /** ENG-2038 — the reviewer's own uploaded photo per slide (`bucket/path`): it must be on its slide. */
    uploaded?: Array<{ position: number; ref: string }>
    /** ENG-2038 — the reviewer's picture note per slide, as sent. */
    notes?: Array<{ position: number; note: string }>
    /** ENG-2447 — the noted slides whose note asks for a real photo: searched, never painted in its place. */
    realOnly?: number[]
  }
}

export type CarouselSlideChangeOutcome =
  | { status: 'rendered'; variantId: string; renderedCount: number; expectedCount: number; slideCount: number; note: string }
  | { status: 'failed'; variantId?: string; renderedCount: number; expectedCount: number; slideCount: number; note: string }
  /** ENG-921 — a search again found no photo that passed for any of the slides: nothing was changed. */
  | { status: 'no_photo_found'; variantId?: undefined; renderedCount: number; expectedCount: number; slideCount: number; note: string }

const NIL_UUID = '00000000-0000-0000-0000-000000000000'
const label = (slides: readonly number[]) => slideListLabel(slides)?.label ?? 'those slides'

const COPY_CHANGED = 'The carousel\'s words were edited after its current render was painted, so changing single slides would leave the others showing the old words. Re-render the carousel first, then ask again.'

interface VariantRow {
  id: string
  run_id: string
  method: string
  status: string
  is_selected: boolean | null
  image_urls: unknown
  render_metadata: unknown
}

async function loadPiece(client: SupabaseClient, input: { workspaceId: string; contentOutputId: string }) {
  const { data, error } = await client.from('content_outputs')
    .select('id,run_id,is_current,carousel_copy,review_status,lesson_check')
    .eq('id', input.contentOutputId)
    .eq('client_workspace_id', input.workspaceId)
    .maybeSingle()
  if (error) throw new Error(`Could not read the piece: ${postgrestErrorText(error)}`)
  return data as { id: string; run_id: string; is_current?: boolean | null; carousel_copy: unknown; review_status: string | null; lesson_check: unknown } | null
}

/**
 * Review round 1 — the render's ONE slide change in flight (`render_metadata.slide_change_claim`), so
 * two calls on the same carousel (an add and a redo sent together) never both pay for a paint that
 * only one of them can apply. Owned by its effect, so a replay takes it again; it lapses after the
 * render lease plus a margin, so a process that died never locks the carousel for good.
 */
const CLAIM_KEY = 'slide_change_claim'
interface SlideChangeClaim { owner: string; expires_at: string }

function activeSlideChangeClaim(renderMetadata: unknown, now: number): SlideChangeClaim | undefined {
  const claim = renderMetadata && typeof renderMetadata === 'object'
    ? (renderMetadata as Record<string, unknown>)[CLAIM_KEY] as Partial<SlideChangeClaim> | null | undefined
    : undefined
  if (!claim || typeof claim.owner !== 'string' || typeof claim.expires_at !== 'string') return undefined
  return Date.parse(claim.expires_at) > now ? claim as SlideChangeClaim : undefined
}

const BUSY = "Another change to this carousel's slides is still being painted, so nothing was changed. Wait for it to finish, then ask again (one change at a time)."

async function claimRender(client: SupabaseClient, variantId: string, owner: string): Promise<void> {
  const now = Date.now()
  const written = await updateCarouselRenderVariantMetadataIf({
    client,
    variantId,
    buildPatch: (current) => {
      const held = activeSlideChangeClaim(current.renderMetadata, now)
      if (held && held.owner !== owner) return null
      return { [CLAIM_KEY]: { owner, expires_at: new Date(now + NO_PHOTO_CLAIM_EXPIRY_SECONDS * 1_000).toISOString() } }
    },
  })
  if (!written.applied) throw new CarouselSlideChangeRefusal(BUSY)
}

/**
 * ENG-1598 (production, 22 Oct) — one failed read left the hold in place for 12 minutes and refused the
 * operator's retry as "still being painted". A release that fails to load or patch is tried again; only
 * this owner's hold is ever let go.
 */
const RELEASE_RETRY_WAITS_MS = [500, 1_500, 4_000]

async function releaseRender(client: SupabaseClient, variantId: string, owner: string, deadlineAt?: number): Promise<void> {
  // It lapses on its own; a release that keeps failing only delays the next change.
  await withRetries('release the render', RELEASE_RETRY_WAITS_MS, deadlineAt, async () => {
    await updateCarouselRenderVariantMetadataIf({
      client,
      variantId,
      buildPatch: (current) => {
        const claim = asRecord(current.renderMetadata)[CLAIM_KEY] as Partial<SlideChangeClaim> | null | undefined
        return claim?.owner === owner ? { [CLAIM_KEY]: null } : null
      },
    })
  })
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/**
 * ENG-1598 — runs `attempt` until it succeeds, pausing `waits` between tries, never pausing past
 * `deadlineAt`. Every failure is logged; true once a try succeeded.
 */
async function withRetries(what: string, waits: readonly number[], deadlineAt: number | undefined, attempt: () => Promise<void>): Promise<boolean> {
  for (let tried = 0; tried <= waits.length; tried += 1) {
    if (tried > 0) {
      if (deadlineAt !== undefined && Date.now() + waits[tried - 1] > deadlineAt) return false
      await wait(waits[tried - 1])
    }
    try {
      await attempt()
      return true
    } catch (error) {
      console.warn(`[change-carousel-slides] could not ${what} (try ${tried + 1} of ${waits.length + 1}):`, error instanceof Error ? error.message : error)
    }
  }
  return false
}

/** Positions on a render whose slide record carries one of `codes`. */
function slidesCarrying(renderMetadata: unknown, codes: readonly string[]): number[] {
  const slides = renderMetadata && typeof renderMetadata === 'object' ? (renderMetadata as { slides?: unknown }).slides : undefined
  return (Array.isArray(slides) ? slides : [])
    .filter((slide) => Array.isArray((slide as { reason_codes?: unknown })?.reason_codes)
      && ((slide as { reason_codes: unknown[] }).reason_codes).some((code) => codes.includes(code as string)))
    .map((slide) => (slide as { position?: unknown }).position)
    .filter((position): position is number => typeof position === 'number')
}

function slidesOf(copy: unknown): unknown[] {
  const slides = copy && typeof copy === 'object' ? (copy as { slides?: unknown }).slides : undefined
  return Array.isArray(slides) ? slides : []
}

/** The image formats a slide can take as they are (no vector art: a logo or icon is not a photo). */
const OPERATOR_PHOTO_FORMATS = new Set(['jpeg', 'png', 'webp'])

/**
 * ENG-921 — the operator's own photo for a slide, checked before anything is painted: one of this
 * workspace's own uploads, an image the slide can show, and big enough for a slide. The desk's other
 * checks (relevance, who is in it, a screenshot) record but never refuse it: the operator chose it.
 */
async function checkOperatorSlidePhoto(client: SupabaseClient, raw: string, workspaceId: string): Promise<string> {
  const checked = resolveWorkspaceReferences([raw.trim()], workspaceId)
  if (!checked.ok) {
    throw new CarouselSlideChangeRefusal(`Photo "${raw.trim().slice(0, 120)}" is not one of this workspace's own uploads, so nothing was painted. Use only a path from the attachment list in the operator's message; if none is listed, ask them to attach the photo again (chat uploads are kept about 24 hours). Never tell them their photo is on the slide.`)
  }
  const [reference] = checked.refs
  const { data, error } = await client.storage.from(reference.bucket).download(reference.path)
  if (error || !data) {
    throw new CarouselSlideChangeRefusal("The operator's photo could not be read (the upload may have expired: chat uploads are kept about 24 hours), so nothing was painted. Ask them to attach it again.")
  }
  const metadata = await sharp(Buffer.from(await data.arrayBuffer())).metadata().catch(() => null)
  if (!metadata?.format || !OPERATOR_PHOTO_FORMATS.has(metadata.format)) {
    throw new CarouselSlideChangeRefusal('The attachment is not a photo the slide can show (a JPEG, PNG or WebP image), so nothing was painted. Ask the operator for the photo as an image file.')
  }
  const shortSide = Math.min(metadata.width ?? 0, metadata.height ?? 0)
  if (shortSide < PHOTO_DESK_MIN_SHORT_SIDE_PX) {
    throw new CarouselSlideChangeRefusal(`The operator's photo is too small for a slide (${metadata.width ?? 0}×${metadata.height ?? 0} pixels; its shorter side needs at least ${PHOTO_DESK_MIN_SHORT_SIDE_PX}), so it would look blurry and nothing was painted. Ask them for a larger copy of it.`)
  }
  return `${reference.bucket}/${reference.path}`
}

/**
 * ENG-2038 (Andre, 11 Nov: "everything the user does manually here overrides any of the standing
 * rules") — the reviewer's own photo uploaded in the Fix slides panel. Only what the render needs is
 * checked: it is one of this workspace's own uploads (so the render can sign it) and an image file.
 * No size, relevance or person check: they chose it.
 */
export async function checkUploadedSlidePhoto(client: SupabaseClient, raw: string, workspaceId: string): Promise<string> {
  const checked = resolveWorkspaceReferences([raw.trim()], workspaceId)
  if (!checked.ok) throw new CarouselSlideChangeRefusal('That photo is not one of this workspace\'s uploads. Attach it again.')
  const [reference] = checked.refs
  const { data, error } = await client.storage.from(reference.bucket).download(reference.path)
  if (error || !data) throw new CarouselSlideChangeRefusal('The uploaded photo could not be read. Attach it again.')
  const metadata = await sharp(Buffer.from(await data.arrayBuffer())).metadata().catch(() => null)
  if (!metadata?.format || !OPERATOR_PHOTO_FORMATS.has(metadata.format)) {
    throw new CarouselSlideChangeRefusal('That file is not a photo a slide can show. Attach a JPEG, PNG or WebP image.')
  }
  return `${reference.bucket}/${reference.path}`
}

/**
 * Review round 1 — the render recorded this slide as a text card with no picture area: its photo
 * assignment says `layout_has_no_picture`, and the desk never looked at it (no `photo_desk` record,
 * which a kept slide carries over from the render it came from). Review round 2 — only a render that
 * was itself a photo ask says so for good: on any other, a photo asked for in chat gives the set's
 * layouts a picture box when it has none, so the redo decides.
 */
function slideHasNoPictureArea(renderMetadata: unknown, position: number): boolean {
  const metadata = (renderMetadata && typeof renderMetadata === 'object' ? renderMetadata : {}) as Record<string, unknown>
  if ((metadata.photo_desk as { scope?: unknown } | undefined)?.scope !== 'photo_ask') return false
  const slides = Array.isArray(metadata.slides) ? metadata.slides as Array<Record<string, unknown>> : []
  const record = slides.find((slide) => slide?.position === position)
  if (!record || record.photo_desk || record.kept_from_variant) return false
  const semantic = metadata.semantic_image_assignments as { assignments?: unknown } | undefined
  const assignment = (Array.isArray(semantic?.assignments) ? semantic.assignments as Array<Record<string, unknown>> : [])
    .find((entry) => entry?.position === position)
  return assignment?.reasonCode === 'layout_has_no_picture'
}

/** ENG-979 follow-up — does `raw` name the logo the operator attached for this piece (`format_intent.operatorLogo`)? */
async function isPieceOperatorLogo(client: SupabaseClient, runId: string, raw: string, workspaceId: string): Promise<boolean> {
  const checked = resolveWorkspaceReferences([raw.trim()], workspaceId)
  if (!checked.ok) return false
  const { data: run } = await client.from('runs').select('metadata').eq('id', runId).maybeSingle()
  const logo = readFormatIntent((run as { metadata?: unknown } | null)?.metadata)?.operatorLogo
  return Boolean(logo) && logo === `${checked.refs[0].bucket}/${checked.refs[0].path}`
}

/**
 * ENG-1237 review — `paint_artwork` is for a deck of real photos only ("no illustrations", the
 * operator's or the lessons'), on slides that show no real photo and have a picture area: on any other
 * deck a plain redo already paints a picture, and artwork asked for there would quietly not be painted.
 */
function refusePaintArtwork(request: CarouselSlideChangeRequest, context: { slides: number[]; copy: Copy; variant: VariantRow }): void {
  if (request.searchAgain || request.photoSubject || request.operatorPhoto) {
    throw new CarouselSlideChangeRefusal('paint_artwork paints the slides as artwork with no photo: pass it without own_photo_path, search_again or photo_subject. Nothing was painted.')
  }
  const metadata = (context.variant.render_metadata && typeof context.variant.render_metadata === 'object' ? context.variant.render_metadata : {}) as Record<string, unknown>
  const realPhotosOnly = metadata.no_illustrations === true || (Array.isArray(metadata.no_illustrations_lessons) && metadata.no_illustrations_lessons.length > 0)
  if (!realPhotosOnly) {
    throw new CarouselSlideChangeRefusal('paint_artwork is only for a deck of real photos only. This deck allows pictures: a plain redo (action "redo", without paint_artwork) already repaints the slide in the deck\'s own style. Nothing was painted.')
  }
  const endCards = context.slides.filter((position) => (slidesOf(context.copy)[position - 1] as { copy_policy?: { archetype_role?: unknown } } | undefined)?.copy_policy?.archetype_role === 'close_cta')
  const noPicture = context.slides.filter((position) => slideHasNoPictureArea(context.variant.render_metadata, position))
  const withPhoto = context.slides.filter((position) => slidePhotoResults(context.variant.render_metadata, [position])[0]?.placed)
  const refused = Array.from(new Set([...endCards, ...noPicture, ...withPhoto])).sort((a, b) => a - b)
  if (refused.length > 0) {
    throw new CarouselSlideChangeRefusal(`${label(refused)[0].toUpperCase()}${label(refused).slice(1)} ${refused.length === 1 ? 'shows a real photo or has no picture area' : 'show a real photo or have no picture area'}, so no artwork is painted there. paint_artwork is only for slides that came out with no real photo. Nothing was painted.`)
  }
}

/**
 * ENG-921 — the photo the operator asked for on the redone slides: their own (one slide), or a search
 * again. Checked before anything is painted; undefined when the redo asks for neither.
 */
async function preparePhotoRequests(
  client: SupabaseClient,
  request: CarouselSlideChangeRequest,
  context: { slides: number[]; copy: Copy; variant: VariantRow },
): Promise<CarouselSlideChangeTarget['photo'] | undefined> {
  const subject = cleanPhotoSubject(request.photoSubject)
  const searchAgain = request.searchAgain === true || Boolean(subject)
  let operatorPhoto = typeof request.operatorPhoto === 'string' && request.operatorPhoto.trim() ? request.operatorPhoto : undefined
  // ENG-979 follow-up (staging piece e58e233f) — the piece's own attached LOGO is not a photo: it is
  // already stamped on every redone slide. The model passed it as own_photo_path on "redo slide 1"
  // (the logo is in the chat's attachments) and retried the size refusal 14 times; the redo now goes
  // ahead as if no photo was named.
  if (operatorPhoto && await isPieceOperatorLogo(client, context.variant.run_id, operatorPhoto, request.workspaceId)) {
    operatorPhoto = undefined
  }
  if (!searchAgain && !operatorPhoto) return undefined
  if (searchAgain && operatorPhoto) {
    throw new CarouselSlideChangeRefusal('Pass either own_photo_path (the operator\'s own attached photo) or search_again, not both: nothing was painted. Use their photo when they attached one; what a photo should show goes in photo_subject.')
  }
  if (operatorPhoto && context.slides.length !== 1) {
    throw new CarouselSlideChangeRefusal('The operator\'s photo goes on ONE slide: name that slide alone in slides. Nothing was painted.')
  }
  // ENG-1162 — this turn's search / own photo IS the latest ask. A stored illustrations-only
  // intent must not refuse it; the redo paint places photos on the named slides.
  const endCards = context.slides.filter((position) => (slidesOf(context.copy)[position - 1] as { copy_policy?: { archetype_role?: unknown } } | undefined)?.copy_policy?.archetype_role === 'close_cta')
  if (endCards.length > 0) {
    // ENG-2330 — the closing product slide's picture is the brand's own saved product photo, never a found or sent one.
    const productClose = (context.copy.copy_meaning as { closing?: unknown } | undefined)?.closing === 'product'
    throw new CarouselSlideChangeRefusal(productClose
      ? `${label(endCards)[0].toUpperCase()}${label(endCards).slice(1)} is the closing product slide: it shows the brand's own saved product photo and takes no other. Redo it without a photo to paint it again. Nothing was painted.`
      : `${label(endCards)[0].toUpperCase()}${label(endCards).slice(1)} is the closing call-to-action card, which takes no photo. Nothing was painted.`)
  }
  // Review round 1 — a slide whose design has no picture area takes no photo: refused before the paint.
  const noPicture = context.slides.filter((position) => slideHasNoPictureArea(context.variant.render_metadata, position))
  if (noPicture.length > 0) {
    throw new CarouselSlideChangeRefusal(`${label(noPicture)[0].toUpperCase()}${label(noPicture).slice(1)} ${noPicture.length === 1 ? 'is a text card whose design has' : 'are text cards whose design has'} no picture area, so no photo can go on ${noPicture.length === 1 ? 'it' : 'them'}. Nothing was painted.`)
  }
  const requests = operatorPhoto
    ? [{ position: context.slides[0], request: { kind: 'operator_photo' as const, ref: await checkOperatorSlidePhoto(client, operatorPhoto, request.workspaceId) } }]
    : context.slides.map((position) => ({
        position,
        request: { kind: 'search_again' as const, ...(subject ? { subject } : {}), ...lastSearchForSlide(context.variant.render_metadata, position) },
      }))
  const byPosition = new Map(requests.map((entry) => [entry.position, entry.request as SlidePhotoRequest]))
  const realOnly = operatorPhoto ? [] : realPhotoPositions(context.slides, { flag: request.realPhotoOnly, subject, operatorWords: request.operatorWords })
  return {
    kind: operatorPhoto ? 'operator_photo' : 'search_again',
    requests,
    renderCopy: copyWithSlidePhotoRequests(context.copy, byPosition),
    ...(realOnly.length > 0 ? { realOnly } : {}),
  }
}

/**
 * ENG-2447 review — the searched slides that must get a REAL photo or nothing: all of them for the agent's flag or a
 * subject asking for one; for the operator's words, only the slides the asking sentence names ("a real photo of the HQ
 * for slide 2, and slide 4 can be anything new" is slide 2), or all when it names none. PURE.
 */
export function realPhotoPositions(slides: number[], ask: { flag?: boolean; subject?: string; operatorWords?: string }): number[] {
  if (ask.flag || asksForRealPhoto(ask.subject)) return slides
  if (!asksForRealPhoto(ask.operatorWords)) return []
  const asking = (ask.operatorWords ?? '').split(/[.;!?\n]+|,\s*(?:and|but)\b/i).filter((clause) => asksForRealPhoto(clause))
  const named = asking.flatMap((clause) => [...clause.matchAll(/\bslides?\s+(\d+(?:\s*(?:,|&|and)\s*\d+)*)/gi)]
    .flatMap((match) => match[1].split(/\s*(?:,|&|and)\s*/i).map(Number)))
  const inCall = slides.filter((position) => named.includes(position))
  return inCall.length > 0 ? inCall : slides
}

/**
 * ENG-1635 review — slide `position` of a render shows a real photo, also one the image matcher placed
 * off the photo desk (it has no desk record, only its `content_asset`).
 */
function slideShowsRealPhoto(renderMetadata: unknown, position: number): boolean {
  const slides = (renderMetadata as { slides?: unknown } | null)?.slides
  const slide = (Array.isArray(slides) ? slides : []).find((entry) => (entry as { position?: unknown })?.position === position) as { content_asset?: { asset_type?: unknown } } | undefined
  return slide?.content_asset?.asset_type === 'real_photo'
}

/** ENG-1500 — the real photo slide `position` of a render shows (its photo desk's, or a kept one), if any. */
function slideRealPhoto(renderMetadata: unknown, position: number): Extract<SlidePhotoRequest, { kind: 'keep_photo' }> | undefined {
  const slides = (renderMetadata as { slides?: unknown } | null)?.slides
  const slide = (Array.isArray(slides) ? slides : []).find((entry) => (entry as { position?: unknown })?.position === position) as Record<string, unknown> | undefined
  if (!slide) return undefined
  const desk = (slide.photo_desk ?? {}) as { outcome?: unknown; image_url?: unknown; source_url?: unknown }
  const asset = (slide.content_asset ?? {}) as { asset_type?: unknown; source_url?: unknown; credit?: unknown; reason_codes?: unknown }
  const imageUrl = typeof slide.kept_photo_url === 'string' ? slide.kept_photo_url
    : desk.outcome === 'placed' && typeof desk.image_url === 'string' ? desk.image_url : undefined
  if (!imageUrl || !/^https:\/\//.test(imageUrl) || asset.asset_type !== 'real_photo') return undefined
  const sourceUrl = typeof asset.source_url === 'string' ? asset.source_url : typeof desk.source_url === 'string' ? desk.source_url : imageUrl
  const codes = [slide.reason_codes, asset.reason_codes].flatMap((list) => (Array.isArray(list) ? list : []))
  return {
    kind: 'keep_photo',
    imageUrl,
    sourceUrl,
    ...(typeof asset.credit === 'string' && asset.credit ? { credit: asset.credit } : {}),
    ...(codes.includes(NAMED_PERSON_PORTRAIT) ? { portrait: true as const } : {}),
    ...(codes.includes(NAMED_PERSON_PAGE_PORTRAIT) ? { pagePortrait: true as const } : {}),
    ...(codes.includes(PERSON_NAMED_BY_SHORT_NAME) ? { shortName: true as const } : {}),
  }
}

/**
 * ENG-1500 — redo ONE slide with new words ("change slide 3's headline to …"). Before this, a redo could
 * only paint the slide again with the SAME words, so a one-line change came back unchanged (Amna, 20
 * Oct). The new words pass the checks an added slide passes (ENG-975 exact copy, the slide's word
 * counts, ENG-987 figures, ENG-989 lessons); the slide keeps its picture unless the operator asked for
 * a different one; every other slide stays exactly as it was.
 */
async function prepareRewrite(
  client: SupabaseClient,
  request: CarouselSlideChangeRequest,
  context: { slides: number[]; copy: Copy; variant: VariantRow; base: Omit<CarouselSlideChangeTarget, 'action' | 'positions' | 'differentPicture'> },
): Promise<CarouselSlideChangeTarget> {
  const { slides, copy, variant, base } = context
  if (slides.length !== 1) throw new CarouselSlideChangeRefusal('New words go on one slide per call: name that one slide (slides), then change the next.')
  // Staging, 21 Oct — "change only the headline, keep everything else" came with a photo argument
  // beside new_copy (the model's way of saying "keep this picture"), and refusing it refused the whole
  // change twice. With new words the slide keeps its picture; a photo argument is set aside and named.
  const photoSetAside = Boolean(request.operatorPhoto || request.searchAgain || request.photoSubject || request.paintArtwork)
  const position = slides[0]
  const wordsFor = { position, words: request.newCopy!, operatorWords: request.operatorWords }
  const problems = rewrittenSlideProblems(copy, wordsFor)
  if (problems.length > 0) throw new CarouselSlideChangeRefusal(`Nothing was painted. ${problems.join(' ')}`)
  let next = copyWithRewrittenSlide(copy, wordsFor)
  const numbers = numberCheckWithOperatorWords(next, [request.operatorWords])
  const invented = numbers?.invented.filter((figure) => figure.where === `slide ${position}`) ?? []
  if (invented.length > 0) {
    const named = Array.from(new Set(invented.map((figure) => `"${figure.surface}"`))).slice(0, 3).join(', ')
    throw new CarouselSlideChangeRefusal(`Nothing was painted: the slide's new words carry a figure that is not in the piece's sources or the operator's own words (${named}). Use only figures from the sources or from what the operator wrote (pass their message in operator_words), or leave the figure out.`)
  }
  await claimRender(client, variant.id, request.owner)
  try {
    // ENG-989 — the client's lessons, on the rewritten slide alone. A lesson rewrite of the new words is
    // what is painted and saved; the piece's lesson record is refreshed on the render after it is applied.
    const lessons = await enforceLessonsOnCarouselCopy({
      client,
      workspaceId: request.workspaceId,
      metadata: null,
      carouselCopy: {
        ...(next.copy_meaning ? { copy_meaning: next.copy_meaning } : {}),
        slides: [{ ...(slidesOf(next)[position - 1] as Record<string, unknown>), position: 1 }],
      },
      ...(request.deadlineAt === undefined ? {} : { deadlineAt: request.deadlineAt }),
    })
    const fixed = (slidesOf(lessons?.carouselCopy)[0] as { content?: Record<string, unknown> } | undefined)?.content
    if (fixed) {
      next = copyWithRewrittenSlide(next, {
        position,
        words: {
          ...(request.newCopy!.headline !== undefined ? { headline: String(fixed.headline ?? '') } : {}),
          ...(request.newCopy!.body !== undefined ? { body: String(fixed.body ?? '') } : {}),
        },
      })
    }
    const saved = numbers ? numberCheckWithOperatorWords(next, [request.operatorWords]) : null
    if (saved) next = { ...next, number_check: saved.record }
    // Staging, 21 Oct — a repaint searches the slide's photo again, so "keep everything else" swapped
    // Maddison's photo for an AI picture. Unless a different picture was asked for, the slide's own
    // real photo is placed again (on the copy the render paints with; never saved with the words).
    const keptPhoto = request.differentPicture === true ? undefined : slideRealPhoto(variant.render_metadata, position)
    const renderCopy = keptPhoto ? copyWithSlidePhotoRequests(next, new Map([[position, keptPhoto]])) : undefined
    return {
      ...base,
      action: 'redo',
      positions: [position],
      // "Change only the headline": the slide keeps its picture unless they asked for a different one.
      differentPicture: request.differentPicture === true,
      rewritten: { carouselCopy: next, ...(renderCopy ? { renderCopy } : {}), ...(photoSetAside ? { photoSetAside: true } : {}) },
    }
  } catch (error) {
    await releaseRender(client, variant.id, request.owner, request.deadlineAt)
    throw error
  }
}

/**
 * ENG-1849 — the "Fix slides" panel: several slides in ONE repaint. Each slide's new words pass the
 * checks one rewritten slide passes (ENG-975 exact copy, its word counts, ENG-987 figures, ENG-989
 * lessons), all before anything is painted. A slide with new words keeps its real photo unless it asks
 * for a new picture; a slide asking for a new picture never gets its old photo back; a slide painted as
 * artwork on a "no illustrations" deck stays artwork. Every other slide stays exactly as it was.
 */
async function prepareSlideFixes(
  client: SupabaseClient,
  request: CarouselSlideChangeRequest,
  context: { slides: number[]; copy: Copy; variant: VariantRow; base: Omit<CarouselSlideChangeTarget, 'action' | 'positions' | 'differentPicture'> },
): Promise<CarouselSlideChangeTarget> {
  const { slides, copy, variant, base } = context
  const fixes = [...(request.slideFixes ?? [])].sort((a, b) => a.position - b.position)
  const hasWords = (fix: SlideFix) => Boolean(fix.words) && (['headline', 'body'] as const).some((field) => fix.words![field] !== undefined)
  const empty = fixes.filter((fix) => !hasWords(fix) && fix.newPicture !== true && !fix.photo && !fix.pictureNote?.trim()).map((fix) => fix.position)
  if (empty.length > 0) throw new CarouselSlideChangeRefusal(`Nothing was painted: say what changes on ${label(empty)} (new words, a new picture, or both).`)
  const worded = fixes.filter(hasWords)
  const problems = worded.flatMap((fix) => rewrittenSlideProblems(copy, { position: fix.position, words: fix.words!, operatorWords: request.operatorWords })
    .map((problem) => fixes.length > 1 ? `Slide ${fix.position}: ${problem}` : problem))
  if (problems.length > 0) throw new CarouselSlideChangeRefusal(`Nothing was painted. ${problems.join(' ')}`)
  let next = worded.reduce((acc, fix) => copyWithRewrittenSlide(acc, { position: fix.position, words: fix.words! }), copy)
  const wordedAt = worded.map((fix) => fix.position)
  const numbers = worded.length > 0 ? numberCheckWithOperatorWords(next, [request.operatorWords]) : null
  const invented = numbers?.invented.filter((figure) => wordedAt.some((position) => figure.where === `slide ${position}`)) ?? []
  if (invented.length > 0) {
    const named = Array.from(new Set(invented.map((figure) => `"${figure.surface}"`))).slice(0, 3).join(', ')
    throw new CarouselSlideChangeRefusal(`Nothing was painted: the new words carry a figure that is not in the piece's sources or your own words (${named}). Use only figures from the sources or from what you wrote, or leave the figure out.`)
  }
  await claimRender(client, variant.id, request.owner)
  try {
    if (worded.length > 0) {
      // ENG-989 — the client's lessons, on the rewritten slides alone (the rest of the deck is painted already).
      const lessons = await enforceLessonsOnCarouselCopy({
        client,
        workspaceId: request.workspaceId,
        metadata: null,
        carouselCopy: {
          ...(next.copy_meaning ? { copy_meaning: next.copy_meaning } : {}),
          slides: wordedAt.map((position, index) => ({ ...(slidesOf(next)[position - 1] as Record<string, unknown>), position: index + 1 })),
        },
        ...(request.deadlineAt === undefined ? {} : { deadlineAt: request.deadlineAt }),
      })
      const fixed = slidesOf(lessons?.carouselCopy) as Array<{ content?: Record<string, unknown> } | undefined>
      worded.forEach((fix, index) => {
        const content = fixed[index]?.content
        if (!content) return
        next = copyWithRewrittenSlide(next, {
          position: fix.position,
          words: {
            ...(fix.words!.headline !== undefined ? { headline: String(content.headline ?? '') } : {}),
            ...(fix.words!.body !== undefined ? { body: String(content.body ?? '') } : {}),
          },
        })
      })
      const saved = numbers ? numberCheckWithOperatorWords(next, [request.operatorWords]) : null
      if (saved) next = { ...next, number_check: saved.record }
    }
    const chosen = fixes.filter((fix) => fix.photo !== undefined)
    // ENG-2038 — a picture note asks for a new picture, searched for with the note (web, Pexels, then AI).
    const noted = fixes.flatMap((fix) => {
      const note = fix.photo ? undefined : cleanPhotoSubject(fix.pictureNote)
      return note ? [{ position: fix.position, note }] : []
    })
    const notedAt = new Set(noted.map((entry) => entry.position))
    const realNoted = noted
      .filter(({ note, position }) => asksForRealPhoto(note) && !slideHasNoPictureArea(variant.render_metadata, position))
      .map(({ position }) => position)
    const newPicture = fixes.filter((fix) => (fix.newPicture === true || notedAt.has(fix.position)) && !fix.photo).map((fix) => fix.position)
    // A slide with new words and no new picture shows its own real photo again (ENG-1500, staging 21 Oct);
    // ENG-1936 step 6 — a slide whose still the reviewer chose shows that one instead.
    const kept = new Map<number, SlidePhotoRequest>([
      ...worded
        .filter((fix) => fix.newPicture !== true && !fix.photo && !notedAt.has(fix.position))
        .map((fix) => [fix.position, slideRealPhoto(variant.render_metadata, fix.position)] as const)
        .filter((entry): entry is readonly [number, Extract<SlidePhotoRequest, { kind: 'keep_photo' }>] => entry[1] !== undefined),
      ...chosen.map((fix) => [fix.position, fix.photo!] as const),
      ...noted.map(({ position, note }) => [position, { kind: 'search_again' as const, subject: note, ...lastSearchForSlide(variant.render_metadata, position) }] as const),
    ])
    const renderCopy = kept.size > 0 ? copyWithSlidePhotoRequests(next, kept) : undefined
    const stills = chosen.flatMap((fix) => (fix.photo?.kind === 'keep_photo' ? [{ position: fix.position, photo: fix.photo }] : []))
    const uploads = chosen.flatMap((fix) => (fix.photo?.kind === 'operator_photo' ? [{ position: fix.position, photo: fix.photo }] : []))
    const artwork = slidesCarrying(variant.render_metadata, [NO_REAL_PHOTO_ARTWORK_CHOSEN_CODE, NO_REAL_PHOTO_ARTWORK_UNATTENDED_CODE])
      .filter((position) => slides.includes(position) && !kept.has(position))
    return {
      ...base,
      action: 'redo',
      positions: slides,
      differentPicture: newPicture.length > 0,
      ...(artwork.length > 0 ? { artworkPositions: artwork } : {}),
      ...(worded.length > 0 || chosen.length > 0 || noted.length > 0 ? { rewritten: { carouselCopy: next, ...(renderCopy ? { renderCopy } : {}) } } : {}),
      fixes: {
        newPicture,
        newWords: wordedAt,
        ...(stills.length > 0 ? { chosenPhoto: stills.map((fix) => fix.position), chosenSources: stills.map((fix) => ({ position: fix.position, sourceUrl: fix.photo.sourceUrl })) } : {}),
        ...(uploads.length > 0 ? { uploaded: uploads.map((fix) => ({ position: fix.position, ref: fix.photo.ref })) } : {}),
        ...(noted.length > 0 ? { notes: noted } : {}),
        // Review of #2888 — never on a text card: its design holds no photo, so "none found" would be the wrong reason.
        ...(realNoted.length > 0 ? { realOnly: realNoted } : {}),
      },
    }
  } catch (error) {
    await releaseRender(client, variant.id, request.owner, request.deadlineAt)
    throw error
  }
}

export async function prepareCarouselSlideChange(client: SupabaseClient, request: CarouselSlideChangeRequest): Promise<CarouselSlideChangeTarget> {
  const piece = await loadPiece(client, request)
  const copy = (piece?.carousel_copy && typeof piece.carousel_copy === 'object' ? piece.carousel_copy : null) as Copy | null
  const total = slidesOf(copy).length
  if (!piece || !copy || total === 0 || copy.picture_brief) {
    throw new CarouselSlideChangeRefusal(`Piece ${request.contentOutputId} is not a carousel in this workspace, so it has no slides to change.`)
  }
  if (piece.is_current === false) {
    throw new CarouselSlideChangeRefusal("That piece is an earlier version of its story; only the current version's slides can be changed. Use the content_output_id list_content_feed shows now.")
  }
  if (piece.review_status === 'published') {
    throw new CarouselSlideChangeRefusal('This carousel is already published, so its slides were not changed. Make a new carousel for the changed version.')
  }

  const variantId = typeof request.variantId === 'string' && request.variantId.trim() && request.variantId.trim() !== NIL_UUID ? request.variantId.trim() : undefined
  let query = client.from('content_render_variants')
    .select('id,run_id,method,status,is_selected,image_urls,render_metadata')
    .eq('content_output_id', request.contentOutputId)
    .eq('client_workspace_id', request.workspaceId)
  query = variantId ? query.eq('id', variantId) : query.eq('is_selected', true)
  const { data, error } = await query.maybeSingle()
  if (error) throw new Error(`Could not read the carousel render: ${postgrestErrorText(error)}`)
  const variant = data as VariantRow | null
  if (!variant) {
    throw new CarouselSlideChangeRefusal(variantId
      ? `Variant ${variantId} is not a render of piece ${request.contentOutputId} in this workspace. Call again without variant_id to use the piece's selected render.`
      : `Piece ${request.contentOutputId} has no selected render yet, so there are no slides to change.`)
  }
  if (variant.method !== 'ai_reference') {
    throw new CarouselSlideChangeRefusal('This carousel was made with real photos on the layered layout, and single slides can be added or redone only on a painted carousel. Nothing was changed. To get the extra or different slide, make the carousel again with that slide in its copy.')
  }
  if (variant.status !== 'pass' && variant.status !== 'needs_review') {
    throw new CarouselSlideChangeRefusal('That render is not complete, so its slides cannot be kept as they are. Nothing was changed.')
  }
  if (variant.is_selected !== true) {
    throw new CarouselSlideChangeRefusal('That render is no longer the one selected for this piece, so nothing was changed. Call again without variant_id to change the selected render.')
  }
  const heldBy = activeSlideChangeClaim(variant.render_metadata, Date.now())
  if (heldBy && heldBy.owner !== request.owner) throw new CarouselSlideChangeRefusal(BUSY)
  if (activeNoPhotoClaim(variant.render_metadata)) {
    throw new CarouselSlideChangeRefusal('An earlier change to this carousel\'s slides is still being carried out, so nothing was changed. Wait for it to finish, then ask again.')
  }
  const painted = (variant.render_metadata as { copy_fingerprint?: unknown } | null)?.copy_fingerprint
  const copyFingerprint = carouselCopyFingerprint(copy)
  if (typeof painted === 'string' && painted !== copyFingerprint) throw new CarouselSlideChangeRefusal(COPY_CHANGED)
  const imageUrls = Array.isArray(variant.image_urls) ? variant.image_urls : []
  if (imageUrls.length !== total || imageUrls.some((url) => typeof url !== 'string' || !url)) {
    throw new CarouselSlideChangeRefusal('The current render is missing a slide, so its other slides cannot be kept as they are. Re-render the carousel first.')
  }

  const base = {
    runId: variant.run_id,
    contentOutputId: request.contentOutputId,
    workspaceId: request.workspaceId,
    sourceVariantId: variant.id,
    copyFingerprint,
    owner: request.owner,
  }

  if (request.action === 'redo') {
    const slides = Array.from(new Set(request.slideFixes ? request.slideFixes.map((fix) => fix.position) : request.slides ?? [])).sort((a, b) => a - b)
    if (request.slideFixes && slides.length !== request.slideFixes.length) throw new CarouselSlideChangeRefusal('Each slide can be fixed once per round.')
    if (slides.length === 0) throw new CarouselSlideChangeRefusal('Name the slide to redo (slides).')
    if (slides.length > MAX_CHANGED_SLIDES) throw new CarouselSlideChangeRefusal(`At most ${MAX_CHANGED_SLIDES} slides can be redone at once. Redo the first ${MAX_CHANGED_SLIDES}, then the rest.`)
    const outside = slides.filter((slide) => !Number.isInteger(slide) || slide < 1 || slide > total)
    if (outside.length > 0) throw new CarouselSlideChangeRefusal(`This carousel has ${total} slides, so ${label(outside)} cannot be redone.`)
    if (request.slideFixes) return prepareSlideFixes(client, request, { slides, copy, variant, base })
    if (request.newCopy) return prepareRewrite(client, request, { slides, copy, variant, base })
    if (request.paintArtwork) refusePaintArtwork(request, { slides, copy, variant })
    // ENG-921 — the photo the operator asked for on those slides, checked before anything is painted.
    const photo = request.paintArtwork ? undefined : await preparePhotoRequests(client, request, { slides, copy, variant })
    // Review round 1 — a slide painted as artwork on a "no illustrations" deck stays artwork when redone
    // (ENG-921: unless a photo is now asked for on it).
    // ENG-1237 — or the operator agreed to artwork for them.
    const artwork = request.paintArtwork
      ? slides
      : photo
        ? []
        : slidesCarrying(variant.render_metadata, [NO_REAL_PHOTO_ARTWORK_CHOSEN_CODE, NO_REAL_PHOTO_ARTWORK_UNATTENDED_CODE])
          .filter((position) => slides.includes(position))
    await claimRender(client, variant.id, request.owner)
    return {
      ...base,
      action: 'redo',
      positions: slides,
      // A search again never brings back the photo the slide showed; the operator's own photo is placed
      // even when it is the one the slide already showed (review round 1).
      differentPicture: photo ? photo.kind === 'search_again' : request.differentPicture !== false,
      ...(artwork.length > 0 ? { artworkPositions: artwork } : {}),
      ...(photo ? { photo } : {}),
    }
  }

  if (request.operatorPhoto || request.searchAgain || request.photoSubject) {
    throw new CarouselSlideChangeRefusal('A photo for a slide (the operator\'s own, or a search again) goes with action "redo" on that slide, not with "add". Nothing was painted.')
  }
  const newSlides = (request.newSlides ?? []).map((slide) => ({ headline: String(slide.headline ?? '').trim(), body: String(slide.body ?? '').trim() }))
  if (newSlides.length === 0) throw new CarouselSlideChangeRefusal('Pass the new slide\'s words (new_slides).')
  if (newSlides.length > MAX_CHANGED_SLIDES) throw new CarouselSlideChangeRefusal(`At most ${MAX_CHANGED_SLIDES} slides can be added at once.`)
  if (total + newSlides.length > MAX_DECK_SLIDES) throw new CarouselSlideChangeRefusal(`A carousel holds at most ${MAX_DECK_SLIDES} slides; this one has ${total}.`)
  // A place the model names that the operator did not is not taken: "at the end" stays the end.
  const insertAfter = request.insertAfter !== undefined && operatorNamedPlace(request.operatorWords, request.insertAfter)
    ? request.insertAfter
    : defaultInsertAfter(copy)
  if (!Number.isInteger(insertAfter) || insertAfter < 1 || insertAfter > total) {
    throw new CarouselSlideChangeRefusal(`insert_after must be a slide of this carousel (1 to ${total}); the cover always stays first.`)
  }
  const problems = addedSlideProblems(copy, { insertAfter, slides: newSlides, operatorWords: request.operatorWords })
  if (problems.length > 0) throw new CarouselSlideChangeRefusal(`Nothing was painted. ${problems.join(' ')}`)

  let next = copyWithAddedSlides(copy, { insertAfter, slides: newSlides })
  const positions = addedPositions(insertAfter, newSlides.length)
  // ENG-987 — a figure on a new slide must be in the piece's sources or the operator's own words.
  const numbers = numberCheckWithOperatorWords(next, [request.operatorWords])
  if (numbers) {
    const onNew = numbers.invented.filter((figure) => positions.some((position) => figure.where === `slide ${position}`))
    if (onNew.length > 0) {
      const named = Array.from(new Set(onNew.map((figure) => `"${figure.surface}"`))).slice(0, 3).join(', ')
      throw new CarouselSlideChangeRefusal(`Nothing was painted: the new slide carries a figure that is not in the piece's sources or the operator's own words (${named}). Use only figures from the sources or from what the operator wrote (pass their message in operator_words), or leave the figure out.`)
    }
  }
  await claimRender(client, variant.id, request.owner)
  try {
    // ENG-989 — the client's lessons, on the new slides alone: the rest of the deck is painted already.
    let lessonCheck: LessonCheckRecord | null = null
    const addedOnly: Copy = {
      ...(next.copy_meaning ? { copy_meaning: next.copy_meaning } : {}),
      slides: positions.map((position, index) => ({ ...(slidesOf(next)[position - 1] as Record<string, unknown>), position: index + 1 })),
    }
    const lessons = await enforceLessonsOnCarouselCopy({
      client,
      workspaceId: request.workspaceId,
      metadata: null,
      carouselCopy: addedOnly,
      ...(request.deadlineAt === undefined ? {} : { deadlineAt: request.deadlineAt }),
    })
    if (lessons) {
      lessonCheck = lessons.record
      const fixed = slidesOf(lessons.carouselCopy) as Array<{ content?: Record<string, unknown> }>
      next = {
        ...next,
        slides: (slidesOf(next) as Array<Record<string, unknown>>).map((slide, index) => {
          const at = positions.indexOf(index + 1)
          if (at < 0 || !fixed[at]?.content) return slide
          const content = { ...(slide.content as Record<string, unknown>), headline: fixed[at].content!.headline ?? '', body: fixed[at].content!.body ?? '' }
          return { ...slide, content, source_content: { ...content } }
        }),
      }
    }
    // The stored number check describes the words that are saved: those after any lesson rewrite.
    const saved = numbers ? numberCheckWithOperatorWords(next, [request.operatorWords]) : null
    if (saved) next = { ...next, number_check: saved.record }
    return {
      ...base,
      action: 'add',
      positions,
      differentPicture: false,
      added: { insertAfter, carouselCopy: next, keptFrom: insertionKeptFrom(total, insertAfter, newSlides.length), lessonCheck },
    }
  } catch (error) {
    await releaseRender(client, variant.id, request.owner, request.deadlineAt)
    throw error
  }
}

/** A render that was painted but cannot be applied: never selectable as this piece's version. */
async function retireUnapplied(client: SupabaseClient, variant: { id: string; qaSnapshot: Record<string, unknown> | null }, why: string): Promise<void> {
  const qa = variant.qaSnapshot ?? {}
  const codes = Array.isArray(qa.reasonCodes) ? (qa.reasonCodes as unknown[]).filter((code): code is string => typeof code === 'string') : []
  // ENG-1598 review — a retire usually runs while the database is failing reads, so it is tried again too.
  await withRetries('retire an unapplied render', RETIRE_RETRY_WAITS_MS, undefined, async () => {
    const { error, status } = await client.from('content_render_variants')
      .update({
        status: 'failed',
        qa_snapshot: { ...qa, status: 'failed', reasonCodes: Array.from(new Set([...codes, 'slide_change_not_applied'])), safeSummary: why.slice(0, 1_000) },
        updated_at: new Date().toISOString(),
      })
      .eq('id', variant.id)
      .eq('is_selected', false)
    if (error) throw new Error(postgrestErrorText(error, status))
  })
}

const RETIRE_RETRY_WAITS_MS = [300, 1_000]

/**
 * The operation's clock: the render is given all but RENDER_RESERVE_MS (its own finishing — uploads,
 * the variant row — runs past its deadline), and the two writes that apply the change never START with
 * less than APPLY_RESERVE_MS left.
 */
const RENDER_RESERVE_MS = 35_000
const APPLY_RESERVE_MS = 10_000

/**
 * ENG-1598 (production, 22 Oct) — the reads that decide whether the change may be applied: the piece's
 * stored words and whether the source render is still selected. A read that FAILS is not a change: it
 * is tried again after a short wait (never into the apply reserve), and only a read that answered can
 * say the carousel changed.
 */
const APPLY_READ_RETRY_WAITS_MS = [200, 600]

type ApplyCheck =
  | { ok: true; piece: Awaited<ReturnType<typeof loadPiece>>; sourceSelected: boolean }
  | { ok: false; error: string }

async function readBeforeApply(client: SupabaseClient, target: CarouselSlideChangeTarget, deadlineAt: number | undefined): Promise<ApplyCheck> {
  let lastError = ''
  for (let attempt = 0; attempt <= APPLY_READ_RETRY_WAITS_MS.length; attempt += 1) {
    if (attempt > 0) {
      const pause = APPLY_READ_RETRY_WAITS_MS[attempt - 1]
      if (deadlineAt !== undefined && Date.now() + pause > deadlineAt - APPLY_RESERVE_MS) break
      await wait(pause)
    }
    try {
      const piece = await loadPiece(client, target)
      const { data: source, error } = await client.from('content_render_variants')
        .select('is_selected')
        .eq('id', target.sourceVariantId)
        .maybeSingle()
      if (error) throw new Error(`Could not read the source render: ${postgrestErrorText(error)}`)
      return { ok: true, piece, sourceSelected: (source as { is_selected?: boolean } | null)?.is_selected === true }
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error)
    }
  }
  return { ok: false, error: lastError }
}

/** Let go of the render when the change ends without reaching the paint (the handler failed before it). */
export async function releaseCarouselSlideChange(client: SupabaseClient, target: Pick<CarouselSlideChangeTarget, 'sourceVariantId' | 'owner'>): Promise<void> {
  await releaseRender(client, target.sourceVariantId, target.owner)
}

export async function applyCarouselSlideChange(
  client: SupabaseClient,
  target: CarouselSlideChangeTarget,
  input: { actorUserId: string; deadlineAt?: number },
): Promise<CarouselSlideChangeOutcome> {
  try {
    return await paintAndApply(client, target, input)
  } finally {
    await releaseRender(client, target.sourceVariantId, target.owner, input.deadlineAt)
  }
}

async function paintAndApply(
  client: SupabaseClient,
  target: CarouselSlideChangeTarget,
  input: { actorUserId: string; deadlineAt?: number },
): Promise<CarouselSlideChangeOutcome> {
  const slideCount = target.added?.keptFrom.length ?? null
  const named = label(target.positions)
  // ENG-921 — a photo asked for on the redone slides rides on the copy the repaint renders: the same
  // deck, every other slide kept as slide n, the copy itself unchanged (it is not saved).
  const photoRender = target.photo
    ? {
        carouselCopy: target.photo.renderCopy,
        keptFrom: slidesOf(target.photo.renderCopy).map((_, index) => (target.positions.includes(index + 1) ? null : index + 1)),
      }
    : undefined
  const render = await renderAiReferenceCarouselForRun({
    runId: target.runId,
    serviceClient: client,
    expectedWorkspaceId: target.workspaceId,
    ...(input.deadlineAt === undefined ? {} : { deadlineAt: input.deadlineAt - RENDER_RESERVE_MS }),
    repaint: {
      sourceVariantId: target.sourceVariantId,
      positions: target.positions,
      artwork: false,
      ...(target.added
        ? { added: { carouselCopy: target.added.carouselCopy, keptFrom: target.added.keptFrom } }
        : target.rewritten
          ? { added: { carouselCopy: target.rewritten.renderCopy ?? target.rewritten.carouselCopy, keptFrom: slidesOf(target.rewritten.carouselCopy).map((_, index) => (target.positions.includes(index + 1) ? null : index + 1)) } }
          : photoRender ? { added: photoRender } : {}),
      ...(target.fixes
        ? (target.fixes.newPicture.length > 0 ? { avoidRedonePhotos: target.fixes.newPicture } : {})
        : target.action === 'redo' && target.differentPicture ? { avoidRedonePhotos: true } : {}),
      ...(target.artworkPositions?.length ? { artworkPositions: target.artworkPositions } : {}),
    },
  })
  const total = slideCount ?? render.total
  const failed = (note: string, variantId?: string): CarouselSlideChangeOutcome => ({
    status: 'failed',
    ...(variantId ? { variantId } : {}),
    renderedCount: render.rendered,
    expectedCount: render.total,
    slideCount: total,
    note,
  })
  if (!render.ok || !render.variant) {
    return failed(`${named[0].toUpperCase()}${named.slice(1)} could not be painted (${(render.error ?? 'render failed').slice(0, 300)}). Nothing was changed: the carousel the operator had is still selected.`, render.variant?.id)
  }
  const variant = render.variant

  // ENG-921 — the photo asked for is checked on the render itself before anything is applied: the
  // operator's own photo must be on its slide; a search again must have found a photo for one slide at least.
  const photoResults = target.photo ? slidePhotoResults(variant.renderMetadata, target.positions) : []
  // Review round 1 — and it must be THEIR photo for this request, not another of the operator's photos.
  const asked = new Map(target.photo?.requests.map((entry) => [entry.position, entry.request.kind === 'operator_photo' ? entry.request.ref : undefined]) ?? [])
  if (target.photo?.kind === 'operator_photo' && !photoResults.every((result) => result.placed && result.operatorSupplied && result.sourceUrl === asked.get(result.position))) {
    const why = `The operator's photo could not be placed on ${named}, so this render was not applied.`
    await retireUnapplied(client, variant, why)
    return failed(`${why} Nothing was changed: the carousel the operator had is still selected. Do not say the photo is on the slide.`)
  }
  // ENG-2038 — the reviewer's uploaded photo must be on its slide, or nothing is applied.
  const uploadedAt = new Map((target.fixes?.uploaded ?? []).map((entry) => [entry.position, entry.ref]))
  if (uploadedAt.size > 0) {
    const missed = slidePhotoResults(variant.renderMetadata, [...uploadedAt.keys()])
      .filter((result) => !(result.placed && result.operatorSupplied && result.sourceUrl === uploadedAt.get(result.position)))
      .map((result) => result.position)
    if (missed.length > 0) {
      const why = `Your photo could not be placed on ${label(missed)}, so this render was not applied.`
      await retireUnapplied(client, variant, why)
      return failed(`${why} Nothing was changed: the carousel is as it was.`)
    }
  }
  // ENG-1936 step 6 — a still the reviewer chose must be on its slide, or nothing is applied (staging,
  // 5 Nov: the desk refused it as a kept slide's photo and slide 2 came back as artwork, unannounced).
  const missedStills = (target.fixes?.chosenSources ?? []).filter(({ position, sourceUrl }) => {
    const slides = (variant.renderMetadata as { slides?: unknown } | null)?.slides
    const slide = (Array.isArray(slides) ? slides : []).find((entry) => (entry as { position?: unknown })?.position === position) as { content_asset?: { asset_type?: unknown; source_url?: unknown } } | undefined
    return !(slide?.content_asset?.asset_type === 'real_photo' && slide.content_asset.source_url === sourceUrl)
  }).map((entry) => entry.position)
  if (missedStills.length > 0) {
    // Staging, 6 Nov: slide 5's design holds no picture — saying "choose a different still" sent the reviewer round again.
    const noPlace = missedStills.filter((position) => {
      const slides = (variant.renderMetadata as { slides?: unknown } | null)?.slides
      const slide = (Array.isArray(slides) ? slides : []).find((entry) => (entry as { position?: unknown })?.position === position) as { content_asset?: { reason_code?: unknown } } | undefined
      return slide?.content_asset?.reason_code === 'layout_has_no_picture'
    })
    if (noPlace.length === missedStills.length) {
      const why = `The design of ${label(noPlace)} has no place for a photo, so the chosen still could not go on it and this render was not applied.`
      await retireUnapplied(client, variant, why)
      return failed(`${why} Nothing was changed: the carousel is as it was.`)
    }
    const why = `The chosen still could not be placed on ${label(missedStills)}, so this render was not applied.`
    await retireUnapplied(client, variant, why)
    return failed(`${why} Nothing was changed: the carousel is as it was. Choose a different still, or a still not already on another slide.`)
  }
  // ENG-2447 (phase 5; Dhoni: 7 painted edits, Sharjah: a fake HQ) — a slide asked to show a REAL photo (a Fix slides
  // note, or chat's search subject) that got none is never painted in its place: nothing is applied, and the person is
  // told what the search found.
  const realOnly = Array.from(new Set([
    ...(target.fixes?.realOnly ?? []),
    ...(target.photo?.kind === 'search_again' ? target.photo.realOnly ?? [] : []),
  ])).filter((position) => target.positions.includes(position))
  if (realOnly.length > 0) {
    const results = slidePhotoResults(variant.renderMetadata, realOnly)
    const missed = results.filter((result) => !result.placed).map((result) => result.position)
    if (missed.length > 0) {
      // Review of #2888 — the render is one version of the deck: a slide that missed cannot be left out of it, so it is
      // not applied, and the note says how to keep what WAS found.
      const found = results.filter((result) => result.placed).map((result) => result.position)
      const others = target.positions.filter((position) => !realOnly.includes(position))
      const keep = [
        ...(found.length > 0 ? [`A real photo was found for ${label(found)}: ask for ${found.length === 1 ? 'that slide' : 'those slides'} alone to keep it.`] : []),
        ...(others.length > 0 ? [`The other changes asked for ${label(others)} were not applied either: ask for them again without ${label(missed)}.`] : []),
      ]
      const why = `${searchAgainNote(results)} No real photo was found for ${label(missed)}, so nothing was painted in its place and this render was not applied.${keep.length > 0 ? ` ${keep.join(' ')}` : ''}`
      await retireUnapplied(client, variant, why)
      return {
        status: 'no_photo_found',
        renderedCount: render.rendered,
        expectedCount: render.total,
        slideCount: total,
        note: `${why} Nothing was changed: the carousel is as it was. Tell the person no real photo was found; do not paint or edit a picture instead unless they ask for one.`,
      }
    }
  }
  // ENG-1237 (production, 11 Oct) — a search that placed no photo used to retire the whole render, even
  // when the slide had been repainted fine in the deck's own style. Now (Andre, 11 Oct): on a deck that
  // allows pictures, that repaint is the redo and is offered; on a deck of real photos only (the slide
  // came out text-only), nothing is applied and the operator is asked before artwork is painted.
  const searchFoundNone = target.photo?.kind === 'search_again' && !photoResults.some((result) => result.placed)
  if (searchFoundNone) {
    const why = searchAgainNote(photoResults)
    const textOnly = slidesCarrying(variant.renderMetadata, [NO_REAL_PHOTO_TEXT_ONLY_CODE]).filter((position) => target.positions.includes(position))
    if (textOnly.length > 0) {
      await retireUnapplied(client, variant, `Searched again: no photo passed. ${why}`)
      return {
        status: 'no_photo_found',
        renderedCount: render.rendered,
        expectedCount: render.total,
        slideCount: total,
        note: `${why} Nothing was changed: the carousel the operator had is still selected. This deck uses real photos only, so ask the operator whether to paint ${named} as artwork in the deck's own style instead. Only if they agree, call change_carousel_slides again (action "redo", the same slides) with paint_artwork true.`,
      }
    }
  }

  // Review round 1 — the copy and the selection are two writes: never start them with the clock nearly
  // out, or a process stopped between them leaves words and pictures of different lengths.
  const tooLate = () => input.deadlineAt !== undefined && Date.now() > input.deadlineAt - APPLY_RESERVE_MS
  const retireTooLate = async () => {
    const why = 'The change was painted too close to its time limit to be applied safely, so this render was not applied.'
    await retireUnapplied(client, variant, why)
    return failed(`${why} Nothing was changed; ask again to try once more.`)
  }
  if (tooLate()) return retireTooLate()
  // Only now is anything applied — and only if nothing changed while it was painted.
  const check = await readBeforeApply(client, target, input.deadlineAt)
  // ENG-1598 review — a slow (or retried) read must not start the two writes inside the reserve either.
  if (check.ok && tooLate()) return retireTooLate()
  if (!check.ok) {
    // ENG-1598 — a read that failed is not a change: say so, and nothing is applied.
    console.warn('[change-carousel-slides] could not check the carousel before applying:', { contentOutputId: target.contentOutputId, error: check.error })
    const why = "Couldn't check the carousel before applying the change, so nothing was changed and this render was not applied."
    await retireUnapplied(client, variant, why)
    return failed(`${why} The carousel the operator had is still selected; ask again to try once more.`)
  }
  const { piece, sourceSelected } = check
  const current = (piece?.carousel_copy && typeof piece.carousel_copy === 'object' ? piece.carousel_copy : null) as Copy | null
  if (!current || carouselCopyFingerprint(current) !== target.copyFingerprint || !sourceSelected) {
    const why = 'The carousel was changed while this was being painted (its words were edited, or another render was selected), so this render was not applied.'
    await retireUnapplied(client, variant, why)
    return failed(`${why} Nothing else was changed; ask again if the change is still wanted.`)
  }
  let saved: Copy | null = null
  const changedCopy = target.added?.carouselCopy ?? target.rewritten?.carouselCopy
  if (changedCopy) {
    const next = {
      ...current,
      slides: changedCopy.slides,
      ...(changedCopy.copy_meaning ? { copy_meaning: changedCopy.copy_meaning } : {}),
      ...(changedCopy.number_check ? { number_check: changedCopy.number_check } : {}),
    }
    const { error } = await writeCarouselCopy(client, { contentOutputId: target.contentOutputId, workspaceId: target.workspaceId, copy: next })
    if (error) {
      await retireUnapplied(client, variant, `The new slides could not be saved (${error.message}), so this render was not applied.`)
      return failed(`The new slides were painted but could not be saved (${error.message.slice(0, 200)}). Nothing was changed: the carousel the operator had is still selected.`)
    }
    saved = next
  }
  // Read the log BEFORE selection. Selecting a render clears `rejection_reason` on the row;
  // the snapshot is what keeps that reject on the version it belongs to.
  const logBefore = await readPieceLogSnapshot(client, target.contentOutputId).catch(() => null)
  // The selection itself; the compliance bookkeeping after it is its own step (review round 1): a
  // failure there must never undo a selection that happened.
  const { error: selectError } = await client.rpc('select_content_render_variant', { p_variant_id: variant.id })
  if (selectError) {
    // Put the words back as they were, so the render still selected matches them.
    if (saved) {
      const { error: restoreError } = await writeCarouselCopy(client, { contentOutputId: target.contentOutputId, workspaceId: target.workspaceId, copy: current })
      if (restoreError) console.error('[change-carousel-slides] could not put the words back after a failed selection:', { contentOutputId: target.contentOutputId, error: restoreError.message })
    }
    await retireUnapplied(client, variant, `This render could not be selected (${selectError.message}).`)
    return failed(`The change was painted but could not be applied (${selectError.message.slice(0, 200)}). Nothing was changed: the carousel the operator had is still selected.`)
  }
  try {
    await onContentEdited(client, target.contentOutputId, input.actorUserId)
  } catch (error) {
    console.warn('[change-carousel-slides] compliance edit hook failed after the selection:', error instanceof Error ? error.message : error)
  }
  const maker = await resolveCreator(client, input.actorUserId).catch(() => ({ createdBy: 'The agent' as const, createdByKind: 'agent' as const }))
  await appendPieceVersion(client, logBefore, {
    createdBy: maker.createdBy,
    createdByKind: maker.createdByKind,
    changed: target.action === 'add' ? `Added ${named}.` : target.fixes ? `Fixed ${named}.${fixRoundDetail(target.fixes)}` : target.rewritten ? `Changed the words on ${named}.` : `Redid ${named}.`,
    key: `variant:${variant.id}`,
    previousVariantId: target.sourceVariantId,
  })
  if (target.added && saved && target.added.lessonCheck) {
    // ENG-989 — the new slides' lesson record joins the piece's; the refresh holds a broken one for review.
    const previous = (piece?.lesson_check && typeof piece.lesson_check === 'object' ? piece.lesson_check : null) as LessonCheckRecord | null
    await persistLessonCheck(client, target.contentOutputId, mergedAddedSlidesLessonCheck(
      previous,
      target.added.lessonCheck,
      { insertAfter: target.added.insertAfter, count: target.positions.length },
      saved,
    ))
  }
  // ENG-1010 — every change repaints slides, so the lessons about the pictures are read on the deck now
  // selected (a redone slide may now carry its photo, or have lost it).
  await refreshLessonCheckAfterRender(client, {
    contentOutputId: target.contentOutputId,
    workspaceId: target.workspaceId,
    // Its own writes after the selection keep the apply reserve clear.
    ...(input.deadlineAt === undefined ? {} : { deadlineAt: input.deadlineAt - APPLY_RESERVE_MS }),
  })
  const one = target.positions.length === 1
  // Review round 1 — a painted slide that came out text-only (no real photo passed on a "no
  // illustrations" deck) is named, with the way to paint artwork for it.
  const textOnly = slidesCarrying(variant.renderMetadata, [NO_REAL_PHOTO_TEXT_ONLY_CODE]).filter((position) => target.positions.includes(position))
  const textOnlyNote = textOnly.length > 0
    ? ` ${label(textOnly)[0].toUpperCase()}${label(textOnly).slice(1)} came out text-only: no real photo passed its checks, and this deck asks for no illustrations. resolve_no_photo_slides can paint artwork for ${textOnly.length === 1 ? 'it' : 'them'} if the operator wants.`
    : ''
  const photoNote = target.photo?.kind === 'operator_photo'
    ? ` ${named[0].toUpperCase()}${named.slice(1)} now shows the operator's own photo, placed as they gave it (never redrawn).`
    : target.photo?.kind === 'search_again'
      ? ` ${searchAgainNote(photoResults)}${searchFoundNone ? ` So ${named} was repainted in the deck's own style instead, with no real photo.` : ''}`
      : target.artworkPositions?.length && target.action === 'redo' && target.photo === undefined && target.artworkPositions.length === target.positions.length
        ? ` ${named[0].toUpperCase()}${named.slice(1)} ${one ? 'is' : 'are'} now artwork in the deck's own style.`
        : ''
  // ENG-1635 (production, 24 Oct) — with no kept photo, the new render's slide says what it shows: a real
  // photo (matched again, or newly found), or a picture painted again with the new words. Said either way:
  // with nothing said, the chat told the operator "picture unchanged" over a new AI picture.
  const repaintedPicture = target.differentPicture || target.rewritten?.renderCopy || textOnly.length === target.positions.length
    ? ''
    : target.positions.every((position) => slideShowsRealPhoto(variant.renderMetadata, position))
      ? ', with a real photo matched to its new words (it may differ from the one it showed before)'
      : '; its picture was painted again with the new words and looks different (never tell the operator its picture is unchanged)'
  const note = target.fixes
    ? `Fixed ${named}: only ${one ? 'that slide was' : 'those slides were'} repainted, in the deck's own style${target.fixes.newWords.length > 0 ? `, with new words on ${label(target.fixes.newWords)}` : ''}${target.fixes.newPicture.length > 0 ? ` and a new picture on ${label(target.fixes.newPicture)}` : ''}${target.fixes.chosenPhoto?.length ? ` and the chosen still on ${label(target.fixes.chosenPhoto)}` : ''}; every other slide is exactly as it was. This is a new version of the same piece (variant ${variant.id}), selected and waiting for review; the earlier version is kept.${textOnlyNote}`
    : target.rewritten
    ? `Changed the words on ${named} and repainted only that slide, in the deck's own style${target.differentPicture ? ' with a different picture' : target.rewritten.renderCopy ? (slidePhotoResults(variant.renderMetadata, target.positions).some((result) => result.placed) ? ', with the same real photo placed again' : '; its earlier photo could not be placed again, so its picture is new') : repaintedPicture}; every other slide is exactly as it was.${target.rewritten.photoSetAside ? ' The photo arguments sent with the new words were not used: a different photo for the slide is its own change (redo with own_photo_path or search_again) if the operator wants one.' : ''} This is a new version of the same piece (variant ${variant.id}), selected and waiting for review; the earlier version is kept.${textOnlyNote}`
    : target.action === 'add'
    ? `Added ${named} to the carousel, which now has ${total} slides. Only the new ${one ? 'slide was' : 'slides were'} painted, in the deck's own style; every other slide is exactly as it was. This is a new version of the same piece (variant ${variant.id}), selected and waiting for review; the earlier version is kept.${textOnlyNote}`
    : `Redid ${named}: only ${one ? 'that slide was' : 'those slides were'} repainted${target.differentPicture ? ' (the photo it showed is not reused)' : ''}; every other slide is exactly as it was.${photoNote} This is a new version of the same piece (variant ${variant.id}), selected and waiting for review; the earlier version is kept.${textOnlyNote}`
  return { status: 'rendered', variantId: variant.id, renderedCount: render.rendered, expectedCount: render.total, slideCount: total, note }
}

/**
 * ENG-921 (staging, 2 Oct) — the model filled the photo arguments loosely, twice:
 *  - what the photo should show ("Huawei Mate phone") where the operator's photo PATH goes, beside
 *    search_again: text that is not a storage path at all is read as the search's subject;
 *  - an attached photo's real path together with a search or a subject: the operator's own photo wins
 *    ("use their photo when they attached one"), and nothing is searched.
 */
function ownPhotoArgs(path: string, searchAgain: boolean, subject: string): Pick<CarouselSlideChangeRequest, 'operatorPhoto' | 'searchAgain' | 'photoSubject'> {
  if (path.includes('/')) return { operatorPhoto: path }
  const asSubject = subject || (searchAgain ? path : '')
  return {
    ...(searchAgain ? { searchAgain: true } : {}),
    ...(asSubject ? { photoSubject: asSubject } : {}),
  }
}

/** ENG-1500 — `new_copy` as the request's `newCopy`: only the string fields the model passed. */
function newCopyArg(raw: unknown): Pick<CarouselSlideChangeRequest, 'newCopy'> {
  if (!raw || typeof raw !== 'object') return {}
  const value = raw as Record<string, unknown>
  const newCopy: RewrittenSlideCopy = {}
  // Staging, 21 Oct — "change slide 3's headline" came with `body: ""`, and the slide was painted with
  // no body (the painter then set the old headline there). An empty field is "keep it", never "clear it".
  if (typeof value.headline === 'string' && value.headline.trim()) newCopy.headline = value.headline.trim()
  if (typeof value.body === 'string' && value.body.trim()) newCopy.body = value.body.trim()
  return newCopy.headline === undefined && newCopy.body === undefined ? {} : { newCopy }
}

/** The tool's arguments as a request: one reading for both callers (the effect handler and the direct path). */
export function carouselSlideChangeRequest(args: Record<string, unknown>, workspaceId: string, owner: string): CarouselSlideChangeRequest {
  const str = (value: unknown) => (typeof value === 'string' ? value : '')
  const newSlides = Array.isArray(args.new_slides)
    ? args.new_slides.map((slide) => ({ headline: str((slide as Record<string, unknown>)?.headline), body: str((slide as Record<string, unknown>)?.body) }))
    : undefined
  return {
    workspaceId,
    owner,
    contentOutputId: str(args.content_output_id),
    ...(str(args.variant_id) ? { variantId: str(args.variant_id) } : {}),
    action: args.action === 'add' ? 'add' : 'redo',
    ...(Array.isArray(args.slides) ? { slides: args.slides.map(Number) } : {}),
    ...(newSlides ? { newSlides } : {}),
    ...(typeof args.insert_after === 'number' ? { insertAfter: args.insert_after } : {}),
    ...(str(args.operator_words) ? { operatorWords: str(args.operator_words) } : {}),
    ...(typeof args.different_picture === 'boolean' ? { differentPicture: args.different_picture } : {}),
    ...newCopyArg(args.new_copy),
    ...ownPhotoArgs(str(args.own_photo_path), args.search_again === true || args.real_photo_only === true, str(args.photo_subject)),
    ...(args.paint_artwork === true ? { paintArtwork: true } : {}),
    ...(args.real_photo_only === true ? { realPhotoOnly: true } : {}),
  }
}

/**
 * The tool result's data: ONE shape for both producers (the durable effect — live chat — and the
 * direct path), declared in both output-contract layers.
 */
export function carouselSlideChangeResultData(target: CarouselSlideChangeTarget, outcome: CarouselSlideChangeOutcome) {
  return {
    contentOutputId: target.contentOutputId,
    sourceVariantId: target.sourceVariantId,
    action: target.action,
    slides: target.positions,
    status: outcome.status,
    ...(outcome.variantId ? { variantId: outcome.variantId } : {}),
    slideCount: outcome.slideCount,
    renderedCount: outcome.renderedCount,
    expectedCount: outcome.expectedCount,
    // Both contract layers cap the note at 1,000 characters (ENG-921: a search again's adds to it).
    note: outcome.note.slice(0, 1_000),
  }
}

/**
 * ENG-2038 (Andre, 11 Nov: the note is logged "to log complete changes for the regeneration") — what a
 * "Fix slides" round asked for the pictures, for the version list. PURE.
 */
export function fixRoundDetail(fixes: NonNullable<CarouselSlideChangeTarget['fixes']>): string {
  const parts = [
    ...(fixes.notes ?? []).map((entry) => `slide ${entry.position} picture note: "${entry.note}"`),
    ...(fixes.uploaded ?? []).map((entry) => `slide ${entry.position}: your own photo`),
  ]
  return parts.length > 0 ? ` (${parts.join('; ')})` : ''
}

/** ENG-2040 — a list of per-slide records with the removed slides left out and the rest renumbered. */
function withoutRemovedSlides(value: unknown, removed: readonly number[], sourceVariantId?: string): unknown {
  if (!Array.isArray(value)) return value
  return value.flatMap((entry) => {
    const position = (entry as { position?: unknown } | null)?.position
    if (typeof position !== 'number') return [entry]
    const next = positionAfterRemoval(position, removed)
    if (next === null) return []
    return [{ ...(entry as Record<string, unknown>), position: next, ...(sourceVariantId ? { kept_from_variant: sourceVariantId } : {}) }]
  })
}

/** Keys that describe a prepared export of the old deck: dropped, so the export is prepared again. */
const STALE_EXPORT_KEY = /^editable_reconstruction$|canva/i
const POSITION_KEYS = new Set(['position', 'slidePosition', 'slide_position'])

/**
 * ENG-2040 (review) — every per-slide record of a render, read in the shorter deck: a record keyed by a
 * removed slide is dropped, the others renumbered — lists of `{ position }` (layout metrics, semantic
 * assignments, subject requirements, photo windows, gate results), `positions` / `slides` number lists,
 * and objects keyed by slide number (`photo_desk.windows`). A prepared export of the old deck is dropped.
 * PURE.
 */
export function renumberAfterRemoval(value: unknown, removed: readonly number[], depth = 0): unknown {
  if (depth > 8 || value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) {
    return value.flatMap((entry) => {
      if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
        const key = Object.keys(entry).find((name) => POSITION_KEYS.has(name) && typeof (entry as Record<string, unknown>)[name] === 'number')
        if (key) {
          const next = positionAfterRemoval((entry as Record<string, number>)[key], removed)
          if (next === null) return []
          return [{ ...(renumberAfterRemoval(entry, removed, depth + 1) as Record<string, unknown>), [key]: next }]
        }
      }
      return [renumberAfterRemoval(entry, removed, depth + 1)]
    })
  }
  const record = value as Record<string, unknown>
  const keys = Object.keys(record)
  const keyedBySlide = keys.length > 0 && keys.every((key) => /^[1-9]\d?$/.test(key))
  const out: Record<string, unknown> = {}
  for (const key of keys) {
    if (STALE_EXPORT_KEY.test(key)) continue
    const entry = record[key]
    if (keyedBySlide) {
      const next = positionAfterRemoval(Number(key), removed)
      if (next !== null) out[String(next)] = renumberAfterRemoval(entry, removed, depth + 1)
      continue
    }
    if ((key === 'positions' || key === 'slides') && Array.isArray(entry) && entry.every((item) => typeof item === 'number')) {
      out[key] = (entry as number[]).flatMap((position) => {
        const next = positionAfterRemoval(position, removed)
        return next === null ? [] : [next]
      })
      continue
    }
    out[key] = renumberAfterRemoval(entry, removed, depth + 1)
  }
  return out
}

/**
 * ENG-2040 (review) — the deck-level QA codes after a removal: a code some slide carried is kept only
 * while a remaining slide carries it (removing the bad slide lifts its hold); a deck-only code stays. PURE.
 */
export function deckCodesAfterRemoval(deckCodes: readonly string[], before: ReadonlyArray<readonly string[]>, after: ReadonlyArray<readonly string[]>): string[] {
  const onSlidesBefore = new Set(before.flat())
  const onSlidesAfter = new Set(after.flat())
  return deckCodes.filter((code) => !onSlidesBefore.has(code) || onSlidesAfter.has(code))
}

function slideCodes(slides: unknown): string[][] {
  return (Array.isArray(slides) ? slides : []).map((slide) => {
    const record = (slide && typeof slide === 'object' ? slide : {}) as { reason_codes?: unknown; reasonCodes?: unknown }
    const codes = Array.isArray(record.reason_codes) ? record.reason_codes : Array.isArray(record.reasonCodes) ? record.reasonCodes : []
    return codes.filter((code): code is string => typeof code === 'string')
  })
}

export type CarouselSlideRemovalOutcome =
  | { status: 'removed'; variantId: string; slideCount: number }
  | { status: 'refused'; message: string }

/**
 * ENG-2040 (Andre, 11 Nov: "an option to delete one slide entirely … sometimes the content can be
 * condensed") — remove slides from the selected render of a carousel. Nothing is painted: the new
 * render is the source render's slides without the removed ones, the piece's words follow, and the new
 * render is selected as a new version (the earlier one stays in the versions list). Free.
 */
export async function removeCarouselSlides(client: SupabaseClient, input: {
  workspaceId: string
  contentOutputId: string
  positions: readonly number[]
  actorUserId: string
  owner: string
  /** False when a repaint follows at once (it reads the lessons again itself). */
  refreshLessons?: boolean
}): Promise<CarouselSlideRemovalOutcome> {
  const refused = (message: string): CarouselSlideRemovalOutcome => ({ status: 'refused', message })
  const piece = await loadPiece(client, input)
  const copy = (piece?.carousel_copy && typeof piece.carousel_copy === 'object' ? piece.carousel_copy : null) as Copy | null
  const total = slidesOf(copy).length
  if (!piece || !copy || total === 0) return refused('This post has no slides to remove.')
  if (piece.is_current === false) return refused('This is an earlier version of the post. Open the current one to remove slides.')
  if (piece.review_status === 'published') return refused('This post is already published, so its slides cannot be removed.')
  const positions = Array.from(new Set(input.positions)).sort((a, b) => a - b)
  const problem = slideRemovalProblem(total, positions)
  if (problem) return refused(problem)

  const { data, error } = await client.from('content_render_variants')
    .select('id,run_id,method,status,is_selected,image_urls,render_metadata,qa_snapshot,model,prompt_version')
    .eq('content_output_id', input.contentOutputId)
    .eq('client_workspace_id', input.workspaceId)
    .eq('is_selected', true)
    .maybeSingle()
  if (error) throw new Error(`Could not read the carousel render: ${postgrestErrorText(error)}`)
  const source = data as (VariantRow & { qa_snapshot: unknown; model: string | null; prompt_version: string | null }) | null
  if (!source) return refused('This post has no finished slides yet.')
  if (source.status !== 'pass' && source.status !== 'needs_review') return refused('The slides are not finished yet. Wait for them, then remove the slide.')
  if (activeNoPhotoClaim(source.render_metadata)) return refused(BUSY)
  const painted = (source.render_metadata as { copy_fingerprint?: unknown } | null)?.copy_fingerprint
  if (typeof painted === 'string' && painted !== carouselCopyFingerprint(copy)) return refused(COPY_CHANGED)
  const imageUrls = Array.isArray(source.image_urls) ? source.image_urls as unknown[] : []
  if (imageUrls.length !== total || imageUrls.some((url) => typeof url !== 'string' || !url)) {
    return refused('The current slides are missing a picture, so a slide cannot be removed. Re-render the carousel first.')
  }

  try {
    await claimRender(client, source.id, input.owner)
  } catch (claimError) {
    if (claimError instanceof CarouselSlideChangeRefusal) return refused(claimError.message)
    throw claimError
  }
  try {
    // Review — a change applied between the read above and the hold: nothing is removed from a stale deck.
    const [{ data: still }, fresh] = await Promise.all([
      client.from('content_render_variants').select('is_selected').eq('id', source.id).maybeSingle(),
      loadPiece(client, input),
    ])
    if ((still as { is_selected?: boolean } | null)?.is_selected !== true || carouselCopyFingerprint(fresh?.carousel_copy) !== carouselCopyFingerprint(copy)) {
      return refused('The post changed while the slide was being removed. Nothing was removed. Look at the slides again, then remove it.')
    }
    const keep = removalKeptFrom(total, positions)
    const nextCopy = copyWithoutSlides(copy, positions)
    if (nextCopy.render_metadata && typeof nextCopy.render_metadata === 'object') {
      nextCopy.render_metadata = renumberAfterRemoval(nextCopy.render_metadata, positions)
    }
    const sourceMetadata = asRecord(source.render_metadata)
    const { [CLAIM_KEY]: _claim, slide_fix_result: _result, repaint_of: _repaint, ...carried } = sourceMetadata
    const renderMetadata: Record<string, unknown> = {
      ...(renumberAfterRemoval({ ...carried, slides: undefined }, positions) as Record<string, unknown>),
      slides: withoutRemovedSlides(sourceMetadata.slides, positions, source.id),
      expected_count: keep.length,
      copy_fingerprint: carouselCopyFingerprint(nextCopy),
      slides_removed: { from_variant: source.id, positions, by: input.actorUserId, at: new Date().toISOString() },
    }
    const qa = asRecord(source.qa_snapshot)
    const qaSlides = renumberAfterRemoval(qa.slides, positions)
    const qaSnapshot = source.qa_snapshot && typeof source.qa_snapshot === 'object'
      ? {
          ...(renumberAfterRemoval({ ...qa, slides: undefined, safeSummary: undefined }, positions) as Record<string, unknown>),
          slides: qaSlides,
          // A summary that names slides by number would name the old ones.
          safeSummary: typeof qa.safeSummary === 'string' && !/\bslides? \d/i.test(qa.safeSummary) ? qa.safeSummary : `The carousel has ${keep.length} slides.`,
          expectedCount: keep.length,
          renderedCount: keep.length,
          ...(Array.isArray(qa.reasonCodes)
            ? { reasonCodes: deckCodesAfterRemoval((qa.reasonCodes as unknown[]).filter((code): code is string => typeof code === 'string'), slideCodes(qa.slides), slideCodes(qaSlides)) }
            : {}),
        }
      : source.qa_snapshot
    const created = await createCarouselRenderVariant({
      client,
      contentOutputId: input.contentOutputId,
      runId: source.run_id,
      clientWorkspaceId: input.workspaceId,
      method: source.method as StoredCarouselRenderMethod,
      ...(source.prompt_version ? { promptVersion: source.prompt_version } : {}),
    })
    let variant: Awaited<ReturnType<typeof completeCarouselRenderVariant>>
    try {
      variant = await completeCarouselRenderVariant({
        client,
        variantId: created.id,
        status: source.status as 'pass' | 'needs_review',
        imageUrls: keep.map((position) => imageUrls[position - 1] as string),
        qaSnapshot,
        renderMetadata,
        model: source.model,
      })
    } catch (writeError) {
      // Review — never a render left `rendering` for ever.
      await client.from('content_render_variants').update({ status: 'failed', updated_at: new Date().toISOString() }).eq('id', created.id)
      throw writeError
    }
    // The words first, then the selection (its count check reads them), as a slide change applies.
    const { error: copyError } = await writeCarouselCopy(client, { contentOutputId: input.contentOutputId, workspaceId: input.workspaceId, copy: nextCopy })
    if (copyError) {
      await retireUnapplied(client, variant, `The shorter carousel could not be saved (${copyError.message}).`)
      return refused('The slide could not be removed. Nothing was changed. Try again in a minute.')
    }
    const logBefore = await readPieceLogSnapshot(client, input.contentOutputId).catch(() => null)
    // rpc-trycatch-ok: the enclosing try only releases the hold (finally); the rpc's { error } is checked here.
    const { error: selectError } = await client.rpc('select_content_render_variant', { p_variant_id: variant.id })
    if (selectError) {
      const { error: restoreError } = await writeCarouselCopy(client, { contentOutputId: input.contentOutputId, workspaceId: input.workspaceId, copy })
      if (restoreError) console.error('[remove-carousel-slides] could not put the words back:', restoreError.message)
      await retireUnapplied(client, variant, `This render could not be selected (${selectError.message}).`)
      return refused('The slide could not be removed. Nothing was changed. Try again in a minute.')
    }
    try {
      await onContentEdited(client, input.contentOutputId, input.actorUserId)
    } catch (hookError) {
      console.warn('[remove-carousel-slides] compliance edit hook failed after the selection:', hookError instanceof Error ? hookError.message : hookError)
    }
    const maker = await resolveCreator(client, input.actorUserId).catch(() => ({ createdBy: 'The agent' as const, createdByKind: 'agent' as const }))
    await appendPieceVersion(client, logBefore, {
      createdBy: maker.createdBy,
      createdByKind: maker.createdByKind,
      changed: `Removed ${label(positions)}.`,
      key: `variant:${variant.id}`,
      previousVariantId: source.id,
    })
    if (input.refreshLessons !== false) {
      await refreshLessonCheckAfterRender(client, { contentOutputId: input.contentOutputId, workspaceId: input.workspaceId })
    }
    return { status: 'removed', variantId: variant.id, slideCount: keep.length }
  } finally {
    await releaseRender(client, source.id, input.owner).catch(() => undefined)
  }
}
