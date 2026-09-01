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
      expect(item.previewSrc).toBeTruthy()
      expect(item.previewSrc).not.toMatch(/^https?:\/\//)
      if (item.posterSrc) expect(item.posterSrc).not.toMatch(/^https?:\/\//)
    }
  })

  it('ships the approved broad creator starter pack with playable local media', () => {
    const images = inspirationCatalog.filter((item) => item.type === 'image')
    const videos = inspirationCatalog.filter((item) => item.type === 'video')

    expect(inspirationCatalog).toHaveLength(30)
    expect(images).toHaveLength(24)
    expect(videos).toHaveLength(6)

    for (const item of inspirationCatalog) {
      expect(item.placeholder).not.toBe(true)
      expect(item.previewSrc).toMatch(/^\/inspiration\/(images|videos)\/[a-z0-9-]+\.(webp|mp4)$/)
      if (item.type === 'video') {
        expect(item.posterSrc).toMatch(/^\/inspiration\/posters\/[a-z0-9-]+\.webp$/)
      }
    }
  })
})
