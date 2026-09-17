import { describe, expect, it } from 'vitest'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { inspirationCatalog } from '../inspiration-catalog'

describe('inspiration catalog', () => {
  it('contains locally-rendered, accessible inspiration entries', () => {
    const ids = inspirationCatalog.map((item) => item.id)

    expect(new Set(ids).size).toBe(inspirationCatalog.length)
    for (const item of inspirationCatalog) {
      expect(item.prompt.trim()).not.toBe('')
      expect(item.alt.trim()).not.toBe('')
      expect(Number.isNaN(Date.parse(item.publishedAt))).toBe(false)
      const visualSrc = item.type === 'audio' ? item.posterSrc : item.previewSrc
      expect(visualSrc).toBeTruthy()
      expect(visualSrc).not.toMatch(/^https?:\/\//)
      if (item.type !== 'image') expect(item.posterSrc).not.toMatch(/^https?:\/\//)
    }
  })

  it('ships the approved broad creator starter pack with playable local media', () => {
    const images = inspirationCatalog.filter((item) => item.type === 'image')
    const videos = inspirationCatalog.filter((item) => item.type === 'video')
    const audio = inspirationCatalog.filter((item) => item.type === 'audio')

    expect(inspirationCatalog).toHaveLength(36)
    expect(images).toHaveLength(24)
    expect(videos).toHaveLength(6)
    expect(audio).toHaveLength(6)

    for (const item of [...images, ...videos]) {
      expect(item.placeholder).not.toBe(true)
      expect(item.previewSrc).toMatch(/^\/inspiration\/(images|videos)\/[a-z0-9-]+\.(webp|mp4)$/)
      if (item.type === 'video') {
        expect(item.posterSrc).toMatch(/^\/inspiration\/posters\/[a-z0-9-]+\.webp$/)
      }
    }

    for (const item of audio) {
      expect(item.posterSrc).toMatch(/^\/inspiration\/audio-posters\/[a-z0-9-]+\.webp$/)
      expect(item.audioSrc).toMatch(/^\/inspiration\/audio\/[a-z0-9-]+\.mp3$/)
      expect(existsSync(join(process.cwd(), 'public', item.posterSrc))).toBe(true)
      expect(existsSync(join(process.cwd(), 'public', item.audioSrc))).toBe(true)
      expect(item.durationSeconds).toBeGreaterThanOrEqual(30)
      expect(item.durationSeconds).toBeLessThanOrEqual(60)
      expect(item.promptParts.some((part) => part.type === 'timing')).toBe(true)
      expect(item.prompt).toMatch(/\[\d+\.\d+s:\d+\.\d+s\]/)
    }
    expect(audio.filter((item) => item.references.length > 0)).toHaveLength(2)
  })
})
