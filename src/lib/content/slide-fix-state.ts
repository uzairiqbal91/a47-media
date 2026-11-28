/**
 * ENG-1849 — what the "Fix slides" panel reads off the carousel's selected render: whether a change to
 * its slides is being painted now (the render's hold, `slide_change_claim`, shared with chat's
 * `change_carousel_slides`), and how the last "Fix slides" round ended. PURE: safe in the browser.
 */
export const SLIDE_FIX_RESULT_KEY = 'slide_fix_result'
const CLAIM_KEY = 'slide_change_claim'

/** `round` is the id the route answered with: a result is matched to its own round, never by clock. */
export type SlideFixResult =
  | { status: 'made'; round: string; slides: number[]; variantId: string; at: string }
  | { status: 'failed'; round: string; slides: number[]; message: string; at: string }

export type SlideFixState = {
  painting: boolean
  lastResult: SlideFixResult | null
  /** The render this one repainted (its `repaint_of`): a round is made when the selected render repaints its source. */
  repaintOf: { variantId: string; positions: number[] } | null
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

export function readSlideFixState(renderMetadata: unknown, now: number): SlideFixState {
  const metadata = record(renderMetadata)
  const claim = record(metadata[CLAIM_KEY])
  const painting = typeof claim.owner === 'string' && typeof claim.expires_at === 'string' && Date.parse(claim.expires_at) > now
  const raw = record(metadata[SLIDE_FIX_RESULT_KEY])
  const slides = Array.isArray(raw.slides) ? raw.slides.filter((slide): slide is number => typeof slide === 'number') : []
  const at = typeof raw.at === 'string' ? raw.at : ''
  const round = typeof raw.round === 'string' ? raw.round : ''
  const lastResult: SlideFixResult | null = raw.status === 'made' && typeof raw.variantId === 'string'
    ? { status: 'made', round, slides, variantId: raw.variantId, at }
    : raw.status === 'failed' && typeof raw.message === 'string'
      ? { status: 'failed', round, slides, message: raw.message, at }
      : null
  const repaint = record(metadata.repaint_of)
  const repaintOf = typeof repaint.variant_id === 'string'
    ? { variantId: repaint.variant_id, positions: Array.isArray(repaint.positions) ? repaint.positions.filter((p): p is number => typeof p === 'number') : [] }
    : null
  return { painting, lastResult, repaintOf }
}

/** `slides 2, 3 and 5`. */
export function slideNumbers(slides: readonly number[]): string {
  const sorted = [...slides].sort((a, b) => a - b)
  if (sorted.length === 1) return `slide ${sorted[0]}`
  return `slides ${sorted.slice(0, -1).join(', ')} and ${sorted[sorted.length - 1]}`
}

/** The slide-change engine speaks to the chat assistant; the "Fix slides" panel speaks to a person. */
export function slideFixMessageForPerson(message: string): string {
  return message
    // ENG-2447 — a sentence addressed to the chat agent ("Tell the person …") is not for the person.
    .replace(/\s*Tell the person[^.]*\./g, '')
    .replace(/ could not be painted \([^)]*\)/g, ' could not be painted')
    .replace(/\bthe operator had\b/gi, 'you had')
    .replace(/\bthe operator's\b/gi, 'your')
    .replace(/\bthe operator\b/gi, 'you')
    .replace(/\bcall again\b/gi, 'try again')
    .replace(/\bask again\b/gi, 'try again')
}
