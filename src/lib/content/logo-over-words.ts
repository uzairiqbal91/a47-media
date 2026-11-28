/**
 * ENG-2376 (prod 0265594e, Everflask slides 3 and 5) — the slide's own words under its stamped logo.
 *
 * The stamp already moves off every word the whole-slide OCR read (ENG-847). But that read misses words (staging, 60 days:
 * 509 of 814 stamped slides read fewer words than their copy has), and when every corner holds words the stamp stays on
 * them and nothing says so. So where the logo is about to go is read once more, enlarged, by the same OCR: no model, no
 * paint. Only a word of the slide's copy counts, so a texture read as letters never moves a logo.
 */
import sharp from 'sharp'
import { collectPaintedWords, copyTokensOf, copyTokensUnread, COPY_WORD_MIN_LETTERS, misreadOf, type PaintedWordBox } from '@/lib/content/carousel-painted-text'
import { CAROUSEL_PROTECTED_OVERLAP_TOLERANCE, carouselBoxesOverlap, type StampedLogoBox } from '@/lib/content/carousel-safe-areas'
import type { CarouselOcrWorker } from '@/lib/content/eval/carousel-reference-analysis'

/** The logo sits on words of the slide's copy and no clear place was found for it. Holds an unattended publish for a person. */
export const LOGO_OVER_WORDS_CODE = 'logo_over_words'
/** ENG-2440 — the logo stays on the brand's product the slide shows: no place clear of it (and the words) was found. A hold too. */
export const LOGO_OVER_PRODUCT_CODE = 'logo_over_product'

/** ENG-2440 — the logo is on the product when they share this much of the logo: a box's wobble is not on it. */
const PRODUCT_MIN_SHARED = 0.1
/**
 * ENG-2440 — a product filling this much of the slide is the slide (a close-up of the can), as a photo filling the page is
 * in the template (ENG-2430 `fillsPage`): every place is on it, so the brand's own place stands and nothing is held.
 */
const PRODUCT_FILLS_SLIDE = 0.7

/** A word is under the logo when they share at least this much of the smaller of the two: OCR boxes wobble, and a touch hides nothing. */
const MIN_SHARED = 0.1
/** A place it moves to is held to more: nothing but the wobble of a box. */
const MIN_SHARED_MOVED = 0.02
const READ_SCALE = 2
/**
 * How much round the logo is read (shares of the slide): close first (~0.3 s), then wider (~0.8 s) for a large word the close
 * crop cut. Measured on 54 painted slides, six positions each: in 17 a headline word the whole-slide read had missed was
 * under the logo. These two crops together find all 17 (13 and 14 alone), and no picture was ever read as a copy word.
 */
const READ_AROUND = [{ x: 0.12, y: 0.03 }, { x: 0.35, y: 0.08 }] as const
/** How far round the copy's own block a word not read yet may reach (px). */
const BLOCK_MARGIN_PX = 30
/** The whole check's time, every place it tries included; less when the slide has less left. The OCR worker is shared. */
export const LOGO_WORDS_BUDGET_MS = 10_000
/** A slide's last time is its upload's, never this check's. */
export const LOGO_WORDS_RESERVE_MS = 5_000
/** With less than this left no read is started. */
const READ_MIN_MS = 300

interface PxRect { left: number; top: number; width: number; height: number }

/**
 * What one place showed. `no_words_read`: no word of the copy was read there (by the close reads, or by the whole-slide read
 * when it read every copy word), which is all it says. `words`: these are under the logo. `unsure`: none was read, but the
 * place is in the copy's own block and some of the copy has not been read anywhere. The rest: it could not be read.
 */
interface LogoPlaceRead {
  result: 'no_words_read' | 'words' | 'unsure' | 'failed' | 'timed_out' | 'no_time' | 'on_product'
  words: PaintedWordBox[]
}

/** The record kept on the slide (`logo_stamp.words_check`). */
export interface LogoWordsCheck {
  /**
   * `no_words_read`: the logo stays where it was. `held`: words under it, and every other place read without finding a clear one;
   * or (ENG-2440) it stays on the product, for whatever reason.
   * `not_checked`: its own place, or one it might have moved to, could not be read; it stays where it was too.
   */
  status: 'no_words_read' | 'moved' | 'held' | 'not_checked'
  /** How many of the copy's words the whole-slide read missed (none: nothing was read again). */
  unread: number
  /** Every place tried, in order, the first being the logo's own; `words` as they were read there. */
  places: Array<PxRect & { result: LogoPlaceRead['result']; words?: string[] }>
  /** ENG-2440 — the product it was kept off (`fills_slide`: so large it was not). */
  product?: PxRect & { fills_slide?: true }
  ms: number
}

/** What a word and a rectangle share, of the smaller of the two (a small logo inside a headline's big word is all on it). */
function sharedWith(word: Pick<PaintedWordBox, 'x0' | 'y0' | 'x1' | 'y1'>, rect: PxRect): number {
  const across = Math.min(word.x1, rect.left + rect.width) - Math.max(word.x0, rect.left)
  const down = Math.min(word.y1, rect.top + rect.height) - Math.max(word.y0, rect.top)
  return across > 0 && down > 0 ? (across * down) / Math.min((word.x1 - word.x0) * (word.y1 - word.y0), rect.width * rect.height) : 0
}

/** The copy words a close read round the logo finds under it that the whole-slide read missed. Never throws. */
async function readUnderLogo(params: {
  png: Buffer
  canvas: { width: number; height: number }
  mark: PxRect
  minShared: number
  unread: ReadonlySet<string>
  ocr: CarouselOcrWorker | null
  stopAt: number
}): Promise<LogoPlaceRead> {
  const { mark, unread, ocr, stopAt, canvas: { width, height } } = params
  if (unread.size === 0) return { result: 'no_words_read', words: [] }
  if (!ocr) return { result: 'failed', words: [] }
  const readAround = async (around: { x: number; y: number }): Promise<PaintedWordBox[]> => {
    const left = Math.max(0, Math.floor(mark.left - around.x * width))
    const top = Math.max(0, Math.floor(mark.top - around.y * height))
    const cropWidth = Math.min(width, Math.ceil(mark.left + mark.width + around.x * width)) - left
    const cropHeight = Math.min(height, Math.ceil(mark.top + mark.height + around.y * height)) - top
    const crop = await sharp(params.png).extract({ left, top, width: cropWidth, height: cropHeight })
      .resize(cropWidth * READ_SCALE).greyscale().normalise().png().toBuffer()
    return collectPaintedWords(await ocr.recognize(crop, {}, { blocks: true }))
      .map((word) => ({ ...word, x0: left + word.x0 / READ_SCALE, x1: left + word.x1 / READ_SCALE, y0: top + word.y0 / READ_SCALE, y1: top + word.y1 / READ_SCALE }))
      .filter((word) => copyTokensOf(word.text).some((token) => unread.has(token)) && sharedWith(word, mark) >= params.minShared)
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    for (const around of READ_AROUND) {
      const leftMs = stopAt - Date.now()
      if (leftMs < READ_MIN_MS) return { result: 'no_time', words: [] }
      const timeUp = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), leftMs) })
      const found = await Promise.race([readAround(around), timeUp])
      clearTimeout(timer)
      if (!found) return { result: 'timed_out', words: [] }
      if (found.length > 0) return { result: 'words', words: found }
    }
    return { result: 'no_words_read', words: [] }
  } catch {
    return { result: 'failed', words: [] }
  } finally {
    clearTimeout(timer)
  }
}

/**
 * The logo's place, checked against the slide's own copy and (ENG-2440) the brand's product the slide shows. It stays
 * (`chosen`) unless words of the copy or the product are under it; it never moves onto the product. Left on the product, for
 * whatever reason, it is `overProduct`: the slide is held, as a logo left on words is. Then
 * every other place it may take is tried, the ones clear of every word OCR read first: it moves only to one whose reads
 * succeeded and found no word of the copy. A place that could not be read is never moved to; nor is one in the copy's own
 * block while some of the copy has been read nowhere (staging 79394878: a gold "manages moisture" neither read saw). None:
 * it stays, `overWords`; but only when every one of them was read. Where any was not, it stays and nothing is held.
 */
export async function placeLogoOffWords<T extends { mark: PxRect; stamped: StampedLogoBox }>(params: {
  /** The slide before its logo. */
  png: Buffer
  chosen: T
  /** The other places, nearest first (`stampedLogoPlaces`). */
  places: readonly StampedLogoBox[]
  overlayAt: (place: StampedLogoBox) => Promise<T | null>
  copyLines: readonly string[]
  /** Every word the whole-slide OCR read, in the slide's pixels. */
  words: readonly PaintedWordBox[]
  ocr: CarouselOcrWorker | null
  budgetMs: number
  /** ENG-2440 — where the brand's product is on the slide, in its pixels: the box the probe read round the painted product. */
  product?: PxRect | null
}): Promise<{ overlay: T; overWords: boolean; overProduct: boolean; record: LogoWordsCheck }> {
  const { png, chosen, words, copyLines, ocr } = params
  const startedAt = Date.now()
  const stopAt = startedAt + params.budgetMs
  const { width = 0, height = 0 } = await sharp(png).metadata()
  const canvas = { width, height }
  const copyTokens = new Set(copyLines.flatMap(copyTokensOf).filter((token) => token.length >= COPY_WORD_MIN_LETTERS))
  const unread = copyTokensUnread(words.map((word) => word.text), copyLines)
  const tried: LogoWordsCheck['places'] = []
  const note = (mark: PxRect, read: LogoPlaceRead) => {
    tried.push({ left: mark.left, top: mark.top, width: mark.width, height: mark.height, result: read.result, ...(read.words.length > 0 ? { words: read.words.map((word) => word.text) } : {}) })
    return read
  }
  const fillsSlide = params.product ? params.product.width * params.product.height >= PRODUCT_FILLS_SLIDE * width * height : false
  const product = params.product && !fillsSlide
    ? { x0: params.product.left, y0: params.product.top, x1: params.product.left + params.product.width, y1: params.product.top + params.product.height }
    : null
  const onProduct = (mark: PxRect) => product !== null && sharedWith(product, mark) >= PRODUCT_MIN_SHARED
  const firstOnProduct = onProduct(chosen.mark)
  // Words of the copy the whole-slide read had under its own place: on the product too, they are not read again.
  const known = words.filter((word) => copyTokensOf(word.text).some((token) => copyTokens.has(token)) && sharedWith(word, chosen.mark) >= MIN_SHARED)
  const settled = (status: LogoWordsCheck['status'], overlay: T = chosen) => {
    // Left on the product, for whatever reason, it is held (review: a record saying `not_checked` of a held slide misleads).
    const overProduct = overlay === chosen && firstOnProduct
    return {
      overlay,
      // On the product its own place is not read: words there are the ones already read, or not known.
      overWords: status === 'held' && (!firstOnProduct || known.length > 0),
      overProduct,
      record: { status: overProduct ? 'held' as const : status, unread: unread.size, places: tried, ...(params.product ? { product: { ...params.product, ...(fillsSlide ? { fills_slide: true as const } : {}) } } : {}), ms: Date.now() - startedAt },
    }
  }
  const readAt = (mark: PxRect, minShared: number) => readUnderLogo({ png, canvas, mark, minShared, unread, ocr, stopAt })

  // The copy's words found so far, and those not: a piece or a misread of one ("RECA" of "recap") is that one.
  const located = words.filter((word) => copyTokensOf(word.text).some((token) => copyTokens.has(token)))
  const unlocated = new Set([...unread].filter((token) => !words.some((word) => copyTokensOf(word.text).some((read) => !copyTokens.has(read)
    && (misreadOf(token, [read]) || (read.length >= COPY_WORD_MIN_LETTERS && (token.includes(read) || read.includes(token))))))))
  const locate = (found: readonly PaintedWordBox[]) => found.forEach((word) => {
    located.push(word)
    copyTokensOf(word.text).forEach((token) => unlocated.delete(token))
  })
  const inCopyBlock = (mark: PxRect) => located.length > 0
    && mark.left < Math.max(...located.map((word) => word.x1)) + BLOCK_MARGIN_PX
    && mark.left + mark.width > Math.min(...located.map((word) => word.x0)) - BLOCK_MARGIN_PX
    && mark.top < Math.max(...located.map((word) => word.y1)) + BLOCK_MARGIN_PX
    && mark.top + mark.height > Math.min(...located.map((word) => word.y0)) - BLOCK_MARGIN_PX

  // ENG-2440 — on the product it moves whatever words are there: its own place is not read.
  const firstRead = firstOnProduct ? { result: 'on_product' as const, words: known }
    : known.length > 0 ? { result: 'words' as const, words: known } : await readAt(chosen.mark, MIN_SHARED)
  // ENG-2376 (prod 1a264bde, Vale & Loom slide 3) — a place the stamp was already moved to (ENG-847) was picked by the same
  // whole-slide read that missed words, so it is held to what a moved-to place is: in the copy's own block while some of the
  // copy is read nowhere, it is not clear, and a clear place is looked for. The logo's own corner, the one the painter was told
  // to keep free, is not. No word was read under it, so finding none never holds the slide: it stays (`not_checked`).
  const firstUnsure = firstRead.result === 'no_words_read' && chosen.stamped.movedOffText && unlocated.size > 0 && inCopyBlock(chosen.mark)
  const first = note(chosen.mark, firstUnsure ? { result: 'unsure', words: [] } : firstRead)
  if (first.result !== 'words' && first.result !== 'on_product' && !firstUnsure) return settled(first.result === 'no_words_read' ? 'no_words_read' : 'not_checked')
  locate(first.words)

  const boxes = words.map((word) => ({ x: word.x0 / width, y: word.y0 / height, width: (word.x1 - word.x0) / width, height: (word.y1 - word.y0) / height }))
  const others = params.places.filter((place) => place.box.x !== chosen.stamped.box.x || place.box.y !== chosen.stamped.box.y)
  const free = others.filter((place) => !boxes.some((box) => carouselBoxesOverlap(place.box, box, CAROUSEL_PROTECTED_OVERLAP_TOLERANCE)))
  // Held only when every other place was really read: a read that failed or ran out of time says nothing about its place.
  let everyPlaceRead = true
  for (const place of [...free, ...others.filter((other) => !free.includes(other))]) {
    const overlay = await params.overlayAt(place)
    if (!overlay) {
      everyPlaceRead = false
      continue
    }
    // ENG-2440 — never onto the product: known without a read, and not clear.
    if (onProduct(overlay.mark)) {
      note(overlay.mark, { result: 'on_product', words: [] })
      continue
    }
    // The logo's own rectangle, not the whole slot: a word beside a narrow logo is not under it. Every word OCR read counts
    // here, not only the copy's: one may be a copy word misread.
    const under = [...new Set([...words, ...located])].filter((word) => sharedWith(word, overlay.mark) >= MIN_SHARED_MOVED)
    const read = under.length > 0 ? { result: 'words' as const, words: under } : await readAt(overlay.mark, MIN_SHARED_MOVED)
    if (read.result === 'words' && under.length === 0) locate(read.words)
    const unsure = read.result === 'no_words_read' && unlocated.size > 0 && inCopyBlock(overlay.mark)
    note(overlay.mark, unsure ? { result: 'unsure', words: [] } : read)
    if (read.result === 'no_words_read' && !unsure) return settled('moved', overlay)
    if (read.result !== 'words' && !unsure) everyPlaceRead = false
    if (read.result === 'timed_out' || read.result === 'no_time') break
  }
  return settled(everyPlaceRead && !firstUnsure ? 'held' : 'not_checked')
}
