/**
 * ENG-2330 — how a product brand's carousel ends (Brand Setup): on the product with its name, on the last point, or on
 * the follow card. Values and their validation only, so the Brand Setup screen and the server read the same ones.
 *
 * Stored with no column of its own: the follow card is the follow switch (`brand_kits.always_end_card`), and the other
 * two are `carouselEnding` in `brand_kits.video_config` (`video-config.ts`), with the brand's short line beside it.
 */
export type CarouselEnding = 'product' | 'last_point' | 'follow'
export const CAROUSEL_ENDINGS: readonly CarouselEnding[] = ['product', 'last_point', 'follow']
/** A product brand that never chose. */
export const DEFAULT_PRODUCT_CAROUSEL_ENDING: CarouselEnding = 'product'
export const CAROUSEL_ENDING_LINE_MAX_CHARS = 60

export function isCarouselEnding(value: unknown): value is CarouselEnding {
  return typeof value === 'string' && (CAROUSEL_ENDINGS as readonly string[]).includes(value)
}

/** What a product brand's kit says: the follow switch when a person turned it on, else its choice, else the default. */
export function carouselEndingOf(kit: { always: boolean; chosen: Exclude<CarouselEnding, 'follow'> | null }): CarouselEnding {
  return kit.always ? 'follow' : kit.chosen ?? DEFAULT_PRODUCT_CAROUSEL_ENDING
}

/** The brand's short line for the closing product slide. Throws with the message a person is shown. */
export function parseCarouselEndingLine(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null
  if (typeof raw !== 'string') throw new Error('The line for the last slide must be text')
  const line = raw.replace(/\s+/g, ' ').trim()
  if (!line) return null
  if (line.length > CAROUSEL_ENDING_LINE_MAX_CHARS) throw new Error(`The line for the last slide can be at most ${CAROUSEL_ENDING_LINE_MAX_CHARS} characters`)
  if (/https?:|www\.|[<>{}]/iu.test(line)) throw new Error('The line for the last slide cannot hold a link')
  return line
}

/** A stored line read back: anything off-shape is no line. */
export function safeCarouselEndingLine(raw: unknown): string | null {
  try {
    return parseCarouselEndingLine(raw)
  } catch {
    return null
  }
}
