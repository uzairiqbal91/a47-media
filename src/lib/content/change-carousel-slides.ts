import type { SupabaseClient } from '@supabase/supabase-js'

import { PreconditionRefusal } from '@/lib/agent/effects/precondition-refusal'
import { onContentEdited } from '@/lib/compliance/gate'
import { activeNoPhotoClaim, carouselCopyFingerprint, NO_PHOTO_CLAIM_EXPIRY_SECONDS } from '@/lib/content/carousel-no-photo-slides'
import { updateCarouselRenderVariantMetadataIf } from '@/lib/content/carousel-render-variants'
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
  defaultInsertAfter,
  insertionKeptFrom,
  MAX_CHANGED_SLIDES,
  operatorNamedPlace,
  MAX_DECK_SLIDES,
  type AddedSlideCopy,
  type CarouselSlideChangeAction,
} from '@/lib/content/carousel-slide-change'
import { renderAiReferenceCarouselForRun } from '@/lib/content/render-ai-reference-carousel'
import { numberCheckWithOperatorWords } from '@/lib/content/source-numbers'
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
  /** Redo: the photo the slide showed is not placed again. Default true. */
  differentPicture?: boolean
  deadlineAt?: number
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
  added?: {
    insertAfter: number
    carouselCopy: Copy
    keptFrom: Array<number | null>
    lessonCheck: LessonCheckRecord | null
  }
}

export type CarouselSlideChangeOutcome =
  | { status: 'rendered'; variantId: string; renderedCount: number; expectedCount: number; slideCount: number; note: string }
  | { status: 'failed'; variantId?: string; renderedCount: number; expectedCount: number; slideCount: number; note: string }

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
  if (error) throw new Error(`Could not read the piece: ${error.message}`)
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

async function releaseRender(client: SupabaseClient, variantId: string, owner: string): Promise<void> {
  try {
    await updateCarouselRenderVariantMetadataIf({
      client,
      variantId,
      buildPatch: (current) => {
        const claim = (current.renderMetadata as Record<string, unknown>)[CLAIM_KEY] as Partial<SlideChangeClaim> | null | undefined
        return claim?.owner === owner ? { [CLAIM_KEY]: null } : null
      },
    })
  } catch (error) {
    // It lapses on its own; a failed release only delays the next change.
    console.warn('[change-carousel-slides] could not release the render:', error instanceof Error ? error.message : error)
  }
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
  if (error) throw new Error(`Could not read the carousel render: ${error.message}`)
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
    const slides = Array.from(new Set(request.slides ?? [])).sort((a, b) => a - b)
    if (slides.length === 0) throw new CarouselSlideChangeRefusal('Name the slide to redo (slides).')
    if (slides.length > MAX_CHANGED_SLIDES) throw new CarouselSlideChangeRefusal(`At most ${MAX_CHANGED_SLIDES} slides can be redone at once. Redo the first ${MAX_CHANGED_SLIDES}, then the rest.`)
    const outside = slides.filter((slide) => !Number.isInteger(slide) || slide < 1 || slide > total)
    if (outside.length > 0) throw new CarouselSlideChangeRefusal(`This carousel has ${total} slides, so ${label(outside)} cannot be redone.`)
    // Review round 1 — a slide painted as artwork on a "no illustrations" deck stays artwork when redone.
    const artwork = slidesCarrying(variant.render_metadata, [NO_REAL_PHOTO_ARTWORK_CHOSEN_CODE, NO_REAL_PHOTO_ARTWORK_UNATTENDED_CODE])
      .filter((position) => slides.includes(position))
    await claimRender(client, variant.id, request.owner)
    return { ...base, action: 'redo', positions: slides, differentPicture: request.differentPicture !== false, ...(artwork.length > 0 ? { artworkPositions: artwork } : {}) }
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
    await releaseRender(client, variant.id, request.owner)
    throw error
  }
}

/** A render that was painted but cannot be applied: never selectable as this piece's version. */
async function retireUnapplied(client: SupabaseClient, variant: { id: string; qaSnapshot: Record<string, unknown> | null }, why: string): Promise<void> {
  const qa = variant.qaSnapshot ?? {}
  const codes = Array.isArray(qa.reasonCodes) ? (qa.reasonCodes as unknown[]).filter((code): code is string => typeof code === 'string') : []
  const { error } = await client.from('content_render_variants')
    .update({
      status: 'failed',
      qa_snapshot: { ...qa, status: 'failed', reasonCodes: Array.from(new Set([...codes, 'slide_change_not_applied'])), safeSummary: why.slice(0, 1_000) },
      updated_at: new Date().toISOString(),
    })
    .eq('id', variant.id)
    .eq('is_selected', false)
  if (error) console.warn('[change-carousel-slides] could not retire an unapplied render:', error.message)
}

/**
 * The operation's clock: the render is given all but RENDER_RESERVE_MS (its own finishing — uploads,
 * the variant row — runs past its deadline), and the two writes that apply the change never START with
 * less than APPLY_RESERVE_MS left.
 */
const RENDER_RESERVE_MS = 35_000
const APPLY_RESERVE_MS = 10_000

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
    await releaseRender(client, target.sourceVariantId, target.owner)
  }
}

async function paintAndApply(
  client: SupabaseClient,
  target: CarouselSlideChangeTarget,
  input: { actorUserId: string; deadlineAt?: number },
): Promise<CarouselSlideChangeOutcome> {
  const slideCount = target.added?.keptFrom.length ?? null
  const named = label(target.positions)
  const render = await renderAiReferenceCarouselForRun({
    runId: target.runId,
    serviceClient: client,
    expectedWorkspaceId: target.workspaceId,
    ...(input.deadlineAt === undefined ? {} : { deadlineAt: input.deadlineAt - RENDER_RESERVE_MS }),
    repaint: {
      sourceVariantId: target.sourceVariantId,
      positions: target.positions,
      artwork: false,
      ...(target.added ? { added: { carouselCopy: target.added.carouselCopy, keptFrom: target.added.keptFrom } } : {}),
      ...(target.action === 'redo' && target.differentPicture ? { avoidRedonePhotos: true } : {}),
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

  // Review round 1 — the copy and the selection are two writes: never start them with the clock nearly
  // out, or a process stopped between them leaves words and pictures of different lengths.
  if (input.deadlineAt !== undefined && Date.now() > input.deadlineAt - APPLY_RESERVE_MS) {
    const why = 'The change was painted too close to its time limit to be applied safely, so this render was not applied.'
    await retireUnapplied(client, variant, why)
    return failed(`${why} Nothing was changed; ask again to try once more.`)
  }
  // Only now is anything applied — and only if nothing changed while it was painted.
  const piece = await loadPiece(client, target)
  const current = (piece?.carousel_copy && typeof piece.carousel_copy === 'object' ? piece.carousel_copy : null) as Copy | null
  const { data: source } = await client.from('content_render_variants')
    .select('is_selected')
    .eq('id', target.sourceVariantId)
    .maybeSingle()
  if (!current || carouselCopyFingerprint(current) !== target.copyFingerprint || (source as { is_selected?: boolean } | null)?.is_selected !== true) {
    const why = 'The carousel was changed while this was being painted (its words were edited, or another render was selected), so this render was not applied.'
    await retireUnapplied(client, variant, why)
    return failed(`${why} Nothing else was changed; ask again if the change is still wanted.`)
  }
  let saved: Copy | null = null
  if (target.added) {
    const next = {
      ...current,
      slides: target.added.carouselCopy.slides,
      ...(target.added.carouselCopy.copy_meaning ? { copy_meaning: target.added.carouselCopy.copy_meaning } : {}),
      ...(target.added.carouselCopy.number_check ? { number_check: target.added.carouselCopy.number_check } : {}),
    }
    const { error } = await client.from('content_outputs')
      .update({ carousel_copy: next })
      .eq('id', target.contentOutputId)
      .eq('client_workspace_id', target.workspaceId)
    if (error) {
      await retireUnapplied(client, variant, `The new slides could not be saved (${error.message}), so this render was not applied.`)
      return failed(`The new slides were painted but could not be saved (${error.message.slice(0, 200)}). Nothing was changed: the carousel the operator had is still selected.`)
    }
    saved = next
  }
  // The selection itself; the compliance bookkeeping after it is its own step (review round 1): a
  // failure there must never undo a selection that happened.
  const { error: selectError } = await client.rpc('select_content_render_variant', { p_variant_id: variant.id })
  if (selectError) {
    // Put the words back as they were, so the render still selected matches them.
    if (saved) {
      const { error: restoreError } = await client.from('content_outputs')
        .update({ carousel_copy: current })
        .eq('id', target.contentOutputId)
        .eq('client_workspace_id', target.workspaceId)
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
  const note = target.action === 'add'
    ? `Added ${named} to the carousel, which now has ${total} slides. Only the new ${one ? 'slide was' : 'slides were'} painted, in the deck's own style; every other slide is exactly as it was. This is a new version of the same piece (variant ${variant.id}), selected and waiting for review; the earlier version is kept.${textOnlyNote}`
    : `Redid ${named}: only ${one ? 'that slide was' : 'those slides were'} repainted${target.differentPicture ? ' (the photo it showed is not reused)' : ''}; every other slide is exactly as it was. This is a new version of the same piece (variant ${variant.id}), selected and waiting for review; the earlier version is kept.${textOnlyNote}`
  return { status: 'rendered', variantId: variant.id, renderedCount: render.rendered, expectedCount: render.total, slideCount: total, note }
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
    note: outcome.note,
  }
}
