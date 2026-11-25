// @vitest-environment node
import sharp from 'sharp'
import { describe, expect, it, vi } from 'vitest'
import { copyTokensUnread, type PaintedWordBox } from '@/lib/content/carousel-painted-text'
import { copyWordsUnderLogo } from '@/lib/content/logo-over-words'
import type { CarouselOcrWorker } from '@/lib/content/eval/carousel-reference-analysis'

const COPY = ['Laces made from recycled polyester', 'Every detail matters on a city walk.']
const word = (text: string, x0: number, y0: number, x1: number, y1: number): PaintedWordBox => ({ text, confidence: 92, x0, y0, x1, y1 })
/** Every copy word but "made", far from the logo. */
const READ = COPY.join(' ').split(' ').filter((text) => text !== 'made').map((text, index) => word(text, 100 + (index % 4) * 220, 700 + Math.floor(index / 4) * 60, 300 + (index % 4) * 220, 740 + Math.floor(index / 4) * 60))
const MARK = { left: 430, top: 80, width: 150, height: 150 }
const png = () => sharp({ create: { width: 1080, height: 1350, channels: 3, background: '#fff' } }).png().toBuffer()
const recognition = (words: Array<{ text: string; confidence?: number; bbox: { x0: number; y0: number; x1: number; y1: number } }>) => ({
  data: { blocks: [{ confidence: 90, paragraphs: [{ confidence: 90, text: '', bbox: { x0: 0, y0: 0, x1: 1, y1: 1 }, lines: [{ text: '', words: words.map((entry) => ({ confidence: 92, ...entry })) }] }] }] },
})
/** "made" in the close read's own pixels: it lies over the logo on the slide (x 440–560, y 100–160). */
const made = (text = 'made', confidence = 92) => {
  const left = Math.floor(MARK.left - 0.12 * 1080)
  const top = Math.floor(MARK.top - 0.03 * 1350)
  return { text, confidence, bbox: { x0: (440 - left) * 2, y0: (100 - top) * 2, x1: (560 - left) * 2, y1: (160 - top) * 2 } }
}
const ocrOf = (...reads: unknown[]) => {
  const recognize = vi.fn()
  for (const read of reads) recognize.mockResolvedValueOnce(read)
  recognize.mockResolvedValue(recognition([]))
  return { recognize } as unknown as CarouselOcrWorker & { recognize: ReturnType<typeof vi.fn> }
}

describe('ENG-2376 — the copy words under the logo', () => {
  it('finds a copy word the whole-slide read missed, at its place on the slide', async () => {
    const [box, ...more] = await copyWordsUnderLogo({ png: await png(), mark: MARK, copyLines: COPY, words: READ, ocr: ocrOf(recognition([made()])) })
    expect(more).toEqual([])
    expect(box.x * 1080).toBeCloseTo(440, 1)
    expect(box.y * 1350).toBeCloseTo(100, 1)
    expect(box.width * 1080).toBeCloseTo(120, 1)
  })

  it('a word of the copy it already read elsewhere, a word that is not the copy, a piece of one or a faint read is nothing', async () => {
    for (const read of [made('recycled'), made('Bakery'), made('mad'), made('made', 30), made('on')]) {
      expect(await copyWordsUnderLogo({ png: await png(), mark: MARK, copyLines: COPY, words: READ, ocr: ocrOf(recognition([read]), recognition([])) }), read.text).toEqual([])
    }
  })

  it('a missing word beside the logo, or only touched by it, is not under it', async () => {
    const touched = made()
    touched.bbox = { ...touched.bbox, x0: touched.bbox.x0 - 280, x1: touched.bbox.x0 + 4 }
    expect(await copyWordsUnderLogo({ png: await png(), mark: MARK, copyLines: COPY, words: READ, ocr: ocrOf(recognition([touched]), recognition([])) })).toEqual([])
  })

  it('reads nothing again when every copy word was read', async () => {
    const ocr = ocrOf()
    expect(await copyWordsUnderLogo({ png: await png(), mark: MARK, copyLines: COPY, words: [...READ, word('made', 100, 1000, 300, 1040)], ocr })).toEqual([])
    expect(ocr.recognize).not.toHaveBeenCalled()
  })

  it('a copy word it read under the logo counts with no second read', async () => {
    const found = await copyWordsUnderLogo({ png: await png(), mark: MARK, copyLines: COPY, words: [...READ, word('made', 440, 100, 560, 160)], ocr: null })
    expect(found).toHaveLength(1)
  })

  it('an OCR that fails, or takes too long, is none: the logo stays where it was', async () => {
    const failing = { recognize: async () => { throw new Error('gone') } } as unknown as CarouselOcrWorker
    const stuck = { recognize: () => new Promise(() => undefined) } as unknown as CarouselOcrWorker
    expect(await copyWordsUnderLogo({ png: await png(), mark: MARK, copyLines: COPY, words: READ, ocr: failing })).toEqual([])
    expect(await copyWordsUnderLogo({ png: await png(), mark: MARK, copyLines: COPY, words: READ, ocr: stuck, timeoutMs: 20 })).toEqual([])
  })

  it('copyTokensUnread counts each time the copy says a word, and leaves short words out', () => {
    expect([...copyTokensUnread(['Laces', 'from', 'the', 'laces'], ['Laces made from the', 'laces, the pair, on a'])]).toEqual(['made', 'the', 'pair'])
  })
})
