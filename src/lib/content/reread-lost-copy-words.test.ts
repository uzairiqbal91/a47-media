// @vitest-environment node
import sharp from 'sharp'
import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

import { closeUpReadsAs, missingAppearancesOf } from './carousel-painted-text'
import { rereadLostCopyWords } from './render-ai-reference-carousel'

/**
 * ENG-2239 — a copy word the composite's whole-slide read lost is read again close up before the paste is refused
 * (staging, 21 Nov: Design 9's "board said" in its highlight box read clearly once cropped).
 */
const box = (text: string, x0: number, y0: number) => ({ text, confidence: 90, x0, y0, x1: x0 + 160, y1: y0 + 50 })
const ocrWord = (text: string, x0: number, y0: number) => ({ text, confidence: 90, bbox: { x0, y0, x1: x0 + 160, y1: y0 + 50 } })
const read = (words: Array<ReturnType<typeof ocrWord>>) => ({ data: { blocks: [{ paragraphs: [{ lines: [{ words }] }] }] } })
/** A close-up read that lands on the word (the crop pads 0.6x the word's height, then enlarges 3x). */
const onTarget = (text: string) => ({ text, confidence: 90, bbox: { x0: 120, y0: 110, x1: 520, y1: 230 } })

describe('close-up helpers', () => {
  it('looks again only where the composite lost the word, and needs the exact word close up', () => {
    const painted = [box('WEST', 100, 300), box('West', 100, 1100)]
    // The body's "West" still reads on the composite; the headline's does not.
    const composite = [box('West', 102, 1102)]
    expect(missingAppearancesOf('west', painted, composite)).toEqual([painted[0]])
    expect(closeUpReadsAs('board', ['BOARD'])).toBe(true)
    expect(closeUpReadsAs('board', ['B0ARD'])).toBe(false)
    expect(closeUpReadsAs('board', [])).toBe(false)
  })
})

describe('rereadLostCopyWords', () => {
  /** A dark slide with white letter strokes in each clear word's box; a faded word's box is left blank (no ink contrast). */
  const slideWith = async (clear: Array<[number, number]>) => {
    const strokes = clear.flatMap(([x, y]) => Array.from({ length: 8 }, (_, i) => ({
      input: { create: { width: 8, height: 40, channels: 3 as const, background: { r: 250, g: 250, b: 250 } } },
      left: x + 10 + i * 18,
      top: y + 5,
    })))
    return sharp({ create: { width: 1080, height: 1350, channels: 3, background: { r: 20, g: 20, b: 20 } } }).composite(strokes).png().toBuffer()
  }

  it('recovers a clear word, and stops at the first that does not read close up', async () => {
    const recognize = vi.fn()
      .mockResolvedValueOnce(read([ocrWord('BOARD', 100, 900), ocrWord('SAID', 300, 900)]))
      .mockResolvedValueOnce(read([onTarget('BOARD')]))
      .mockResolvedValueOnce(read([]))
    // "board" is clear on the composite; "said" was lifted too faintly to stand out.
    const png = await slideWith([[100, 900]])
    expect(await rereadLostCopyWords({ worker: { recognize } as never, painted: png, composite: png, compositeWords: [], lost: ['board', 'said'] })).toEqual(['said'])
  })

  it('keeps a word lost when its letters are intact but the close-up does not read it, or reads it only on a neighbour', async () => {
    const png = await slideWith([[100, 900]])
    const notRead = vi.fn().mockResolvedValueOnce(read([ocrWord('BOARD', 100, 900)])).mockResolvedValueOnce(read([]))
    expect(await rereadLostCopyWords({ worker: { recognize: notRead } as never, painted: png, composite: png, compositeWords: [], lost: ['board'] })).toEqual(['board'])
    // The only "BOARD" the close-up reads sits in the padding, off the word itself (a neighbouring copy).
    const neighbour = vi.fn().mockResolvedValueOnce(read([ocrWord('BOARD', 100, 900)])).mockResolvedValueOnce(read([{ text: 'BOARD', confidence: 95, bbox: { x0: 0, y0: 0, x1: 80, y1: 40 } }]))
    expect(await rereadLostCopyWords({ worker: { recognize: neighbour } as never, painted: png, composite: png, compositeWords: [], lost: ['board'] })).toEqual(['board'])
  })

  it('uses the paint\'s own word boxes when it has them, never reading the paint again', async () => {
    const png = await slideWith([[100, 900]])
    const recognize = vi.fn().mockResolvedValue(read([onTarget('BOARD')]))
    const stillLost = await rereadLostCopyWords({ worker: { recognize } as never, painted: png, composite: png, compositeWords: [], paintedWordBoxes: [box('BOARD', 100, 900)], lost: ['board'] })
    expect(stillLost).toEqual([])
    expect(recognize).toHaveBeenCalledTimes(1)
  })

  it('refuses a ghost over a busy photo even when OCR reads it close up (ENG-2060: lifted too faintly)', async () => {
    const painted = await slideWith([[100, 900]])
    // The composite: the same letters, blended half-way into a striped (busy) photo behind them.
    const stripes = Array.from({ length: 30 }, (_, i) => ({
      input: { create: { width: 1080, height: 4, channels: 3 as const, background: i % 2 ? { r: 240, g: 240, b: 240 } : { r: 10, g: 10, b: 10 } } },
      left: 0,
      top: 880 + i * 4,
    }))
    const photo = await sharp({ create: { width: 1080, height: 1350, channels: 3, background: { r: 20, g: 20, b: 20 } } }).composite(stripes).png().toBuffer()
    const ghost = await sharp(painted).composite([{ input: await sharp(photo).ensureAlpha(0.5).png().toBuffer() }]).png().toBuffer()
    const recognize = vi.fn()
      .mockResolvedValueOnce(read([ocrWord('BOARD', 100, 900)]))
      // OCR would read it enlarged: the letters-intact check must refuse it first.
      .mockResolvedValue(read([onTarget('BOARD')]))
    expect(await rereadLostCopyWords({ worker: { recognize } as never, painted, composite: ghost, compositeWords: [], lost: ['board'] })).toEqual(['board'])
    expect(recognize).toHaveBeenCalledTimes(1)
  })

  it('never lets a clear copy elsewhere on the slide stand in for the faded one (ENG-2060\'s "West Terminal")', async () => {
    const recognize = vi.fn()
      // The paint: "West" in the headline and again in the body.
      .mockResolvedValueOnce(read([ocrWord('West', 100, 300), ocrWord('West', 100, 1100)]))
      // Never asked: the faded headline fails on contrast first, and the body's "West" still reads on the composite.
      .mockResolvedValue(read([onTarget('West')]))
    // The body's "West" is clear; the headline's was lifted too faintly.
    const png = await slideWith([[100, 1100]])
    const stillLost = await rereadLostCopyWords({ worker: { recognize } as never, painted: png, composite: png, compositeWords: [box('West', 101, 1101)], lost: ['west'] })
    expect(stillLost).toEqual(['west'])
    // Refused on the faded headline's contrast, before any close-up read.
    expect(recognize).toHaveBeenCalledTimes(1)
  })
})
