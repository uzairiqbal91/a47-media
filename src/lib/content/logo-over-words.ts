/**
 * ENG-2376 (prod 0265594e, Everflask slides 3 and 5) — the slide's own words under its stamped logo.
 *
 * The stamp already moves off every word the whole-slide OCR read (ENG-847). But that read misses words (staging, 60 days:
 * 509 of 814 stamped slides have at least one copy word unread), and when every corner holds words the stamp stays on
 * them and nothing says so. So where the logo is about to go is read once more, enlarged, by the same OCR: no model, no
 * paint. Only a word of the slide's copy counts, so a texture read as letters never moves a logo.
 */
import sharp from 'sharp'
import { collectPaintedWords, copyTokensOf, copyTokensUnread, COPY_WORD_MIN_LETTERS, type PaintedWordBox } from '@/lib/content/carousel-painted-text'
import type { NormalizedBox } from '@/lib/content/carousel-photo-window-geometry'
import type { CarouselOcrWorker } from '@/lib/content/eval/carousel-reference-analysis'

/** The logo sits on words of the slide's copy and no corner was free. Holds an unattended publish for a person. */
export const LOGO_OVER_WORDS_CODE = 'logo_over_words'

/** A word is under the logo when the logo covers at least this much of it: OCR boxes wobble, and a touch hides nothing. */
const COVERED_SHARE = 0.1
const READ_SCALE = 2
/**
 * How much round the logo is read (shares of the slide): close first (~0.3 s), then wider (~0.8 s) for a large word the close
 * crop cut. Measured on 54 painted slides, six positions each: in 17 a headline word the whole-slide read had missed was
 * under the logo. These two crops together find all 17 (13 and 14 alone), and no picture was ever read as a copy word.
 */
const READ_AROUND = [{ x: 0.12, y: 0.03 }, { x: 0.35, y: 0.08 }] as const
/** The OCR worker is shared, so a slide of a busy deck stops waiting here. */
const READ_TIMEOUT_MS = 10_000

interface PxRect { left: number; top: number; width: number; height: number }

/** The share of a word that a rectangle covers. */
function coveredShare(word: Pick<PaintedWordBox, 'x0' | 'y0' | 'x1' | 'y1'>, rect: PxRect): number {
  const across = Math.min(word.x1, rect.left + rect.width) - Math.max(word.x0, rect.left)
  const down = Math.min(word.y1, rect.top + rect.height) - Math.max(word.y0, rect.top)
  return across > 0 && down > 0 ? (across * down) / ((word.x1 - word.x0) * (word.y1 - word.y0)) : 0
}

/**
 * The words of the slide's copy that the logo, drawn at `mark`, covers (normalized boxes): those the whole-slide OCR read
 * there, and those it never read that a closer read round the logo finds. Never throws; nothing read is none.
 */
export async function copyWordsUnderLogo(params: {
  /** The slide before its logo. */
  png: Buffer
  mark: PxRect
  copyLines: readonly string[]
  /** Every word the whole-slide OCR read, in the slide's pixels. */
  words: readonly PaintedWordBox[]
  ocr: CarouselOcrWorker | null
  timeoutMs?: number
}): Promise<NormalizedBox[]> {
  const { mark, copyLines, words } = params
  const { width = 0, height = 0 } = await sharp(params.png).metadata()
  if (!width || !height) return []
  const under = (word: PaintedWordBox, tokens: ReadonlySet<string>) =>
    copyTokensOf(word.text).some((token) => tokens.has(token)) && coveredShare(word, mark) >= COVERED_SHARE
  const boxOf = (word: PaintedWordBox): NormalizedBox => ({
    x: word.x0 / width, y: word.y0 / height, width: (word.x1 - word.x0) / width, height: (word.y1 - word.y0) / height,
  })
  const copyTokens = new Set(copyLines.flatMap(copyTokensOf).filter((token) => token.length >= COPY_WORD_MIN_LETTERS))
  const known = words.filter((word) => under(word, copyTokens)).map(boxOf)
  const unread = copyTokensUnread(words.map((word) => word.text), copyLines)
  if (!params.ocr || unread.size === 0) return known
  const ocr = params.ocr
  const readAround = async (around: { x: number; y: number }): Promise<PaintedWordBox[]> => {
    const left = Math.max(0, Math.floor(mark.left - around.x * width))
    const top = Math.max(0, Math.floor(mark.top - around.y * height))
    const cropWidth = Math.min(width, Math.ceil(mark.left + mark.width + around.x * width)) - left
    const cropHeight = Math.min(height, Math.ceil(mark.top + mark.height + around.y * height)) - top
    const crop = await sharp(params.png).extract({ left, top, width: cropWidth, height: cropHeight })
      .resize(cropWidth * READ_SCALE).greyscale().normalise().png().toBuffer()
    return collectPaintedWords(await ocr.recognize(crop, {}, { blocks: true }))
      .map((word) => ({ ...word, x0: left + word.x0 / READ_SCALE, x1: left + word.x1 / READ_SCALE, y0: top + word.y0 / READ_SCALE, y1: top + word.y1 / READ_SCALE }))
      .filter((word) => under(word, unread))
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  let late = false
  const timeUp = new Promise<PaintedWordBox[]>((resolve) => {
    timer = setTimeout(() => { late = true; resolve([]) }, params.timeoutMs ?? READ_TIMEOUT_MS)
  })
  try {
    for (const around of READ_AROUND) {
      const found = await Promise.race([readAround(around), timeUp])
      if (found.length > 0) return [...known, ...found.map(boxOf)]
      if (late) break
    }
    return known
  } catch {
    return known
  } finally {
    clearTimeout(timer)
  }
}
