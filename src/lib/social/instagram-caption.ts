/**
 * Instagram's own limits on a caption (they block) and the brand's rules on one (they only warn).
 * Used by post_it, the caption save and the caption editor, so all three count the same way.
 * Client-safe: no server imports.
 */
import { captionLength, platformCaptionLimit } from '@/lib/social/fit-caption'
import { stripEmoji, stripExclamations, stripHashtags } from '@/lib/learning/copy-bans'
import type { LessonBan } from '@/lib/learning/types'

export const INSTAGRAM_CAPTION_MAX = Math.min(platformCaptionLimit('instagram'), 2200)
export const INSTAGRAM_MAX_HASHTAGS = 30
/** At most this many of the brand's words to avoid are listed. */
const WORDS_TO_AVOID_SHOWN = 10

export type CaptionRules = {
  /** Mechanical bans from the brand's lessons that apply to a caption. */
  bans: LessonBan['pattern'][]
  /** The brand rules' "Words and phrases to avoid", word for word. */
  wordsToAvoid: string[]
}

export const NO_CAPTION_RULES: CaptionRules = { bans: [], wordsToAvoid: [] }

export function hashtagCount(caption: string): number {
  return stripHashtags(caption, 'caption').removed
}

/** What Instagram would refuse, in one or two sentences. Null when the caption fits. */
export function instagramCaptionProblem(caption: string): string | null {
  const used = captionLength(caption, 'instagram')
  if (used > INSTAGRAM_CAPTION_MAX) {
    return `This caption is ${used - INSTAGRAM_CAPTION_MAX} characters over Instagram's ${INSTAGRAM_CAPTION_MAX.toLocaleString('en-US')}. Shorten it.`
  }
  const tags = hashtagCount(caption)
  if (tags > INSTAGRAM_MAX_HASHTAGS) {
    return `This caption has ${tags} hashtags. Instagram allows ${INSTAGRAM_MAX_HASHTAGS}. Remove some.`
  }
  return null
}

const BAN_WORDS: Record<LessonBan['pattern'], string> = {
  emoji: 'emoji',
  hashtags: 'hashtags',
  exclamation_marks: 'exclamation marks',
}

function breaksBan(caption: string, pattern: LessonBan['pattern']): boolean {
  if (pattern === 'emoji') return stripEmoji(caption).removed > 0
  if (pattern === 'hashtags') return stripHashtags(caption, 'caption').removed > 0
  return stripExclamations(caption).removed > 0
}

/**
 * Warnings only. A ban the caption breaks, and a word to avoid it uses as written. The brand's
 * other words to avoid are listed so the person can check the caption against them.
 */
export function captionRuleWarnings(caption: string, rules: CaptionRules): string[] {
  const warnings: string[] = []
  for (const pattern of new Set(rules.bans)) {
    if (breaksBan(caption, pattern)) warnings.push(`This brand's lessons say no ${BAN_WORDS[pattern]} in captions.`)
  }
  const lower = caption.toLowerCase()
  const used = rules.wordsToAvoid.filter((phrase) => phrase.trim() && lower.includes(phrase.trim().toLowerCase()))
  for (const phrase of used) warnings.push(`This brand avoids "${phrase.trim()}".`)
  const others = rules.wordsToAvoid.filter((phrase) => phrase.trim() && !used.includes(phrase)).slice(0, WORDS_TO_AVOID_SHOWN)
  if (others.length > 0) warnings.push(`Check it against this brand's words to avoid: ${others.map((phrase) => phrase.trim()).join('; ')}.`)
  return warnings
}
