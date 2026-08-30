import { describe, expect, it } from 'vitest'
import { inspirationCatalog } from '../inspiration-catalog'

describe('inspiration catalog', () => {
  it('contains locally-rendered, accessible inspiration entries', () => {
    const ids = inspirationCatalog.map((item) => item.id)

    expect(new Set(ids).size).toBe(inspirationCatalog.length)
    for (const item of inspirationCatalog) {
      expect(item.prompt.trim()).not.toBe('')
      expect(item.alt.trim()).not.toBe('')
      expect(Number.isNaN(Date.parse(item.publishedAt))).toBe(false)
      expect(item.previewSrc || item.placeholder).toBe(true)
      if (item.previewSrc) expect(item.previewSrc).not.toMatch(/^https?:\/\//)
      if (item.posterSrc) expect(item.posterSrc).not.toMatch(/^https?:\/\//)
    }
  })
})
