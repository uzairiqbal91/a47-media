/**
 * ENG-917 (Andre, 30 Sep, Option D) — on a "no illustrations" carousel made in chat, the slides no
 * real photo passed for come out text-only, and the assistant asks the operator what to do with THOSE
 * slides. This module is the pure half: which slides they are, and what the chat is told about them.
 * No renderer or Node-only import — the tool registry may read `NO_PHOTO_SLIDE_CHOICES`.
 *
 * Four choices are offered: paint artwork or keep text-only (`resolve_no_photo_slides`), and — ENG-921 —
 * the operator's own photo for a slide or a search again for real photos (`change_carousel_slides`
 * redo, with `photo` or `search_again`).
 */
import { RENDER_CAROUSEL_LEASE_SECONDS } from '@/lib/agent/effects/render-carousel-lease'
import { NO_REAL_PHOTO_TEXT_ONLY_CODE, noIllustrationsFromLessons, slideListLabel } from '@/lib/content/carousel-qa-snapshot'

export const NO_PHOTO_SLIDE_CHOICES = ['artwork', 'text_only'] as const
export type NoPhotoSlideChoice = (typeof NO_PHOTO_SLIDE_CHOICES)[number]

/** The text-only-by-request slides of a render, read off its per-slide record. */
export function noPhotoTextOnlyPositions(renderMetadata: unknown): number[] {
  const slides = renderMetadata && typeof renderMetadata === 'object'
    ? (renderMetadata as { slides?: unknown }).slides
    : undefined
  if (!Array.isArray(slides)) return []
  return slides
    .filter((slide): slide is { position: number; reason_codes: string[] } => Boolean(slide)
      && typeof (slide as { position?: unknown }).position === 'number'
      && Array.isArray((slide as { reason_codes?: unknown }).reason_codes)
      && ((slide as { reason_codes: unknown[] }).reason_codes).includes(NO_REAL_PHOTO_TEXT_ONLY_CODE))
    .map((slide) => slide.position)
    .sort((a, b) => a - b)
}

/**
 * ENG-917 — the operator's SETTLED choices, per slide, on the render they were made for
 * (`render_metadata.no_photo_choices`): `done`, or `failed` (a repaint that definitely failed; that
 * slide may be chosen for again). Answers may come split, in any order. A choice that is still being
 * carried out is not here: it is the render's one in-flight claim ({@link NoPhotoClaim}).
 */
export type NoPhotoChoiceState = 'done' | 'failed'
export interface NoPhotoSlideChoiceRecord {
  choice: NoPhotoSlideChoice
  state: NoPhotoChoiceState
  decided_by: string
  decided_at: string
  result_variant_id?: string
  /** Review round 3 — the effect that recorded it: its own replay is the same answer, not a clash. */
  owner?: string
}

export function recordedNoPhotoChoices(renderMetadata: unknown): Record<string, NoPhotoSlideChoiceRecord> {
  const recorded = renderMetadata && typeof renderMetadata === 'object'
    ? (renderMetadata as { no_photo_choices?: unknown }).no_photo_choices
    : undefined
  if (!recorded || typeof recorded !== 'object' || Array.isArray(recorded)) return {}
  const out: Record<string, NoPhotoSlideChoiceRecord> = {}
  for (const [position, value] of Object.entries(recorded as Record<string, unknown>)) {
    const entry = value as Partial<NoPhotoSlideChoiceRecord> | null
    if (!entry || !NO_PHOTO_SLIDE_CHOICES.includes(entry.choice as NoPhotoSlideChoice)) continue
    if (entry.state !== 'done' && entry.state !== 'failed') continue
    out[position] = entry as NoPhotoSlideChoiceRecord
  }
  return out
}

/** The slides whose choice is carried out (a failed repaint may be chosen for again). */
export function decidedNoPhotoSlides(renderMetadata: unknown): number[] {
  return Object.entries(recordedNoPhotoChoices(renderMetadata))
    .filter(([, entry]) => entry.state === 'done')
    .map(([position]) => Number(position))
    .filter((position) => Number.isInteger(position))
    .sort((a, b) => a - b)
}

/**
 * ENG-917 (review round 2) — the render's ONE artwork repaint in flight (`render_metadata.no_photo_claim`).
 * At most one per render: while it stands, no other answer for that render is taken (two repaints
 * would each keep the other's slide text-only, and the last one selected would win).
 *  - `claimed`: taken, nothing spent yet. Its owner (the effect) may take it again on a replay; after
 *    `expires_at` (the render lease plus a margin) anyone may take it over.
 *  - `submitting`: its owner is about to submit (review round 3): moved there by an owner-checked
 *    write BEFORE the submission, so an owner whose expired claim was taken over is refused before it
 *    can pay. Never expires.
 *  - `submitted`: the repaint started. Never expires: its outcome is known only when it settles.
 *  - `indeterminate`: the repaint's outcome is unknown. Never re-paid blindly: the slides stay locked,
 *    the chat says the change is still being checked, and the render's review note says so for staff.
 */
export type NoPhotoClaimState = 'claimed' | 'submitting' | 'submitted' | 'indeterminate'
export interface NoPhotoClaim {
  owner: string
  slides: number[]
  state: NoPhotoClaimState
  claimed_by: string
  claimed_at: string
  expires_at: string
}

/** How long past the render lease a claim that never reached its repaint may stand. */
export const NO_PHOTO_CLAIM_MARGIN_SECONDS = 120
export const NO_PHOTO_CLAIM_EXPIRY_SECONDS = RENDER_CAROUSEL_LEASE_SECONDS + NO_PHOTO_CLAIM_MARGIN_SECONDS

export function readNoPhotoClaim(renderMetadata: unknown): NoPhotoClaim | undefined {
  const claim = renderMetadata && typeof renderMetadata === 'object'
    ? (renderMetadata as { no_photo_claim?: unknown }).no_photo_claim
    : undefined
  if (!claim || typeof claim !== 'object') return undefined
  const entry = claim as Partial<NoPhotoClaim>
  if (typeof entry.owner !== 'string' || !Array.isArray(entry.slides)) return undefined
  if (entry.state !== 'claimed' && entry.state !== 'submitting' && entry.state !== 'submitted' && entry.state !== 'indeterminate') return undefined
  return entry as NoPhotoClaim
}

/**
 * Review round 3 — a claim whose outcome nobody will report: `indeterminate`, or one that began its
 * repaint longer ago than any repaint may run (the process died after the submission). The operator
 * is told it is being checked, and how to move on, never to wait.
 */
export function noPhotoClaimIsStuck(claim: Pick<NoPhotoClaim, 'state' | 'claimed_at'>, now: number = Date.now()): boolean {
  if (claim.state === 'indeterminate') return true
  if (claim.state !== 'submitting' && claim.state !== 'submitted') return false
  const claimedAt = Date.parse(claim.claimed_at)
  return Number.isFinite(claimedAt) && now - claimedAt > NO_PHOTO_CLAIM_EXPIRY_SECONDS * 1_000
}

/** The way out of a stuck change, said to the operator. */
export const NO_PHOTO_STUCK_WAY_OUT = 'To move on without it, re-render the carousel: a full re-render makes a fresh render whose text-only slides can be chosen for again.'

/** The claim that still holds its render: anything past `claimed`, or a `claimed` one not yet expired. */
export function activeNoPhotoClaim(renderMetadata: unknown, now: number = Date.now()): NoPhotoClaim | undefined {
  const claim = readNoPhotoClaim(renderMetadata)
  if (!claim) return undefined
  if (claim.state !== 'claimed') return claim
  const expires = Date.parse(claim.expires_at)
  return Number.isFinite(expires) && expires > now ? claim : undefined
}

/**
 * ENG-917 (review round 1) — a fingerprint of the piece's stored slide copy, written on each render,
 * so a repaint can refuse a render whose copy has since been edited: its kept slides would show the
 * old words. Pure (no Node crypto): this module is read by the workflow-safe tool registry.
 */
export function carouselCopyFingerprint(carouselCopy: unknown): string {
  const slides = carouselCopy && typeof carouselCopy === 'object'
    ? (carouselCopy as { slides?: unknown }).slides
    : undefined
  const canonical = JSON.stringify((Array.isArray(slides) ? slides : []).map((slide) => {
    const record = (slide && typeof slide === 'object' ? slide : {}) as { position?: unknown; content?: Record<string, unknown> }
    const content = record.content ?? (record as Record<string, unknown>)
    // Review round 2 — `secondary_body` is painted too, so an edit to it makes the render stale.
    return [record.position ?? null, content.headline ?? '', content.body ?? '', content.eyebrow ?? '', content.highlight_phrase ?? '', content.secondary_body ?? '']
  }))
  // cyrb53: a 53-bit string hash, for change detection only.
  let h1 = 0xdeadbeef ^ canonical.length
  let h2 = 0x41c6ce57 ^ canonical.length
  for (let i = 0; i < canonical.length; i++) {
    const ch = canonical.charCodeAt(i)
    h1 = Math.imul(h1 ^ ch, 2654435761)
    h2 = Math.imul(h2 ^ ch, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16)
}

/**
 * What the chat assistant reads after a chat-made carousel: the slides by name, and the exact choices
 * it may offer. It must ask; it never picks one for the operator. Slides an earlier answer is still
 * being carried out (or checked) for are named separately: the operator is told, never asked again.
 */
export function noPhotoSlidesAsk(
  positions: readonly number[],
  inFlight?: Pick<NoPhotoClaim, 'slides' | 'state' | 'claimed_at'>,
  now: number = Date.now(),
  /** ENG-981 — "no illustrations" came from this client's photo-only lessons, not the operator. */
  byLessons = false,
): string | undefined {
  const list = slideListLabel(positions)
  const busy = inFlight ? slideListLabel(inFlight.slides) : undefined
  if (!list && !busy) return undefined
  const checking = busy
    ? noPhotoClaimIsStuck(inFlight!, now)
      ? `The operator's earlier artwork change for ${busy.label} is still being checked (its outcome is not known yet): tell them that change is still being checked by the team, and do not offer choices for ${busy.count === 1 ? 'that slide' : 'those slides'} or repeat it. ${NO_PHOTO_STUCK_WAY_OUT} `
      : `The operator's earlier artwork change for ${busy.label} is still being carried out: tell them so, and do not offer choices for ${busy.count === 1 ? 'that slide' : 'those slides'} or repeat it. `
    : ''
  if (!list) return checking.trim()
  const them = list.count === 1 ? 'it' : 'them'
  const those = list.count === 1 ? 'that slide' : 'those slides'
  return checking
    + `The piece is made. No usable real photo passed the checks for ${list.label}, so ${list.count === 1 ? 'it is' : 'they are'} text-only (${byLessons ? "this client's lessons from earlier rejections ask for real photos only, so no illustrations; the operator did not ask this time, so say the rule came from those lessons" : 'the operator asked for no illustrations'}). `
    + `In your reply, name ${list.count === 1 ? 'that slide' : 'those slides'} and OFFER four choices for ${those} only: `
    + `(1) paint artwork for ${them} in the style set's own look (this overrides "no illustrations" for ${those} only; the artwork never looks like a photo), `
    + `(2) keep ${them} text-only, `
    + `(3) send their own photo for a slide, or `
    + `(4) search again for a real photo (a wider search; they may say what it should show). `
    + `(noPhotoSlides.choices lists only the two answers resolve_no_photo_slides takes: offer all four.) `
    + `Make this offer even when the operator said not to ask questions or to just go ahead: that asked you not to delay making the piece, and the piece is already made. `
    + `It is an offer of what can be done next, not a clarifying question: put it in your reply (not ask_operator), and never choose for them. `
    + `When they answer (1) or (2), call resolve_no_photo_slides with this piece's content_output_id, the slide numbers and their choice, and pass noPhotoSlides.variantId as variant_id when you have it (only if it is no longer in front of you, leave variant_id out: the piece's selected render is then used). `
    + `When they answer (3), call change_carousel_slides with action "redo", that one slide, and own_photo_path (the attachment-manifest path of the photo they sent). When they answer (4), call change_carousel_slides with action "redo", those slides, search_again true, and photo_subject when they said what it should show. `
    + `Either way the rest of the deck is not touched. `
    + (busy ? `Only once the earlier change has finished can a new answer be taken; if a call is refused for that, wait and try again. ` : '')
}

/**
 * ENG-917 — the pipeline result's `noPhotoSlides` field, for a chat-made carousel whose selected
 * render has text-only-by-request slides the operator has not yet chosen for, or an answer still in
 * flight. Both producers spread this: the durable finalize (live chat) and the inline
 * `executeGenerateFullPipeline`.
 */
export function noPhotoSlidesResultFields(params: {
  attended: boolean
  variantId: string | undefined
  renderMetadata: unknown
  now?: number
}): { noPhotoSlides?: { variantId: string; slides: number[]; choices: NoPhotoSlideChoice[]; ask: string } } {
  if (!params.attended || !params.variantId) return {}
  const decided = new Set(decidedNoPhotoSlides(params.renderMetadata))
  const inFlight = activeNoPhotoClaim(params.renderMetadata, params.now)
  const busy = new Set(inFlight?.slides ?? [])
  const slides = noPhotoTextOnlyPositions(params.renderMetadata).filter((slide) => !decided.has(slide) && !busy.has(slide))
  const ask = noPhotoSlidesAsk(slides, inFlight, params.now, noIllustrationsFromLessons(params.renderMetadata))
  if (!ask) return {}
  return { noPhotoSlides: { variantId: params.variantId, slides, choices: [...NO_PHOTO_SLIDE_CHOICES], ask } }
}
