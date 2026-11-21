// @vitest-environment node
import sharp from 'sharp'
import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

import { closeUpReadsAs, paintedWordsCarrying } from './carousel-painted-text'
import { rereadLostCopyWords } from './render-ai-reference-carousel'

/**
 * ENG-2239 — a copy word the composite's whole-slide read lost is read again close up before the paste is refused
 * (staging, 21 Nov: Design 9's "board said" in its highlight box read clearly once cropped).
 */
const word = (text: string, x0: number, y0: number) => ({ text, confidence: 90, bbox: { x0, y0, x1: x0 + 160, y1: y0 + 50 } })
const read = (words: Array<ReturnType<typeof word>>) => ({ data: { blocks: [{ paragraphs: [{ lines: [{ words }] }] }] } })

describe('close-up helpers', () => {
  it('finds where the paint had a word, and accepts a one-letter misread close up', () => {
    const words = [{ text: 'BOARD', confidence: 90, x0: 10, y0: 10, x1: 100, y1: 40 }, { text: 'SAID', confidence: 90, x0: 110, y0: 10, x1: 180, y1: 40 }]
    expect(paintedWordsCarrying(words as never, 'board')).toHaveLength(1)
    expect(closeUpReadsAs('board', ['BOARD'])).toBe(true)
    expect(closeUpReadsAs('board', ['B0ARD'])).toBe(true)
    expect(closeUpReadsAs('board', [])).toBe(false)
  })
})

describe('rereadLostCopyWords', () => {
  it('keeps a word lost only when its close-up does not read either', async () => {
    const composite = await sharp({ create: { width: 1080, height: 1350, channels: 3, background: { r: 20, g: 20, b: 20 } } }).png().toBuffer()
    const recognize = vi.fn()
      // The paint, read whole: where the words were.
      .mockResolvedValueOnce(read([word('BOARD', 100, 900), word('SAID', 300, 900)]))
      // Close-ups: "board" reads clearly; "said" is faded and reads as nothing.
      .mockResolvedValueOnce(read([word('BOARD', 20, 20)]))
      .mockResolvedValueOnce(read([]))
    const stillLost = await rereadLostCopyWords({ worker: { recognize } as never, painted: composite, composite, lost: ['board', 'said'] })
    expect(stillLost).toEqual(['said'])
    expect(recognize).toHaveBeenCalledTimes(3)
  })
})
