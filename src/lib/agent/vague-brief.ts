import { QUOTED_SPAN } from '@/lib/ai/recency-window'

/**
 * Did the operator leave a choice that would change the piece?
 *
 * Production 9 Oct: vague briefs skipped Asking you and went straight to Writing.
 * - Format missing: "Need something on Kenya's coffee harvest this week for the desk"
 * - Two topics: "Kenya coffee prices and also the writers editing AI drafts thing. Go with whichever is stronger."
 * - Photos undecided: "Carousel on Kenya coffee farmers. I have not decided on photos yet."
 * - Stance open: "Write about whether publishers should ban raw AI copy. Make it punchy."
 * - Length/shape missing: "Something short on voice and originality when editing AI drafts."
 *
 * The prompt's "when the request is clear enough to act on, act" inferred the missing choice.
 * 9 Oct rule: a vague brief must get Asking you, and the picked answer must show up in the piece.
 *
 * Deliberately NARROW, same reason as `asksForQuestionsFirst`. A false positive holds a follow-up
 * edit ("make it shorter") until someone clicks a chip they did not want.
 *
 * Not read: quoted text (the operator's copy, not an instruction to us).
 */

const NAMED_FORMAT =
  /\b(?:articles?|carousels?|slides?|decks?|linkedin\s+posts?|tweets?|threads?|instagram\s+posts?|graphics?|infographics?|quote\s+cards?|posters?|videos?|reels?|podcasts?|listicles?|explainers?|blogs?|blog\s+posts?|captions?|scripts?|press\s+releases?|poems?|single\s+cards?|image\s+posts?|one\s+image|one\s+graphic)\b/i

const NEW_PIECE_REQUEST: readonly RegExp[] = [
  /\bneed something (?:on|about)\b/i,
  /\bwant something (?:on|about)\b/i,
  /\bsomething (?:short )?on\b/i,
  /\bdo a piece\b/i,
  /\ba piece on\b/i,
  /\bwrite about\b/i,
  /\bwrite on\b/i,
  /\bcover (?:the|this|a|an)\b/i,
]

const OPERATOR_LEFT_A_CHOICE: readonly RegExp[] = [
  /\bi have not decided\b/i,
  /\bi haven't decided\b/i,
  /\bi haven’t decided\b/i,
  /\bnot decided (?:on|about)\b/i,
  /\bgo with whichever\b/i,
  /\bwhichever is stronger\b/i,
  /\bwhichever (?:one |topic )?you (?:think|prefer)\b/i,
]

const NAMED_STANCE =
  /\b(?:opinion(?:\s+piece)?|reported(?:\s+piece)?|news report|as opinion|as reported)\b/i

const STANCE_OPEN: readonly RegExp[] = [
  /\b(?:about|on) whether\b/i,
  /\bcover whether\b/i,
]

function stripped(message: string): string {
  return (message ?? '').replace(QUOTED_SPAN, ' ').trim()
}

export function briefOmitsDeliverableFormat(message: string): boolean {
  const text = stripped(message)
  if (!text) return false
  if (NAMED_FORMAT.test(text)) return false
  return NEW_PIECE_REQUEST.some((pattern) => pattern.test(text))
}

export function briefLeavesChoiceOpen(message: string): boolean {
  const text = stripped(message)
  if (!text) return false
  return OPERATOR_LEFT_A_CHOICE.some((pattern) => pattern.test(text))
}

export function briefLeavesStanceOpen(message: string): boolean {
  const text = stripped(message)
  if (!text) return false
  if (NAMED_STANCE.test(text)) return false
  return STANCE_OPEN.some((pattern) => pattern.test(text))
}

export function briefNeedsClarifyingQuestion(message: string): boolean {
  return briefOmitsDeliverableFormat(message)
    || briefLeavesChoiceOpen(message)
    || briefLeavesStanceOpen(message)
}
