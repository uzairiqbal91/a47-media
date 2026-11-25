/**
 * What counts as a hashtag, an emoji or an exclamation mark in a post, and how each is removed.
 *
 * Moved out of `lesson-check.ts` (ENG-2325) so the caption editor in the browser counts with the same
 * rules the server checks with. No imports: safe in a client component.
 */

/**
 * `#` then a tag that contains a letter, in any script ("#دبي", "#Dubai2026"), not inside a word, a
 * URL fragment or an HTML entity. `#1` is a rank, not a tag, and is left alone.
 */
const TAG = '#(?=[\\p{N}_]*\\p{L})[\\p{L}\\p{M}\\p{N}_]+'
export const HASHTAG_SOURCE = '(^|[^\\p{L}\\p{M}\\p{N}_&#/])#((?=[\\p{N}_]*\\p{L})[\\p{L}\\p{M}\\p{N}_]+)'
const HASHTAG_TOKEN = new RegExp(HASHTAG_SOURCE, 'gu')
/** A block of tags that follows the end of a sentence (or an emoji) at the end of a line. */
const TRAILING_TAG_BLOCK = new RegExp(`([.!?…:)\\]"'”’]|\\p{Extended_Pictographic}\\uFE0F?)(?:\\s+${TAG})+\\s*$`, 'u')
/** Two or more tags ending a line, whatever comes before them ("…today #Dubai #Business #News"). */
const TRAILING_TAG_RUN = new RegExp(`(\\S)(?:\\s+${TAG}){2,}\\s*$`, 'u')
/**
 * One emoji: a flag (regional-indicator pair), a keycap, or a pictograph with its presentation
 * selector, skin tone, tag characters and ZWJ-joined parts. ©, ® and ™ are symbols, not emoji.
 */
export const EMOJI_UNIT = '(?:\\p{Regional_Indicator}{1,2}|[#*0-9]\\uFE0F?\\u20E3|(?![©®™])\\p{Extended_Pictographic}(?:\\uFE0F|\\p{Emoji_Modifier}|[\\u{E0020}-\\u{E007F}])*(?:\\u200D\\p{Extended_Pictographic}(?:\\uFE0F|\\p{Emoji_Modifier})*)*)'
/** A run of emoji (spaces between them allowed) with the one space on each side it sits between. */
const EMOJI_RUN = new RegExp(`( ?)${EMOJI_UNIT}(?: ?${EMOJI_UNIT})*( ?)`, 'gu')
const EXCLAMATION = /[!！]+\.?/g

function countMatches(text: string, pattern: RegExp): number {
  return (text.match(pattern) ?? []).length
}

/**
 * Remove hashtags. In a caption, a line of nothing but tags, a block of tags after the end of a
 * sentence, and a run of two or more tags ending a line go entirely; a single tag inside a sentence
 * keeps its word ("Join us in #Dubai" → "Join us in Dubai"). On a slide every tag keeps its word, so
 * fitted copy never loses meaning.
 */
export function stripHashtags(text: string, mode: 'caption' | 'slide'): { text: string; removed: number } {
  const removed = countMatches(text, HASHTAG_TOKEN)
  if (removed === 0) return { text, removed: 0 }
  if (mode === 'slide') return { text: text.replace(HASHTAG_TOKEN, '$1$2'), removed }
  const lines: string[] = []
  for (const line of text.split('\n')) {
    if (countMatches(line, HASHTAG_TOKEN) === 0) {
      lines.push(line)
      continue
    }
    if (line.replace(HASHTAG_TOKEN, '$1').replace(/[\s,.;·|•]+/gu, '') === '') continue
    lines.push(line.replace(TRAILING_TAG_BLOCK, '$1').replace(TRAILING_TAG_RUN, '$1').replace(HASHTAG_TOKEN, '$1$2').trimEnd())
  }
  return { text: lines.join('\n').replace(/\n{3,}/g, '\n\n').trim(), removed }
}

const WORD_CHAR = /[\p{L}\p{M}\p{N}_]/u

/**
 * Remove emoji — each run and the one space it leaves — and nothing else: the rest of the text stays
 * byte-identical (indentation, line breaks, and a ZWJ or variation selector that is not part of an
 * emoji, as in Indic or Persian script). A run that sat between two words leaves exactly one space
 * ("Big news🎉 today" → "Big news today"); at the start or end of a line, or before punctuation,
 * it leaves none.
 */
export function stripEmoji(text: string): { text: string; removed: number } {
  let removed = 0
  const stripped = text.replace(EMOJI_RUN, (run: string, before: string, after: string, offset: number) => {
    removed += 1
    if (before && after) return ' '
    const left = Array.from(text.slice(Math.max(0, offset - 2), offset)).pop() ?? ''
    const right = Array.from(text.slice(offset + run.length, offset + run.length + 2))[0] ?? ''
    return WORD_CHAR.test(left) && WORD_CHAR.test(right) ? ' ' : ''
  })
  return removed === 0 ? { text, removed: 0 } : { text: stripped, removed }
}

export function stripExclamations(text: string): { text: string; removed: number } {
  const removed = countMatches(text, /[!！]+/g)
  if (removed === 0) return { text, removed: 0 }
  return { text: text.replace(EXCLAMATION, '.'), removed }
}
