/**
 * ENG-1073 — the client's "Request changes" form: quick reasons and the string that is stored.
 *
 * A request for changes is a reject with a required comment. The stored `rejection_reason` is what
 * `recordRejectionLearning` distils into lessons (see `reject-reasons.ts`), and it is also quoted
 * back to the client ("You asked: …"). So it is the client's own words, headed by the reason's label
 * unless the comment already says it.
 *
 * Labels are kept in step with the team's `REJECT_REASONS` where the two overlap ("Too long",
 * "Facts look wrong", and "Off-brand voice" for "Doesn't sound like us"), so the learning step reads
 * one vocabulary whichever screen the rejection came from.
 */
import { findRejectReason } from '@/components/workspace/reject-reasons'

export interface ClientChangeReason {
  id: string
  /** What the client sees on the pill. */
  label: string
  /** The label stored at the head of `rejection_reason`. Matches `REJECT_REASONS` where they overlap. */
  storedLabel: string
  /** Put into the comment when the pill is tapped, so the client only has to finish the sentence. */
  starter: string
  /** No meaning on its own ("Something else"): the comment stands alone, with no label. */
  requiresDetail?: boolean
}

export const CLIENT_CHANGE_REASONS: readonly ClientChangeReason[] = [
  { id: 'wrong_photo', label: 'Wrong photo', storedLabel: 'Wrong photo', starter: 'The photo is wrong: ' },
  {
    id: 'too_long',
    label: 'Too long',
    storedLabel: findRejectReason('too_long')?.label ?? 'Too long',
    starter: 'This is too long: ',
  },
  {
    id: 'off_brand_voice',
    label: 'Doesn’t sound like us',
    storedLabel: findRejectReason('off_brand_voice')?.label ?? 'Off-brand voice',
    starter: 'This doesn’t sound like us: ',
  },
  {
    id: 'facts_look_wrong',
    label: 'Facts look wrong',
    storedLabel: findRejectReason('facts_look_wrong')?.label ?? 'Facts look wrong',
    starter: 'Something here looks wrong: ',
  },
  { id: 'something_else', label: 'Something else', storedLabel: '', starter: '', requiresDetail: true },
]

export const COMMENT_REQUIRED_MESSAGE = 'Tell your editor-in-chief what to change. A few words is enough.'

export function findClientChangeReason(id: string | null): ClientChangeReason | null {
  return CLIENT_CHANGE_REASONS.find((r) => r.id === id) ?? null
}

function isOnlyAStarter(text: string): boolean {
  const trimmed = text.trim()
  return CLIENT_CHANGE_REASONS.some((r) => r.starter && r.starter.trim() === trimmed)
}

/** The comment after tapping a reason: a fresh starter, unless the client has already typed words of their own. */
export function commentAfterPickingReason(comment: string, reasonId: string): string {
  const reason = findClientChangeReason(reasonId)
  if (!reason) return comment
  if (comment.trim() === '' || isOnlyAStarter(comment)) return reason.starter
  return comment
}

/** Whether the comment says anything beyond a starter phrase. The route needs a non-empty reason. */
export function hasMeaningfulComment(comment: string): boolean {
  const trimmed = comment.trim()
  return trimmed.length > 0 && !isOnlyAStarter(trimmed)
}

/** The `rejection_reason` sent to the review route. Empty when nothing meaningful was written. */
export function composeClientRejection(reasonId: string | null, comment: string): string {
  if (!hasMeaningfulComment(comment)) return ''
  const text = comment.trim()
  const reason = findClientChangeReason(reasonId)
  if (!reason || reason.requiresDetail || !reason.storedLabel) return text

  const lower = text.toLowerCase()
  const alreadySaid =
    lower.includes(reason.storedLabel.toLowerCase())
    || lower.includes(reason.label.toLowerCase())
    || (reason.starter && lower.startsWith(reason.starter.trim().toLowerCase()))
  return alreadySaid ? text : `${reason.storedLabel}: ${text}`
}
