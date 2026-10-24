import { describe, expect, it } from 'vitest'
import { imageCreditsPerImage } from '@/lib/ai/ai-image-models'
import { calculateSeedance25ReservationCredits } from '@/lib/ai/seedance-2-5-pricing'
import { createDataFromCatalogEntry, findCatalogEntry } from './power-studio-catalog'
import { estimateImageRunCredits, estimateRunCredits, estimateSeedance25DraftPreviewCredits, estimateVideoRunCredits } from './power-studio-run-credits'

describe('estimateImageRunCredits', () => {
  it('matches AI Images: a Flare hold by default, in dollars (ENG-1142)', () => {
    const estimate = estimateImageRunCredits()
    expect(estimate.credits).toBe(imageCreditsPerImage('gpt-image-2.5-flare', null))
    expect(estimate.label).toBe('$0.27')
    expect(estimate.detail).toMatch(/per image/)
    expect(estimate.detail).toMatch(/exact cost/)
  })

  it('holds more for a High-quality GPT image and charges fixed models their price (ENG-1142)', () => {
    expect(estimateImageRunCredits({ modelId: 'gpt-image-2.5-flare', options: { quality: 'high' } }).credits).toBe(102)
    expect(estimateImageRunCredits({ modelId: 'gpt-image-2.5-flare', options: { quality: 'medium' } }).credits).toBe(27)
    expect(estimateImageRunCredits({ modelId: 'seedream', options: { quality: 'high' } }).credits).toBe(9)
    expect(estimateImageRunCredits({ modelId: 'seedream', options: {} }).detail).not.toMatch(/exact cost/)
  })
})

describe('Scale chart price (ENG-1191)', () => {
  it('holds 2 × the standard Sunburst medium image hold, and says the exact cost is charged', () => {
    const data = createDataFromCatalogEntry(findCatalogEntry('image-scale-chart')!)
    const estimate = estimateRunCredits(data)
    expect(imageCreditsPerImage('gpt-image-2.5-sunburst', 'medium')).toBe(27)
    expect(estimate?.credits).toBe(2 * imageCreditsPerImage('gpt-image-2.5-sunburst', 'medium'))
    expect(estimate?.label).toBe('$0.54')
    expect(estimate?.detail).toMatch(/2 takes/)
    expect(estimate?.detail).toMatch(/exact cost/)
  })

  it('prices a chart saved on Seedream Pro the same, since its run now uses Sunburst', () => {
    const data = createDataFromCatalogEntry(findCatalogEntry('image-scale-chart')!)
    expect(estimateRunCredits({ ...data, modelId: 'seedream-pro' })?.credits).toBe(54)
  })
})

describe('Character lock price (ENG-1190)', () => {
  it('holds 2 × the standard Flare medium image hold, and says the exact cost is charged', () => {
    const data = createDataFromCatalogEntry(findCatalogEntry('image-character-lock')!)
    const estimate = estimateRunCredits(data)
    expect(estimate?.credits).toBe(2 * imageCreditsPerImage('gpt-image-2.5-flare', 'medium'))
    expect(estimate?.detail).toMatch(/2 takes/)
    expect(estimate?.detail).toMatch(/exact cost/)
  })
})

describe('estimateVideoRunCredits', () => {
  it('prices MiniMax H3 at fal list × tax × 2.25, by resolution (ENG-1390)', () => {
    const entry = findCatalogEntry('video-minimax-h3-max')!
    const data = createDataFromCatalogEntry(entry)
    data.options = { ...data.options, resolution: '768p', duration: 5 }
    expect(estimateVideoRunCredits(data)?.credits).toBe(98)
    expect(estimateVideoRunCredits(data)?.label).toBe('$0.98')
    data.options = { ...data.options, resolution: '1080p', duration: 5 }
    expect(estimateVideoRunCredits(data)?.credits).toBe(195)
  })

  it('prices a Kling node with or without sound from its own toggle (ENG-1142)', () => {
    const data = createDataFromCatalogEntry(findCatalogEntry('video-kling-3-0')!)
    const silent = estimateVideoRunCredits({ ...data, options: { ...data.options, duration: 5, resolution: '720p', generateAudio: false } })
    const sound = estimateVideoRunCredits({ ...data, options: { ...data.options, duration: 5, resolution: '720p', generateAudio: true } })
    expect(silent?.credits).toBe(103)
    expect(sound?.credits).toBe(153)
    expect(sound?.label).toBe('$1.53')
  })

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

  it('shows the same 30 s clip hold the server takes for a Seedance 2.5 reference (ENG-1193)', () => {
    const data = createDataFromCatalogEntry(findCatalogEntry('video-seedance-2-5')!)
    data.options = { ...data.options, duration: 5, resolution: '720p' }
    const estimate = estimateVideoRunCredits(data, { hasWiredVideo: true })
    expect(estimate?.credits).toBe(calculateSeedance25ReservationCredits(5, 'with-reference-video', 30, '720p'))
  })

  it('holds an extend at the 30 s clip cap plus the new seconds', () => {
    const entry = findCatalogEntry('video-seedance-2-5')!
    const data = createDataFromCatalogEntry(entry)
    data.options = { ...data.options, extendTask: true, duration: 5, resolution: '480p' }
    const estimate = estimateVideoRunCredits(data, { sourceSeconds: 12 })
    expect(estimate?.credits).toBe(calculateSeedance25ReservationCredits(5, 'with-reference-video', 30, '480p'))
    expect(estimate?.detail).toMatch(/12 s clip/)
  })
})

describe('Genjutsu Light estimate (ENG-1532)', () => {
  it('quotes $2.25 for 10 seconds at 480p and refuses a clip over 15 seconds', () => {
    const data = createDataFromCatalogEntry(findCatalogEntry('video-genjutsu-light-motion-transfer')!)
    data.options = { ...data.options, resolution: '480p' }
    const priced = estimateVideoRunCredits(data, { sourceSeconds: 10 })
    expect(priced?.credits).toBe(225)
    expect(priced?.label).toBe('$2.25')
    const refused = estimateVideoRunCredits(data, { sourceSeconds: 20 })
    expect(refused?.credits).toBe(0)
    expect(refused?.label).toBe('Clip too long')
    expect(refused?.detail).toBe(
      'Clips must be 4 to 15 seconds. Trim this clip to 15 seconds or less and upload it again.',
    )
  })
})

describe('edit estimate (ENG-1155)', () => {
  it('holds an edit like any -1 job: the 30 s maximum plus the clip at its 30 s cap (ENG-1193)', () => {
    const data = createDataFromCatalogEntry(findCatalogEntry('video-seedance-2-5')!)
    data.options = { ...data.options, duration: 5, resolution: '720p' }
    const estimate = estimateVideoRunCredits(data, { hasWiredVideo: true, editing: true, sourceSeconds: 13.6 })
    expect(estimate?.credits).toBe(calculateSeedance25ReservationCredits(30, 'with-reference-video', 30, '720p'))
    expect(estimate?.detail).toMatch(/as long as your clip/)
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
