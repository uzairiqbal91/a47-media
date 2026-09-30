import type { SupabaseClient } from '@supabase/supabase-js'

import {
  activeNoPhotoClaim,
  carouselCopyFingerprint,
  decidedNoPhotoSlides,
  NO_PHOTO_CLAIM_EXPIRY_SECONDS,
  NO_PHOTO_STUCK_WAY_OUT,
  noPhotoClaimIsStuck,
  noPhotoTextOnlyPositions,
  readNoPhotoClaim,
  recordedNoPhotoChoices,
  type NoPhotoClaim,
  type NoPhotoSlideChoice,
  type NoPhotoSlideChoiceRecord,
} from '@/lib/content/carousel-no-photo-slides'
import {
  patchCarouselRenderVariantMetadata,
  selectCarouselRenderVariant,
  updateCarouselRenderVariantMetadataIf,
  type CarouselRenderVariant,
} from '@/lib/content/carousel-render-variants'
import { slideListLabel } from '@/lib/content/carousel-qa-snapshot'
import { renderAiReferenceCarouselForRun } from '@/lib/content/render-ai-reference-carousel'
import { PreconditionRefusal } from '@/lib/agent/effects/precondition-refusal'

/**
 * ENG-917 — the operator's answer about a "no illustrations" carousel's text-only slides, acted on
 * for THOSE slides only:
 *  1. `checkNoPhotoSlidesChoice` — read-only, before anything is spent: the render is this piece's
 *     SELECTED AI render in this workspace, its copy is unchanged since it was painted, the slides are
 *     its text-only ones, none is already chosen for, and no other answer is in flight on it;
 *  2. `claimNoPhotoSlidesChoice` — still before anything is spent, in one compare-and-set write on the
 *     render (which re-checks all of the above that lives on that row): a text-only answer is recorded
 *     `done` there and then (nothing to carry out); an artwork answer becomes the render's ONE in-flight
 *     claim, owned by its effect so a replay of the same effect takes it again. The copy is re-read
 *     after the claim and the claim released if it changed;
 *  3. `markNoPhotoClaimSubmitted` once the effect's submission began (the claim then never expires);
 *     `applyNoPhotoSlidesChoice` repaints and settles; `markNoPhotoClaimUnresolved` when the repaint's
 *     outcome is unknown (the slides stay locked, and the render's review note says why).
 * Every refusal says why, in words the assistant can pass to the operator.
 */
export interface NoPhotoSlidesTarget {
  runId: string
  contentOutputId: string
  variantId: string
  slides: number[]
  choice: NoPhotoSlideChoice
}

/**
 * A refusal the operator can be told as it is (never an unknown effect: nothing was spent). Every one
 * is raised before any provider is touched, so it is a `PreconditionRefusal` the executor may settle.
 */
export class NoPhotoSlidesRefusal extends PreconditionRefusal {
  constructor(message: string) {
    super(message)
    this.name = 'NoPhotoSlidesRefusal'
  }
}

const label = (slides: readonly number[]) => slideListLabel(slides)?.label ?? 'those slides'
const capitalised = (text: string) => `${text[0].toUpperCase()}${text.slice(1)}`

/** The refusal for an answer while another is in flight on the render. */
function inFlightRefusal(claim: NoPhotoClaim, now: number): NoPhotoSlidesRefusal {
  return new NoPhotoSlidesRefusal(noPhotoClaimIsStuck(claim, now)
    ? `An earlier artwork change for ${label(claim.slides)} is still being checked (its outcome is not known yet), so no new answer for this carousel was taken. Tell the operator that change is still being checked by the team; nothing was spent. ${NO_PHOTO_STUCK_WAY_OUT}`
    : `An earlier artwork change for ${label(claim.slides)} is still being carried out, so this answer was not taken. Wait for it to finish, then try again; nothing was spent.`)
}

/** Refusals that read only the render row: shared by the check and the claim's conditional write. */
function refusalOnRender(
  current: { isSelected: boolean; renderMetadata: unknown },
  slides: readonly number[],
  choice: NoPhotoSlideChoice,
  owner: string,
  now: number,
): NoPhotoSlidesRefusal | null {
  if (!current.isSelected) {
    return new NoPhotoSlidesRefusal('That render is no longer the one selected for this piece (it was re-rendered or another was picked), so its slides were not touched.')
  }
  const claim = activeNoPhotoClaim(current.renderMetadata, now)
  // Its own claim (a replay of the same effect) never refuses it.
  if (claim && claim.owner !== owner) return inFlightRefusal(claim, now)
  const textOnly = noPhotoTextOnlyPositions(current.renderMetadata)
  if (textOnly.length === 0) return new NoPhotoSlidesRefusal('That render has no text-only slides left for want of a real photo, so there is nothing to choose.')
  const outside = slides.filter((slide) => !textOnly.includes(slide))
  if (outside.length > 0) {
    return new NoPhotoSlidesRefusal(`${capitalised(label(outside))} ${outside.length === 1 ? 'is' : 'are'} not text-only for want of a real photo on that render; only ${label(textOnly)} can be chosen for.`)
  }
  const decided = decidedNoPhotoSlides(current.renderMetadata)
  const choices = recordedNoPhotoChoices(current.renderMetadata)
  // Review round 3 — the same effect's same answer, replayed, is that answer again: not a clash.
  const overlap = slides.filter((slide) => decided.includes(slide)
    && !(choices[String(slide)]?.owner === owner && choices[String(slide)]?.choice === choice))
  if (overlap.length > 0) {
    const said = overlap.map((slide) => `slide ${slide}: ${choices[String(slide)]?.choice === 'artwork' ? 'artwork' : 'text-only'}`).join('; ')
    return new NoPhotoSlidesRefusal(`The operator already chose for ${label(overlap)} (${said}). Only slides with no choice yet can be chosen for.`)
  }
  return null
}

/**
 * The copy check: a render painted before `copy_fingerprint` existed (ENG-917 review round 1) carries
 * none, and is let through — its kept slides cannot be proven stale, and refusing every older deck
 * would leave the operator's choice unusable on all of them. Every render since writes one.
 */
async function copyChangedSinceRender(client: SupabaseClient, input: { workspaceId: string; contentOutputId: string }, renderMetadata: unknown): Promise<boolean> {
  const painted = (renderMetadata as { copy_fingerprint?: unknown } | null)?.copy_fingerprint
  if (typeof painted !== 'string') return false
  const { data, error } = await client.from('content_outputs')
    .select('carousel_copy')
    .eq('id', input.contentOutputId)
    .eq('client_workspace_id', input.workspaceId)
    .maybeSingle()
  if (error) throw new Error(`Could not read the piece: ${error.message}`)
  return painted !== carouselCopyFingerprint((data as { carousel_copy?: unknown } | null)?.carousel_copy)
}

const COPY_CHANGED = 'The carousel\'s words were edited after this render was painted, so repainting some of its slides would leave the others showing the old words. Re-render the carousel first; its text-only slides can then be chosen for again.'

/** The nil UUID a model writes when it has no id to give: the same as giving none. */
const NIL_UUID = '00000000-0000-0000-0000-000000000000'

/**
 * ENG-917 (staging, 30 Sep) — the render an answer is for. The model lost the earlier turn's variant
 * id and sent the nil UUID; the id is optional now, and without one (or with the nil UUID) the piece's
 * SELECTED completed AI render is used, read here from the piece in this workspace. Every check after
 * this (selected, copy unchanged, its text-only slides, nothing in flight) is the same either way.
 */
export function givenVariantId(value: unknown): string | undefined {
  const id = typeof value === 'string' ? value.trim() : ''
  return id && id !== NIL_UUID ? id : undefined
}

export async function checkNoPhotoSlidesChoice(
  client: SupabaseClient,
  input: { workspaceId: string; contentOutputId: string; variantId?: string; slides: readonly number[]; choice: NoPhotoSlideChoice; owner: string; now?: number },
): Promise<NoPhotoSlidesTarget> {
  const variantId = givenVariantId(input.variantId)
  let query = client.from('content_render_variants')
    .select('id,run_id,is_selected,render_metadata')
    .eq('content_output_id', input.contentOutputId)
    .eq('client_workspace_id', input.workspaceId)
    .eq('method', 'ai_reference')
    .in('status', ['pass', 'needs_review'])
  query = variantId ? query.eq('id', variantId) : query.eq('is_selected', true)
  const { data, error } = await query.maybeSingle()
  if (error) throw new Error(`Could not read the carousel render: ${error.message}`)
  const row = data as { id: string; run_id: string; is_selected?: boolean; render_metadata: unknown } | null
  if (!row) {
    throw new NoPhotoSlidesRefusal(variantId
      ? `Variant ${variantId} is not a completed AI render of piece ${input.contentOutputId} in this workspace. Call again without variant_id to use the piece's selected render.`
      : `Piece ${input.contentOutputId} has no selected, completed AI render in this workspace, so there are no text-only slides to choose for.`)
  }
  if (row.is_selected !== true) {
    const { data: selected } = await client.from('content_render_variants')
      .select('id')
      .eq('content_output_id', input.contentOutputId)
      .eq('client_workspace_id', input.workspaceId)
      .eq('is_selected', true)
      .maybeSingle()
    const current = (selected as { id?: string } | null)?.id
    throw new NoPhotoSlidesRefusal(current
      ? `That render is no longer the one selected for this piece (it was re-rendered or another was picked), so its slides were not touched. The selected render is variant ${current}: use its slide numbers.`
      : 'That render is no longer the one selected for this piece, so its slides were not touched.')
  }
  if (await copyChangedSinceRender(client, input, row.render_metadata)) throw new NoPhotoSlidesRefusal(COPY_CHANGED)
  const slides = Array.from(new Set(input.slides)).sort((a, b) => a - b)
  const refusal = refusalOnRender({ isSelected: true, renderMetadata: row.render_metadata }, slides, input.choice, input.owner, input.now ?? Date.now())
  if (refusal) throw refusal
  return { runId: row.run_id, contentOutputId: input.contentOutputId, variantId: row.id, slides, choice: input.choice }
}

/**
 * Step 2 — before anything is spent, one conditional write on the render. Returns what the write did:
 * `recorded` (text-only, settled at once) or `claimed` (artwork, the render's in-flight claim).
 */
export async function claimNoPhotoSlidesChoice(
  client: SupabaseClient,
  target: NoPhotoSlidesTarget,
  input: { workspaceId: string; actorUserId: string; owner: string; now?: number },
): Promise<'recorded' | 'claimed'> {
  const now = input.now ?? Date.now()
  const outcome: { refusal: NoPhotoSlidesRefusal | null } = { refusal: null }
  const written = await updateCarouselRenderVariantMetadataIf({
    client,
    variantId: target.variantId,
    buildPatch: (current) => {
      // The same checks, on the row this write is conditional on (review round 2, item 4).
      outcome.refusal = refusalOnRender(current, target.slides, target.choice, input.owner, now)
      if (outcome.refusal) return null
      if (target.choice === 'text_only') {
        const choices = recordedNoPhotoChoices(current.renderMetadata)
        for (const slide of target.slides) {
          choices[String(slide)] = { choice: 'text_only', state: 'done', decided_by: input.actorUserId, decided_at: new Date(now).toISOString(), owner: input.owner }
        }
        return { no_photo_choices: choices }
      }
      const own = readNoPhotoClaim(current.renderMetadata)
      // A replay of the same effect takes its own claim again, as it was.
      if (own?.owner === input.owner) return { no_photo_claim: own }
      const claim: NoPhotoClaim = {
        owner: input.owner,
        slides: target.slides,
        state: 'claimed',
        claimed_by: input.actorUserId,
        claimed_at: new Date(now).toISOString(),
        expires_at: new Date(now + NO_PHOTO_CLAIM_EXPIRY_SECONDS * 1_000).toISOString(),
      }
      return { no_photo_claim: claim }
    },
  })
  if (!written.applied) throw outcome.refusal ?? new NoPhotoSlidesRefusal('That answer could not be recorded; nothing was spent. Try again.')
  if (target.choice === 'text_only') return 'recorded'
  // The copy lives on another row: re-read it now the claim is written, and let go if it changed.
  if (await copyChangedSinceRender(client, { workspaceId: input.workspaceId, contentOutputId: target.contentOutputId }, written.variant.renderMetadata)) {
    await releaseNoPhotoClaim(client, target.variantId, input.owner)
    throw new NoPhotoSlidesRefusal(COPY_CHANGED)
  }
  return 'claimed'
}

/** Clear the render's claim, only when it is still this owner's. */
async function releaseNoPhotoClaim(client: SupabaseClient, variantId: string, owner: string): Promise<void> {
  await updateCarouselRenderVariantMetadataIf({
    client,
    variantId,
    buildPatch: (current) => (readNoPhotoClaim(current.renderMetadata)?.owner === owner ? { no_photo_claim: null } : null),
  })
}

/** Move this owner's claim on: `submitting`, `submitted` (the repaint began) or `indeterminate` (its outcome is unknown). */
async function moveNoPhotoClaim(client: SupabaseClient, variantId: string, owner: string, state: 'submitting' | 'submitted' | 'indeterminate'): Promise<CarouselRenderVariant | null> {
  const moved = await updateCarouselRenderVariantMetadataIf({
    client,
    variantId,
    buildPatch: (current) => {
      const claim = readNoPhotoClaim(current.renderMetadata)
      return claim?.owner === owner ? { no_photo_claim: { ...claim, state } } : null
    },
  })
  return moved.applied ? moved.variant : null
}

/**
 * Review round 3 — BEFORE the submission: this owner's claim moves to `submitting` (it then never
 * expires), or the answer is refused. An owner whose expired claim another answer took over is
 * refused here, before it can pay for a second repaint: a definite refusal, nothing spent.
 */
export async function markNoPhotoClaimSubmitting(client: SupabaseClient, target: NoPhotoSlidesTarget, owner: string): Promise<void> {
  const moved = await moveNoPhotoClaim(client, target.variantId, owner, 'submitting')
  if (!moved) {
    throw new NoPhotoSlidesRefusal(`This answer's hold on ${label(target.slides)} lapsed and another answer took it over, so it was not carried out; nothing was spent.`)
  }
}

export async function markNoPhotoClaimSubmitted(client: SupabaseClient, target: NoPhotoSlidesTarget, owner: string): Promise<void> {
  await moveNoPhotoClaim(client, target.variantId, owner, 'submitted')
}

/** The render's review note when an artwork change's outcome is unknown: staff see it on the render. */
export const NO_PHOTO_CHOICE_UNRESOLVED_CODE = 'no_photo_choice_unresolved'

/**
 * The repaint's outcome is unknown: the claim stays, as `indeterminate` (never re-paid blindly), and
 * the render's QA note names the slides for staff. Best effort on the note; the claim is the lock.
 */
export async function markNoPhotoClaimUnresolved(client: SupabaseClient, target: NoPhotoSlidesTarget, owner: string): Promise<void> {
  const variant = await moveNoPhotoClaim(client, target.variantId, owner, 'indeterminate')
  if (!variant) return
  const qa = variant.qaSnapshot ?? {}
  const note = `The operator's artwork change for ${label(target.slides)} did not finish cleanly and its outcome is unknown: check whether a repaint was made before re-rendering ${target.slides.length === 1 ? 'that slide' : 'those slides'}.`
  const reasonCodes = Array.isArray(qa.reasonCodes) ? (qa.reasonCodes as unknown[]).filter((code): code is string => typeof code === 'string') : []
  await client.from('content_render_variants')
    .update({
      qa_snapshot: {
        ...qa,
        reasonCodes: Array.from(new Set([...reasonCodes, NO_PHOTO_CHOICE_UNRESOLVED_CODE])),
        safeSummary: `${note} ${typeof qa.safeSummary === 'string' ? qa.safeSummary : ''}`.trim().slice(0, 1_000),
      },
    })
    .eq('id', target.variantId)
}

export type NoPhotoSlidesOutcome =
  | { status: 'recorded'; note: string }
  | { status: 'rendered'; variantId: string; renderedCount: number; expectedCount: number; note: string }
  | { status: 'failed'; variantId?: string; renderedCount: number; expectedCount: number; note: string }

/** Settle this owner's claim: its slides `done` (with the render that did it) or `failed`, the claim cleared. */
async function settleNoPhotoClaim(
  client: SupabaseClient,
  target: NoPhotoSlidesTarget,
  owner: string,
  settled: Omit<NoPhotoSlideChoiceRecord, 'decided_at' | 'decided_by'>,
): Promise<Record<string, NoPhotoSlideChoiceRecord>> {
  const result = await updateCarouselRenderVariantMetadataIf({
    client,
    variantId: target.variantId,
    buildPatch: (current) => {
      const claim = readNoPhotoClaim(current.renderMetadata)
      const choices = recordedNoPhotoChoices(current.renderMetadata)
      for (const slide of target.slides) {
        choices[String(slide)] = { ...settled, decided_by: claim?.claimed_by ?? '', decided_at: claim?.claimed_at ?? new Date().toISOString() }
      }
      return { no_photo_choices: choices, ...(claim?.owner === owner ? { no_photo_claim: null } : {}) }
    },
  })
  return recordedNoPhotoChoices(result.variant.renderMetadata)
}

export async function applyNoPhotoSlidesChoice(
  client: SupabaseClient,
  target: NoPhotoSlidesTarget,
  input: { workspaceId: string; actorUserId: string; owner: string; deadlineAt?: number },
): Promise<NoPhotoSlidesOutcome> {
  const named = label(target.slides)
  // Recorded, settled, by the claim itself: nothing to carry out.
  if (target.choice === 'text_only') {
    return { status: 'recorded', note: `Recorded: ${named} stay${target.slides.length === 1 ? 's' : ''} text-only, as the operator chose. Nothing was re-rendered.` }
  }
  const render = await renderAiReferenceCarouselForRun({
    runId: target.runId,
    serviceClient: client,
    expectedWorkspaceId: input.workspaceId,
    ...(input.deadlineAt === undefined ? {} : { deadlineAt: input.deadlineAt }),
    repaint: { sourceVariantId: target.variantId, positions: target.slides, artwork: true },
  })
  if (!render.ok || !render.variant) {
    // A definite failure: nothing replaced the deck the operator had, and those slides may be chosen for again.
    await settleNoPhotoClaim(client, target, input.owner, { choice: 'artwork', state: 'failed' })
    return {
      status: 'failed',
      ...(render.variant ? { variantId: render.variant.id } : {}),
      renderedCount: render.rendered,
      expectedCount: render.total,
      note: `The artwork for ${named} could not be painted (${(render.error ?? 'render failed').slice(0, 300)}). The deck the operator had is unchanged and still selected; ${named} can be chosen for again.`,
    }
  }
  const resultVariantId = render.variant.id
  const choices = await settleNoPhotoClaim(client, target, input.owner, { choice: 'artwork', state: 'done', result_variant_id: resultVariantId })
  // The new render carries every SETTLED choice (there is no other in flight: one claim per render).
  await patchCarouselRenderVariantMetadata({ client, variantId: resultVariantId, patch: { no_photo_choices: choices } })
  // The operator chose this: the new render replaces the one they were shown.
  await selectCarouselRenderVariant({ client, variantId: resultVariantId, contentOutputId: target.contentOutputId, actorUserId: input.actorUserId })
  return {
    status: 'rendered',
    variantId: resultVariantId,
    renderedCount: render.rendered,
    expectedCount: render.total,
    note: `${capitalised(named)} ${target.slides.length === 1 ? 'was' : 'were'} painted as artwork in the style set's look, as the operator chose; every other slide is unchanged. The new render (variant ${resultVariantId}) is selected and waiting for review; any later choice for its other text-only slides uses that variant.`,
  }
}
