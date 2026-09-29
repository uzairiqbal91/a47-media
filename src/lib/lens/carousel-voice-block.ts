import { stripPromptTags } from '@/lib/ai/prompt-safety'

/**
 * ENG-890 (RC8) — the publisher's voice, compact enough to be the LAST thing the carousel writer
 * reads before its output spec, and to hand to the copy-fit rewriter.
 *
 * The whole master lens (≈17k characters on Aurum) reached the carousel writer, but mid-prompt and
 * followed by generic rules ("Headlines are short and punchy", "Slide 1 is the hook", label-length
 * caps) that won: Aurum — "surfaces, doesn't declare … quietly bold without provocation" — shipped
 * "Oiltek listed. Now what?" and a deck the owner called "a bunch of hook statements". The Haiku
 * copy-fit rewriter, the last hand on every slide, saw only the lens's first 948 characters, which
 * for Aurum are its title and card summary, not a word about voice.
 *
 * Built from the brand setup's own three fields — `brand_voice`, `tone_style`, `signature_quotes` —
 * each cut to its opening paragraph at a sentence boundary. Null when the lens has none of them;
 * callers then keep what they sent before.
 */

export const CAROUSEL_VOICE_FIELD_MAX_CHARS = 700
export const CAROUSEL_VOICE_QUOTE_MAX_CHARS = 240
export const CAROUSEL_VOICE_MAX_QUOTES = 4
/** The signature quotes that describe how the publisher writes, in the order they are kept. */
const PREFERRED_QUOTE_KEYS = [
  'Brand Voice & Personality',
  'Tone & Style',
  'Editorial Perspective',
  'Target Audience',
  'Content Goals',
]

const text = (value: unknown): string => (typeof value === 'string' ? stripPromptTags(value).trim() : '')

/** The opening paragraph, cut at the last sentence end inside `maxChars` (else at a word). */
export function openingParagraph(value: string, maxChars: number): string {
  const paragraph = value.split(/\n\s*\n/)[0]?.replace(/\s+/g, ' ').trim() ?? ''
  if (paragraph.length <= maxChars) return paragraph
  const head = paragraph.slice(0, maxChars)
  const sentenceEnd = Math.max(head.lastIndexOf('. '), head.lastIndexOf('! '), head.lastIndexOf('? '))
  if (sentenceEnd > maxChars * 0.4) return head.slice(0, sentenceEnd + 1).trim()
  const wordEnd = head.lastIndexOf(' ')
  return `${head.slice(0, wordEnd > 0 ? wordEnd : maxChars).trim()}…`
}

function signatureQuotes(value: unknown): string[] {
  const entries: Array<[string, string]> = []
  if (Array.isArray(value)) {
    value.forEach((entry, index) => {
      const quote = typeof entry === 'string'
        ? entry
        : entry && typeof entry === 'object' ? text((entry as Record<string, unknown>).quote ?? (entry as Record<string, unknown>).text) : ''
      if (text(quote)) entries.push([String(index), text(quote)])
    })
  } else if (value && typeof value === 'object') {
    for (const [key, quote] of Object.entries(value as Record<string, unknown>)) {
      if (text(quote)) entries.push([key, text(quote)])
    }
  } else if (text(value)) {
    entries.push(['', text(value)])
  }
  const rank = (key: string) => {
    const index = PREFERRED_QUOTE_KEYS.indexOf(key)
    return index === -1 ? PREFERRED_QUOTE_KEYS.length : index
  }
  return entries
    .sort((left, right) => rank(left[0]) - rank(right[0]))
    .slice(0, CAROUSEL_VOICE_MAX_QUOTES)
    .map(([, quote]) => openingParagraph(quote, CAROUSEL_VOICE_QUOTE_MAX_CHARS))
}

/**
 * The block, or null. `payload` is the lens version's `json_payload` (`BrandIdentity.lensPayload`).
 */
export function buildCarouselVoiceBlock(payload: unknown): string | null {
  const record = payload && typeof payload === 'object' && !Array.isArray(payload)
    ? payload as Record<string, unknown>
    : null
  if (!record) return null
  const voice = openingParagraph(text(record.brand_voice), CAROUSEL_VOICE_FIELD_MAX_CHARS)
  const tone = openingParagraph(text(record.tone_style), CAROUSEL_VOICE_FIELD_MAX_CHARS)
  const quotes = signatureQuotes(record.signature_quotes)
  if (!voice && !tone && quotes.length === 0) return null
  return [
    '## VOICE FOR SLIDE COPY',
    'Write every headline and body in this publisher\'s own voice, from its brand setup — not a generic news or social-media voice. Where a rule above says how long a slot is, this says how it sounds.',
    ...(voice ? [`- Brand voice: ${voice}`] : []),
    ...(tone ? [`- Tone and style: ${tone}`] : []),
    ...(quotes.length > 0 ? ['- In their own words:', ...quotes.map((quote) => `  - "${quote.replace(/^["“]|["”]$/g, '')}"`)] : []),
  ].join('\n')
}
