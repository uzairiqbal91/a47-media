/**
 * ENG-2010 — what a Library card says about single-slide picture edits ("Edit slide" in a carousel).
 *
 * Before, the card said nothing: an edit ran, finished and sat unused, and the person who asked for it
 * came back to a card that still read "Review needed" (production, 10 Nov). PURE: safe in the browser.
 */

/** On the edited version: whether it was put in use, and why not. */
export const SLIDE_EDIT_APPLY_KEY = 'edit_apply'

export type SlideEditKeptReason = 'published' | 'busy' | 'slide_changed' | 'error'

/**
 * ENG-2027 — how a release reason starts when Seedream AND every fallback editor declined the edit.
 * The card reads it to say why in plain words.
 */
export const ALL_EDITORS_REFUSED_PREFIX = 'Every image editor declined this edit'
/** ENG-2027 — Seedream declined and the backup editors failed (an outage, a timeout), not declined. */
export const BACKUPS_FAILED_PREFIX = 'Seedream declined this edit and the backup editors could not'

const POLICY_BLOCK = /SensitiveContentDetected|PolicyViolation|copyright|content (?:safety|policy)|moderation/i

/**
 * What the editor and the opened piece say about an edit that made nothing (ENG-2027: Seedream's
 * refusal now goes on to backup editors, so "BytePlus blocked it" is no longer the whole story). PURE.
 */
export function failedEditCopy(errorMessage: string | null | undefined): { title: string; message: string } {
  const detail = errorMessage ?? ''
  if (detail.startsWith(ALL_EDITORS_REFUSED_PREFIX)) {
    return {
      title: 'The image AIs would not make this edit',
      message: 'Seedream and the backup image AIs all declined it. This often happens with real photos of famous people. The source was not changed and the reserved usage was returned.',
    }
  }
  if (detail.startsWith(BACKUPS_FAILED_PREFIX)) {
    return {
      title: 'This edit could not be made',
      message: 'Seedream declined it and the backup image AIs could not be reached in time. The source was not changed and the reserved usage was returned. Try again in a few minutes.',
    }
  }
  if (POLICY_BLOCK.test(detail)) {
    return {
      title: 'This edit was blocked',
      message: 'The image AI flagged the source or the result under its content or copyright rules. The source was not changed and the reserved usage was returned.',
    }
  }
  return {
    title: 'Targeted edit failed',
    message: 'No edited result was saved. The source was not changed and the reserved usage was returned.',
  }
}

/** An edit whose outcome the image AI never confirmed: the hold stays until someone checks. */
export const UNKNOWN_EDIT_COPY = {
  title: 'Provider outcome needs review',
  message: 'The image AI may have accepted the request. The usage reserved for it stays held and this edit will not retry automatically.',
}

/**
 * ENG-2133 — on the edited version: whether the marked region visibly changed (`unchanged`), from a
 * pixel check of the source against the result. Null or absent when it could not be checked.
 */
export const EDIT_VISIBLE_CHANGE_KEY = 'edit_visible_change'

/** True only when the check ran and found nothing changed where the edit was asked. PURE. */
export function editShowedNoChange(renderMetadata: unknown): boolean {
  return asRecord(asRecord(renderMetadata)[EDIT_VISIBLE_CHANGE_KEY]).unchanged === true
}

/**
 * `edit_id` — the edit this outcome is about: a version copied from another carries a stale one.
 * `no_visible_change` (ENG-2133) — it was switched in, but looks the same where it was asked.
 */
export type SlideEditApply =
  | { status: 'applied'; variant_id: string; at: string; edit_id?: string; no_visible_change?: true }
  | { status: 'kept'; reason: SlideEditKeptReason; at: string; edit_id?: string }

/**
 * - `working` — at least one slide edit is still being made.
 * - `applied` — the last one finished and is the version showing.
 * - `kept` — it finished but is not showing; `reason` says why.
 * - `failed` — nothing was made; the usage held for it was returned.
 * - `stuck` — the picture maker did not say whether it made it; nothing changed and the hold stays.
 */
export type SlideEditCardState = 'working' | 'applied' | 'kept' | 'failed' | 'stuck'

export interface SlideEditCard {
  state: SlideEditCardState
  /** Slide numbers (1-based): the ones being edited while working, else the last one finished. */
  slides: number[]
  at: string
  /**
   * `refused` (failed only, ENG-2027): every image editor declined the change.
   * `no_visible_change` (applied only, ENG-2133): it is showing but looks the same where it was asked.
   */
  reason?: SlideEditKeptReason | 'unknown' | 'refused' | 'no_visible_change'
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

/**
 * The recorded outcome on an edited version, or null. With `editId`, only an outcome recorded for that
 * edit counts (review r1: an edit made from an applied version copied its `edit_apply`). PURE.
 */
export function readSlideEditApply(renderMetadata: unknown, editId?: string): SlideEditApply | null {
  const raw = asRecord(asRecord(renderMetadata)[SLIDE_EDIT_APPLY_KEY])
  const at = typeof raw.at === 'string' ? raw.at : ''
  const forEdit = typeof raw.edit_id === 'string' ? raw.edit_id : undefined
  if (editId !== undefined && forEdit !== editId) return null
  const tag = forEdit ? { edit_id: forEdit } : {}
  if (raw.status === 'applied' && typeof raw.variant_id === 'string') {
    return { status: 'applied', variant_id: raw.variant_id, at, ...tag, ...(raw.no_visible_change === true ? { no_visible_change: true as const } : {}) }
  }
  if (raw.status === 'kept' && typeof raw.reason === 'string') return { status: 'kept', reason: raw.reason as SlideEditKeptReason, at, ...tag }
  return null
}

/** The editor tells the open Library a slide edit was asked for, so the card shows it before a reload. */
export const SLIDE_EDIT_QUEUED_EVENT = 'a47:slide-edit-queued'
export interface SlideEditQueuedDetail { contentOutputId: string; slideNumber: number }

/** `slide 2`, `slides 1 and 3`. PURE. */
function slidesLabel(slides: readonly number[]): string {
  const sorted = [...new Set(slides)].sort((a, b) => a - b)
  if (sorted.length === 0) return 'a slide'
  if (sorted.length === 1) return `slide ${sorted[0]}`
  return `slides ${sorted.slice(0, -1).join(', ')} and ${sorted[sorted.length - 1]}`
}

function capitalised(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1)
}

const KEPT_WHY: Record<SlideEditKeptReason | 'unknown', string> = {
  published: 'the piece was already published',
  busy: 'another change to this carousel was being made',
  slide_changed: 'that slide changed while it was being edited',
  error: 'it could not be switched in',
  unknown: 'it could not be switched in',
}

const NO_VISIBLE_CHANGE = 'no visible change — try describing the change again (the earlier version is kept in the versions list)'

/** The card line's colour: an applied edit that changed nothing is a warning, not a success. PURE. */
export function slideEditNoteTone(edit: SlideEditCard): 'working' | 'success' | 'warning' | 'danger' {
  if (edit.state === 'working') return 'working'
  if (edit.state === 'failed') return 'danger'
  if (edit.state === 'applied' && edit.reason !== 'no_visible_change') return 'success'
  return 'warning'
}

type SlideEditedItem = { reviewStatus: string; slideEdit?: SlideEditCard | null }

export function isSlideEditWorking(item: SlideEditedItem): boolean {
  return item.slideEdit?.state === 'working'
}

/**
 * The one line the card shows, or null. A finished edit stops being news once the piece is decided
 * (approved, rejected, published): that decision is the news then. PURE.
 */
export function slideEditLine(item: SlideEditedItem): string | null {
  const edit = item.slideEdit
  if (!edit) return null
  const named = slidesLabel(edit.slides)
  if (edit.state === 'working') return `Changing ${named}…`
  if (!['pending_review', 'draft'].includes(item.reviewStatus)) return null
  if (edit.state === 'applied' && edit.reason === 'no_visible_change') return `${capitalised(named)}: ${NO_VISIBLE_CHANGE}.`
  if (edit.state === 'applied') return `${capitalised(named)} changed — the new version is showing.`
  if (edit.state === 'kept') {
    const why = edit.reason === 'refused' || edit.reason === 'no_visible_change' || !edit.reason ? 'unknown' : edit.reason
    return `${capitalised(named)} edit is ready but not in use: ${KEPT_WHY[why]}. Open the piece to use it.`
  }
  if (edit.state === 'failed' && edit.reason === 'refused') {
    return `${capitalised(named)} edit failed: the image AIs would not make this change (this often happens with real photos of famous people). Nothing was changed. Try Fix slides to swap the picture.`
  }
  if (edit.state === 'failed') return `${capitalised(named)} edit failed. Nothing was changed.`
  return `${capitalised(named)} edit is waiting on a check. Nothing was changed yet.`
}

/** What the editor says about a finished edit, from its recorded outcome, and in which tone. PURE. */
export function slideEditReadyCopy(apply: SlideEditApply | null, slideNumber: number): { title: string; message: string; tone: 'success' | 'warning' } {
  if (apply?.status === 'applied' && apply.no_visible_change) {
    return {
      title: `No visible change on slide ${slideNumber}`,
      message: 'The edit came back looking the same where you marked it. Try describing the change again (the earlier version is kept in the versions list).',
      tone: 'warning',
    }
  }
  if (apply?.status === 'applied') {
    return {
      title: `Slide ${slideNumber} changed`,
      message: 'The edited slide is now showing in the carousel. The earlier version is kept in the versions list.',
      tone: 'success',
    }
  }
  if (apply?.status === 'kept') {
    return {
      title: 'Edited result ready, not in use',
      message: `It was not switched in because ${KEPT_WHY[apply.reason]}. Compare it with the source, then use it if it is right.`,
      tone: 'warning',
    }
  }
  // No outcome: an edit made before edits were switched in on their own (ENG-2010).
  return {
    title: 'Edited result ready',
    message: 'Compare it with the source, then use it if it is right. The source is unchanged.',
    tone: 'success',
  }
}
