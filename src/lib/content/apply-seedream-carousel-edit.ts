import { createHash } from 'node:crypto'

import type { SupabaseClient } from '@supabase/supabase-js'

import {
  completeCarouselRenderVariant,
  createCarouselRenderVariant,
  mapCarouselRenderVariant,
  selectCarouselRenderVariant,
  updateCarouselRenderVariantMetadataIf,
  type CarouselRenderVariant,
} from './carousel-render-variants'
import { activeNoPhotoClaim } from './carousel-no-photo-slides'
import { EDIT_VISIBLE_CHANGE_KEY, editShowedNoChange, readSlideEditApply, SLIDE_EDIT_APPLY_KEY, type SlideEditApply, type SlideEditKeptReason } from './slide-edit-card'
import { withoutEditedSlideRecords } from './edited-slide-records'
import { deckCodesAfterEdit, EDIT_REASON_CODES_KEY, qaReasonCodes } from './edited-slide-people'
import { SLIDE_LAYER_EDITS_KEY, SLIDE_LAYERS_RENDERER, slideLayersQaSnapshot } from './slide-layer-edits'

/**
 * ENG-2010 — a finished single-slide picture edit is put in use, on top of whatever the piece shows now.
 *
 * Before, every edit became a separate version behind a "Use edited carousel" button, made from the
 * version showing when it was asked. Four edits on four slides were four copies with one fix each
 * (production, 10 Nov), and the Library card never changed. Andre (10 Nov): a finished edit replaces
 * the showing version, and edits stack.
 *
 * - The version showing is still the one the edit started from: the edited version is selected.
 * - Another version is showing (an earlier edit landed first), and THIS slide is the same picture the
 *   edit started from: a new version is made from the one showing with only this slide swapped in, and
 *   selected. So two edits on two slides end up in one carousel whatever order they finish in.
 * - This slide changed meanwhile, the piece is published, or another change to its slides is being
 *   painted: the edited version is kept aside, unselected, and the reason is recorded.
 *
 * The outcome is written on the edited version (`render_metadata.edit_apply`), where the Library card
 * and the editor read it. Runs once per edit: a replay returns the recorded outcome. Never throws.
 */

/** Shared with Fix slides / chat's change_carousel_slides: one change to a carousel's slides at a time. */
const CLAIM_KEY = 'slide_change_claim'
const CLAIM_SECONDS = 90
const DEFAULT_WAIT_MS = 20_000
const CLAIM_RETRY_MS = 2_000
/** Keys of the showing version that describe ITS making, never a version stacked on it. */
const NOT_INHERITED = [CLAIM_KEY, 'no_photo_claim', SLIDE_EDIT_APPLY_KEY, 'slide_fix_result', 'repaint_of', 'seedream_edit_id', 'stacked_from_variant_id', EDIT_VISIBLE_CHANGE_KEY, EDIT_REASON_CODES_KEY]

export interface ApplySeedreamCarouselEditInput {
  editId: string
  resultVariantId: string
  /** The person who asked for the edit: the version log names them. */
  actorUserId: string | null
  /** How long to wait for another change to this carousel to finish. */
  waitMs?: number
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

/** A replay of the same edit makes the same stacked version, never a second one. PURE. */
export function stackedVariantId(editId: string): string {
  const hex = createHash('sha256').update(`slide-edit-stack:${editId}`).digest('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16)}${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

function activeClaimOwner(renderMetadata: Record<string, unknown>, now: number): string | null {
  const claim = asRecord(renderMetadata[CLAIM_KEY])
  if (typeof claim.owner !== 'string' || typeof claim.expires_at !== 'string') return null
  return Date.parse(claim.expires_at) > now ? claim.owner : null
}

async function loadVariant(client: SupabaseClient, id: string): Promise<CarouselRenderVariant | null> {
  const { data, error } = await client.from('content_render_variants').select('*').eq('id', id).maybeSingle()
  if (error) throw new Error(`render variant load failed: ${error.message}`)
  return data ? mapCarouselRenderVariant(data as Record<string, unknown>) : null
}

async function loadSelected(client: SupabaseClient, contentOutputId: string): Promise<CarouselRenderVariant | null> {
  const { data, error } = await client.from('content_render_variants').select('*')
    .eq('content_output_id', contentOutputId).eq('is_selected', true).maybeSingle()
  if (error) throw new Error(`selected render load failed: ${error.message}`)
  return data ? mapCarouselRenderVariant(data as Record<string, unknown>) : null
}

async function record(client: SupabaseClient, resultVariantId: string, editId: string, outcome: SlideEditApply): Promise<SlideEditApply> {
  const tagged = { ...outcome, edit_id: editId }
  try {
    const written = await updateCarouselRenderVariantMetadataIf({
      client,
      variantId: resultVariantId,
      // A replay never overwrites this edit's first outcome.
      buildPatch: (current) => (readSlideEditApply(current.renderMetadata, editId) ? null : { [SLIDE_EDIT_APPLY_KEY]: tagged }),
    })
    return readSlideEditApply(written.variant.renderMetadata, editId) ?? tagged
  } catch (error) {
    console.error('[slide-edit-apply] could not record the outcome:', { resultVariantId, error: error instanceof Error ? error.message : error })
    return tagged
  }
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/**
 * Holds the showing version for this apply, waiting while another change holds it. Returns the
 * version held (re-read: an earlier holder may have switched in a new one), or null when it stays busy.
 */
async function holdShowing(
  client: SupabaseClient,
  contentOutputId: string,
  owner: string,
  deadline: number,
): Promise<CarouselRenderVariant | 'none' | null> {
  for (;;) {
    const showing = await loadSelected(client, contentOutputId)
    if (!showing) return 'none'
    const now = Date.now()
    const held = await updateCarouselRenderVariantMetadataIf({
      client,
      variantId: showing.id,
      buildPatch: (current) => {
        if (!current.isSelected) return null
        const holder = activeClaimOwner(current.renderMetadata, now)
        if (holder && holder !== owner) return null
        // Review r1 — an artwork repaint for a no-photo slide holds the version showing too, and
        // selects its own render when done: an edit switched in now would be painted over.
        if (activeNoPhotoClaim(current.renderMetadata, now)) return null
        return { [CLAIM_KEY]: { owner, expires_at: new Date(now + CLAIM_SECONDS * 1_000).toISOString() } }
      },
    })
    if (held.applied) return held.variant
    if (Date.now() + CLAIM_RETRY_MS > deadline) return null
    await sleep(CLAIM_RETRY_MS)
  }
}

async function release(client: SupabaseClient, variantId: string, owner: string): Promise<void> {
  await updateCarouselRenderVariantMetadataIf({
    client,
    variantId,
    buildPatch: (current) => (asRecord(current.renderMetadata[CLAIM_KEY]).owner === owner ? { [CLAIM_KEY]: null } : null),
  }).catch((error) => {
    // It lapses on its own after CLAIM_SECONDS.
    console.warn('[slide-edit-apply] could not release the hold:', { variantId, error: error instanceof Error ? error.message : error })
  })
}

/** The showing version with the edited slide swapped in: a new version, its parent the showing one. */
async function stackOnShowing(
  client: SupabaseClient,
  editId: string,
  showing: CarouselRenderVariant,
  edited: CarouselRenderVariant,
  slideIndex: number,
): Promise<CarouselRenderVariant> {
  const variant = await createCarouselRenderVariant({
    client,
    id: stackedVariantId(editId),
    contentOutputId: showing.contentOutputId,
    runId: showing.runId,
    clientWorkspaceId: showing.clientWorkspaceId,
    method: showing.method,
    promptVersion: edited.promptVersion ?? undefined,
  })
  if (variant.status === 'pass' || variant.status === 'needs_review') return variant
  const imageUrls = [...showing.imageUrls]
  imageUrls[slideIndex] = edited.imageUrls[slideIndex]
  const inherited = { ...showing.renderMetadata }
  for (const key of NOT_INHERITED) delete inherited[key]
  // ENG-2229 / ENG-2237 — the edited slide's saved layers and measurements no longer match its pixels: they go, the
  // other slides' stay.
  Object.assign(inherited, withoutEditedSlideRecords(inherited, slideIndex + 1))
  const editMetadata = edited.renderMetadata
  // ENG-2237 — an on-slide edit keeps the version showing's hold reasons, and its record of how the slide was edited
  // (so the slide reopens from the painted original).
  const onSlide = editMetadata.renderer === SLIDE_LAYERS_RENDERER
  const layerEdit = onSlide ? (editMetadata[SLIDE_LAYER_EDITS_KEY] as Record<string, unknown> | undefined)?.[String(slideIndex + 1)] : undefined
  if (layerEdit) {
    inherited[SLIDE_LAYER_EDITS_KEY] = { ...(inherited[SLIDE_LAYER_EDITS_KEY] as Record<string, unknown> | undefined), [String(slideIndex + 1)]: layerEdit }
  }
  const showingSlides = Array.isArray(inherited.slides) ? inherited.slides as unknown[] : []
  const editedSlides = Array.isArray(editMetadata.slides) ? editMetadata.slides as unknown[] : []
  const editedSlideRecord = onSlide ? undefined : editedSlides.find((slide) => Number((slide as { position?: unknown } | null)?.position) === slideIndex + 1)
  const slidesAfter = editedSlideRecord ? withSlideRecord(inherited.slides, slideIndex + 1, editedSlideRecord) : showingSlides
  return completeCarouselRenderVariant({
    client,
    variantId: variant.id,
    status: 'needs_review',
    imageUrls,
    model: edited.model,
    // ENG-2231 — a box edit keeps the version SHOWING's hold reasons (never the older source's it started from), with
    // the edit's own (a drawn person included); a people code the edit cleared on its slide goes.
    qaSnapshot: onSlide
      ? slideLayersQaSnapshot(showing.qaSnapshot, imageUrls, slideIndex)
      : {
          ...(edited.qaSnapshot ?? {}),
          reasonCodes: deckCodesAfterEdit({
            before: qaReasonCodes(showing.qaSnapshot),
            position: slideIndex + 1,
            slidesAfter,
            own: Array.isArray(editMetadata[EDIT_REASON_CODES_KEY])
              ? (editMetadata[EDIT_REASON_CODES_KEY] as unknown[]).filter((code): code is string => typeof code === 'string')
              : qaReasonCodes(edited.qaSnapshot),
          }),
          // ENG-2273 — the per-slide checks are the version SHOWING's, with the edited slide's swapped in (never the
          // older source's the edit carried).
          ...(slidesAfter.length > 0 ? { slides: slidesAfter } : {}),
        },
    renderMetadata: {
      ...inherited,
      // ENG-2231 — the edited slide's own record (its people check and hold codes) goes with its picture.
      ...(editedSlideRecord ? { slides: slidesAfter } : {}),
      renderer: editMetadata.renderer ?? 'seedream_targeted_edit',
      parent_variant_id: showing.id,
      stacked_from_variant_id: edited.id,
      edited_slide_index: slideIndex,
      selection: editMetadata.selection ?? null,
      protected_areas: editMetadata.protected_areas ?? [],
      instruction: editMetadata.instruction ?? null,
      model: editMetadata.model ?? edited.model,
      model_id: editMetadata.model_id ?? null,
      prompt_version: editMetadata.prompt_version ?? edited.promptVersion,
      flattened_output: true,
      [EDIT_VISIBLE_CHANGE_KEY]: editMetadata[EDIT_VISIBLE_CHANGE_KEY] ?? null,
    },
  })
}

/** `slides` with the record at `position` replaced by `record` (added when it has none). PURE. */
function withSlideRecord(slides: unknown, position: number, record: unknown): unknown[] {
  const list = Array.isArray(slides) ? [...slides] : []
  const index = list.findIndex((slide) => Number((slide as { position?: unknown } | null)?.position) === position)
  if (index >= 0) list[index] = record
  else list.push(record)
  return list
}

/** Selecting resets a piece to draft; a piece that was waiting on a reviewer goes back to waiting. */
export async function backToReview(client: SupabaseClient, contentOutputId: string, before: string | null): Promise<void> {
  if (!before || !['pending_review', 'approved', 'rejected'].includes(before)) return
  const { error } = await client.from('content_outputs')
    .update({ review_status: 'pending_review' })
    .eq('id', contentOutputId)
    .eq('review_status', 'draft')
  if (error) console.warn('[slide-edit-apply] could not put the piece back in review:', { contentOutputId, error: error.message })
}

async function readReviewStatus(client: SupabaseClient, contentOutputId: string): Promise<string | null | 'missing'> {
  const { data, error } = await client.from('content_outputs').select('review_status').eq('id', contentOutputId).maybeSingle()
  if (error || !data) return 'missing'
  return (data as { review_status?: string | null }).review_status ?? null
}

export async function applySeedreamCarouselEdit(
  client: SupabaseClient,
  input: ApplySeedreamCarouselEditInput,
): Promise<SlideEditApply> {
  const at = () => new Date().toISOString()
  const record_ = (outcome: SlideEditApply) => record(client, input.resultVariantId, input.editId, outcome)
  const kept = (reason: SlideEditKeptReason) => record_({ status: 'kept', reason, at: at() })
  const owner = `slide-edit-apply:${input.editId}`
  let heldId: string | null = null
  try {
    const edited = await loadVariant(client, input.resultVariantId)
    if (!edited) return { status: 'kept', reason: 'error', at: at(), edit_id: input.editId }
    // Only THIS edit's outcome: a version copied from an applied one carries that one's (review r1).
    const already = readSlideEditApply(edited.renderMetadata, input.editId)
    if (already) return already
    // ENG-2133 — switched in all the same (the new version stays selectable), but the card says so.
    const applied = (variantId: string) => record_({
      status: 'applied', variant_id: variantId, at: at(),
      ...(editShowedNoChange(edited.renderMetadata) ? { no_visible_change: true as const } : {}),
    })
    const slideIndex = edited.renderMetadata.edited_slide_index
    const parentId = edited.renderMetadata.parent_variant_id
    if (typeof slideIndex !== 'number' || typeof parentId !== 'string' || !edited.imageUrls[slideIndex]) return kept('error')

    const early = await readReviewStatus(client, edited.contentOutputId)
    if (early === 'missing') return kept('error')
    if (early === 'published') return kept('published')

    const showing = await holdShowing(client, edited.contentOutputId, owner, Date.now() + (input.waitMs ?? DEFAULT_WAIT_MS))
    if (showing === null) return kept('busy')
    if (showing !== 'none') heldId = showing.id

    // Review r1 — read again once held: the wait can be 20 s, and the selection below resets the piece
    // to draft, so a publish or an approval made meanwhile must be seen, not overwritten.
    const reviewBefore = await readReviewStatus(client, edited.contentOutputId)
    if (reviewBefore === 'missing') return kept('error')
    if (reviewBefore === 'published') return kept('published')

    // Review r1 — a replay after the selection but before the outcome was written: this edit is the
    // version showing already. Selecting reset the piece to draft; it was in review then.
    const stackedId = stackedVariantId(input.editId)
    if (showing !== 'none' && (showing.id === edited.id || showing.id === stackedId)) {
      await backToReview(client, edited.contentOutputId, reviewBefore === 'draft' ? 'pending_review' : reviewBefore)
      return await applied(showing.id)
    }

    let target: CarouselRenderVariant
    if (showing === 'none' || showing.id === parentId) {
      target = edited
    } else {
      const parent = await loadVariant(client, parentId)
      const sameSlide = parent
        && parent.imageUrls.length === showing.imageUrls.length
        && parent.imageUrls[slideIndex] === showing.imageUrls[slideIndex]
      if (!sameSlide) return kept('slide_changed')
      target = await stackOnShowing(client, input.editId, showing, edited, slideIndex)
    }

    await selectCarouselRenderVariant({
      client,
      variantId: target.id,
      contentOutputId: edited.contentOutputId,
      actorUserId: input.actorUserId,
    })
    await backToReview(client, edited.contentOutputId, reviewBefore)
    return await applied(target.id)
  } catch (error) {
    console.error('[slide-edit-apply] the edit was saved but not put in use:', {
      editId: input.editId,
      error: error instanceof Error ? error.message : error,
    })
    return kept('error')
  } finally {
    if (heldId) await release(client, heldId, owner)
  }
}
