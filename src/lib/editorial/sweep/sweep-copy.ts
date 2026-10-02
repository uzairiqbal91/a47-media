import { HELD_REASONS, type HeldReason } from '@/lib/editorial/types'

/**
 * ENG-534 / ENG-537 — the words a client actually reads when a sweep does something.
 *
 * ── Why the sentences live here and not only on the card ──
 * The card (`src/components/workspace/today/today-copy.ts`, ENG-533) renders a plan row that is
 * already on the screen. These sentences go into NOTIFICATIONS — the bell is the only channel to a
 * client who has not opened the app (D7: in-product only, no email, no WhatsApp), so a notification
 * that says `held: silence_cap` is the whole message for someone who never opens the card.
 *
 * ── Plain English, and the reason before the jargon ──
 * Andre reads with ADHD and the clients are not engineers. Every sentence here says what happened
 * and what it means for them, in that order, with no status word the product does not use out loud.
 */

/**
 * One sentence per held reason.
 *
 * ⚠ Keyed on {@link HELD_REASONS}' values, which is the single list. The card keeps its own map of
 * the same keys (`HELD_REASON_SENTENCES`) because it renders inside a React component and this
 * module is server-side; both fall back gracefully on an unknown code, and both must gain a line
 * when a code is added to `types.ts`.
 */
export const HELD_REASON_NOTES: Record<HeldReason, string> = {
  [HELD_REASONS.riskFlaggedOnSilence]:
    'we flagged it as sensitive and nobody looked at the card, so it is waiting for you',
  [HELD_REASONS.silenceCap]:
    'it is over the number of pieces that may go out without anyone confirming them',
  [HELD_REASONS.videoBriefForHuman]:
    'it needs a produced video, which is a person’s job — the brief is on the card',
  [HELD_REASONS.noConnection]:
    'the Instagram account is not connected yet, so there is nowhere to post it',
  [HELD_REASONS.complianceApprovalRequired]:
    'a regulated client’s piece needs an independent approver, and that has not happened yet',
  [HELD_REASONS.publishingDisabled]:
    'publishing is switched off for this newsroom, so it was made but not posted',
  [HELD_REASONS.connectionAmbiguous]:
    'more than one Instagram account is connected and we will not guess which one you meant',
  [HELD_REASONS.templateFallbackNeedsReview]:
    'the image tool would not draw one slide, so we used your template for it — have a look before it goes out',
  [HELD_REASONS.picturesPending]:
    'its pictures were still being made when its time came — publish it once they are in',
  [HELD_REASONS.ownCopyClaimsNeedReview]:
    'it is your own copy and some of its claims could not be backed by a source — check them and approve it',
  [HELD_REASONS.checksNeedReview]:
    'our checks flagged it, so it was not approved automatically — have a look before it goes out',
  [HELD_REASONS.inventedNumbers]:
    'a figure on it is not in its sources, so it waits for you — check the numbers before it goes out',
}

/** `<headline> — <why it is waiting>`, for a notification body. */
export function heldLine(headline: string, reason: string | null): string {
  const note = reason && reason in HELD_REASON_NOTES
    ? HELD_REASON_NOTES[reason as HeldReason]
    : 'it is waiting for you'
  return `${headline} — ${note}`
}

/** `3 pieces` / `1 piece` / `nothing`. Used in a sentence, so it never renders a bare zero. */
export function pieceCount(count: number): string {
  if (count <= 0) return 'nothing'
  return count === 1 ? '1 piece' : `${count} pieces`
}

/** `HH:MM` from a Postgres `time`, for a sentence. `11:00:00` reads badly to a person. */
export function clockTime(time: string | null | undefined): string {
  const trimmed = (time ?? '').trim()
  const match = /^(\d{1,2}):(\d{2})/.exec(trimmed)
  if (!match) return trimmed
  return `${match[1].padStart(2, '0')}:${match[2]}`
}

/**
 * What the client is told when the 11:00 deadline confirmed their day for them.
 *
 * It names the TIME, because the whole product decision this sentence reports is that silence at a
 * stated hour means yes. A client who reads "went out as proposed" with no hour cannot tell whether
 * they missed a window or whether one exists.
 */
export function confirmedBySilenceMessage(params: {
  deadlineTime: string | null | undefined
  queued: number
  held: number
}): string {
  const when = clockTime(params.deadlineTime) || 'the deadline'
  const base = `Nobody answered by ${when}, so today's plan went ahead as proposed: ${pieceCount(params.queued)} being made.`
  if (params.held <= 0) return base
  return `${base} ${pieceCount(params.held)} held back for you to look at.`
}

/** The `morning_card_held` body: the headlines, and why each one stopped. */
export function heldMessage(lines: string[]): string {
  if (lines.length === 0) return 'Nothing is being held.'
  const lead = lines.length === 1 ? 'One piece is waiting for you:' : `${lines.length} pieces are waiting for you:`
  return `${lead}\n${lines.map((line) => `• ${line}`).join('\n')}`
}

/** A piece could not be made. Says what we were making, and what went wrong, in that order. */
export function madeFailedMessage(headline: string, detail: string): string {
  return `We could not make "${headline}". ${sentence(detail)}`
}

/** A piece could not be posted. */
export function publishFailedMessage(headline: string, detail: string): string {
  return `"${headline}" was made but could not be posted. ${sentence(detail)}`
}

/**
 * A submission has been in flight far longer than it should be.
 *
 * ⚠ It deliberately does NOT say the post failed. An indeterminate submission may well have gone
 * out, and telling a client their post failed when it is live on their account is worse than
 * telling them we are still checking.
 */
export function publishStalledMessage(headline: string, minutes: number): string {
  return (
    `"${headline}" was sent to Instagram ${minutes} minutes ago and we have not had an answer yet. ` +
    'It may have posted. We are still checking and will update the card.'
  )
}

/**
 * The clip could not be used, so the piece was made as a carousel instead.
 *
 * The RECORDED substitution, in the client's words. Andre's rule is that a clip failure falls back
 * to a carousel rather than dropping the piece — and that the client is told, because a plan that
 * said one thing and delivered another without saying so is the defect, not the fallback.
 */
export function formatFallbackMessage(headline: string, reason: string): string {
  return `The clip for "${headline}" could not be used: ${sentence(reason)} It was made as a carousel instead.`
}

/** A produced-video brief, handed to a person. */
export function videoBriefMessage(headline: string): string {
  return `"${headline}" needs a produced video. The brief is on today's card — this one is a person's job.`
}

/** Trim, collapse and end with a full stop. Vendor and gate messages arrive in every shape. */
function sentence(raw: string): string {
  const trimmed = (raw ?? '').trim().replace(/\s+/g, ' ')
  if (!trimmed) return 'No detail was recorded.'
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`
}
