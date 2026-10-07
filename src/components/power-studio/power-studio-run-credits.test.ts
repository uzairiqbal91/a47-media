import { describe, expect, it } from 'vitest'
import { IMAGE_CREDITS_PER_IMAGE } from '@/lib/ai/ai-image-models'
import { calculateSeedance25ReservationCredits } from '@/lib/ai/seedance-2-5-pricing'
import { createDataFromCatalogEntry, findCatalogEntry } from './power-studio-catalog'
import { estimateImageRunCredits, estimateRunCredits, estimateSeedance25DraftPreviewCredits, estimateVideoRunCredits } from './power-studio-run-credits'

describe('estimateImageRunCredits', () => {
  it('matches AI Images IMAGE_CREDITS_PER_IMAGE', () => {
    const estimate = estimateImageRunCredits()
    expect(estimate.credits).toBe(IMAGE_CREDITS_PER_IMAGE)
    expect(estimate.label).toBe('1 credit')
    expect(estimate.detail).toMatch(/AI Images/)
  })

  it('prices a High-quality GPT image node at 3 credits, like AI Images (ENG-1140)', () => {
    expect(estimateImageRunCredits({ modelId: 'gpt-image-2.5-flare', options: { quality: 'high' } }).credits).toBe(3)
    expect(estimateImageRunCredits({ modelId: 'gpt-image-2.5-flare', options: { quality: 'medium' } }).credits).toBe(1)
    expect(estimateImageRunCredits({ modelId: 'seedream', options: { quality: 'high' } }).credits).toBe(1)
  })
})

describe('estimateVideoRunCredits', () => {
  it('uses Seedance 2.5 reservation for the default 480p draft', () => {
    const entry = findCatalogEntry('video-seedance-2-5')!
    const data = createDataFromCatalogEntry(entry)
    expect(data.options.resolution).toBe('480p')
    const estimate = estimateVideoRunCredits(data)
    expect(estimate?.credits).toBeGreaterThan(0)
    expect(estimate?.detail).toMatch(/Preview 480p|draft/i)
  })

  it('prices Seedance 2.5 1080p with the 1080p reservation', () => {
    const entry = findCatalogEntry('video-seedance-2-5')!
    const data = createDataFromCatalogEntry(entry)
    data.options = { ...data.options, resolution: '1080p', duration: 5 }
    const estimate = estimateVideoRunCredits(data)
    expect(estimate?.credits).toBe(calculateSeedance25ReservationCredits(5, 'without-reference-video', 0, '1080p'))
    expect(estimate?.detail).toMatch(/1080p/)
    expect(estimate?.detail).not.toMatch(/draft/i)
  })

  it('prices Seedance 2.5 720p with the reservation path', () => {
    const entry = findCatalogEntry('video-seedance-2-5')!
    const data = createDataFromCatalogEntry(entry)
    data.options = { ...data.options, resolution: '720p' }
    const estimate = estimateVideoRunCredits(data)
    expect(estimate?.credits).toBeGreaterThan(0)
    expect(estimate?.detail).toMatch(/720p/)
  })

  it('adds Seedance video-input hold when a clip is wired', () => {
    const entry = findCatalogEntry('video-seedance-2-0') ?? findCatalogEntry('video-seedance-2-5')
    if (!entry) return
    const data = createDataFromCatalogEntry(entry)
    if (!data.modelId?.startsWith('seedance-2-0')) return
    const without = estimateVideoRunCredits(data, { hasWiredVideo: false })!
    const withVid = estimateVideoRunCredits(data, { hasWiredVideo: true })!
    expect(withVid.credits).toBeGreaterThanOrEqual(without.credits)
  })

  it('prices an extend from the source clip plus the new seconds', () => {
    const entry = findCatalogEntry('video-seedance-2-5')!
    const data = createDataFromCatalogEntry(entry)
    data.options = { ...data.options, extendTask: true, duration: 5, resolution: '480p' }
    const estimate = estimateVideoRunCredits(data, { sourceSeconds: 12 })
    expect(estimate?.credits).toBe(calculateSeedance25ReservationCredits(5, 'with-reference-video', 12, '480p'))
    expect(estimate?.detail).toMatch(/12s clip/)
  })
})

describe('estimateSeedance25DraftPreviewCredits', () => {
  it('returns a 480p preview estimate only for Seedance 2.5', () => {
    const entry = findCatalogEntry('video-seedance-2-5')!
    const data = createDataFromCatalogEntry(entry)
    data.options = { ...data.options, resolution: '720p' }
    const estimate = estimateSeedance25DraftPreviewCredits(data)
    expect(estimate?.credits).toBeGreaterThan(0)
    expect(estimate?.detail).toMatch(/draft|Preview 480p/i)

    const image = findCatalogEntry('image-gpt-image-2.5-flare')!
    expect(estimateSeedance25DraftPreviewCredits(createDataFromCatalogEntry(image))).toBeNull()
  })
})

describe('estimateRunCredits', () => {
  it('returns null for prompt tools', () => {
    const entry = findCatalogEntry('tool-prompt')!
    expect(estimateRunCredits(createDataFromCatalogEntry(entry))).toBeNull()
  })
})
