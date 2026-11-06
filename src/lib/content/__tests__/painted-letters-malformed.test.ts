/**
 * ENG-1950 — a painted letter drawn wrong (berita ks 850bb5a4: the H of "JUMLAH" and "KESALAHAN" half
 * the height of its neighbours; "pe nandu" for "pemandu") is a word-check mismatch: the slide buys its
 * one repaint, and a paint that still carries one ships flagged for review with its own reason.
 */
import { describe, expect, it } from 'vitest'

import { PAINTED_LETTERS_MALFORMED_CODE, PAINTED_TEXT_MISMATCH_CODE } from '@/lib/content/graphic-word-check'
import { paintedWordCheckReasonCodes, settlePaintedWordCheck } from '@/lib/content/render-ai-reference-carousel'

const LINE = 'Kementerian Pengangkutan menyatakan jumlah saman dan angka bagi tiga kategori kesalahan lesen itu.'
const MALFORMED = {
  status: 'mismatch' as const,
  misspelled: [LINE],
  missing: [],
  unexpectedText: [],
  cutAtEdge: [],
  malformedLetters: [LINE],
}

describe('ENG-1950 — malformed painted letters', () => {
  it('stay a mismatch when settled, even though every word was read (nothing for OCR to clear)', () => {
    const settled = settlePaintedWordCheck(MALFORMED, { ocrUnexpected: [], brandTokens: new Set(), copyLines: [LINE] })
    expect(settled.check).toMatchObject({ status: 'mismatch', misspelled: [LINE], malformedLetters: [LINE] })
  })

  it('a paint that ships with one is flagged for review with its own reason', () => {
    expect(paintedWordCheckReasonCodes(MALFORMED)).toEqual([PAINTED_TEXT_MISMATCH_CODE, PAINTED_LETTERS_MALFORMED_CODE])
  })

  it('an ordinary misspelling is not called a malformed letter', () => {
    const misspelled = { ...MALFORMED, malformedLetters: undefined }
    expect(paintedWordCheckReasonCodes(misspelled)).toEqual([PAINTED_TEXT_MISMATCH_CODE])
  })
})
