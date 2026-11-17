import { beforeAll, describe, expect, it, vi } from 'vitest'
import { AI_VIDEO_MODELS, type ModelId } from '@/lib/ai/ai-video-models'
import { catalogByCategory, createDataFromCatalogEntry, defaultOptionsForModel, findCatalogEntry, getPowerStudioCatalog } from './power-studio-catalog'
import { CATALOG_CARD_COPY, CATALOG_FAMILIES } from './power-studio-catalog-copy'
import { cardChipSets, catalogGroups } from './power-studio-catalog-card'

describe('Power Studio catalog cards (ENG-1147)', () => {
  // The catalog is built once, so switch on the flagged Upscale (ENG-1250), Reframe (ENG-1249)
  // and Remove background (ENG-1495) blocks before the first read.
  beforeAll(() => {
    vi.stubEnv('NEXT_PUBLIC_VIDEO_UPSCALE_ENABLED', 'true')
    vi.stubEnv('NEXT_PUBLIC_VIDEO_REFRAME_ENABLED', 'true')
    vi.stubEnv('NEXT_PUBLIC_VIDEO_SMART_CROP_ENABLED', 'true')
    vi.stubEnv('NEXT_PUBLIC_BACKGROUND_REMOVAL_ENABLED', 'true')
  })

  it('lists Upscale under Tools when video upscale is switched on', () => {
    expect(catalogByCategory('tools').find(entry => entry.id === 'tool-upscale')?.boxKind).toBe('upscale')
  })

  it('lists Smart crop and Reframe as separate Tools when both switches are on', () => {
    const tools = catalogByCategory('tools')
    expect(tools.find(entry => entry.id === 'tool-smart-crop')?.boxKind).toBe('reframe')
    expect(tools.find(entry => entry.id === 'tool-reframe')?.boxKind).toBe('reframe')
  })

  it('locks each Reframe tile to its own mode, with Luma only on AI fill', () => {
    const crop = findCatalogEntry('tool-smart-crop')!
    const reframe = findCatalogEntry('tool-reframe')!
    expect(createDataFromCatalogEntry(crop).options.reframeMode).toBe('crop_follow')
    expect(createDataFromCatalogEntry(reframe).options.reframeMode).toBe('ai_fill')
    expect(crop.provider).toBeUndefined()
    expect(reframe.provider).toBe('Luma')
  })

  it('lists Remove background under Tools when it is switched on, starting as the photo kind', () => {
    expect(catalogByCategory('tools').find(entry => entry.id === 'tool-remove-background')?.boxKind).toBe('removeBgImage')
  })

  // Ken's guard: no block ships without its card.
  it('gives every catalog tile a hint and a sentence', () => {
    const missing = getPowerStudioCatalog().filter(entry => !entry.card?.hint.trim() || !entry.card?.sentence.trim())
    expect(missing.map(entry => entry.id)).toEqual([])
  })

  it('has no copy for tiles that are not on the list', () => {
    const ids = new Set(getPowerStudioCatalog().map(entry => entry.id))
    expect(Object.keys(CATALOG_CARD_COPY).filter(id => !ids.has(id))).toEqual([])
  })

  it('puts every image and video model in exactly one family', () => {
    const counts = new Map<string, number>()
    for (const family of CATALOG_FAMILIES) {
      for (const id of family.members) counts.set(id, (counts.get(id) ?? 0) + 1)
    }
    for (const category of ['image', 'video'] as const) {
      // "Keep it consistent" blocks (ENG-1191) have their own section above the families.
      for (const entry of catalogByCategory(category).filter(entry => entry.group !== 'consistent')) {
        expect(counts.get(entry.id), entry.id).toBe(1)
      }
    }
  })

  it('groups the video list into families, in order', () => {
    const groups = catalogGroups('video', catalogByCategory('video'))
    expect(groups.map(group => group.family?.name ?? group.entries[0].title)).toEqual([
      'Seedance 2.5',
      'Kling 3.0',
      'MiniMax H3',
      'Wan and HappyHorse',
      'Gemini Omni Flash',
      'Edit your clip',
    ])
    expect(groups[0].entries.map(entry => entry.title)).toEqual(['Seedance 2.5', 'Seedance 2.5 Reference', 'Seedance 2.5 Flash', 'Seedance 2.5 Flash Reference'])
  })

  it('still lists a model that no family names yet', () => {
    const orphan = { ...catalogByCategory('video')[0], id: 'video-new-model', title: 'New model' }
    const groups = catalogGroups('video', [...catalogByCategory('video'), orphan])
    expect(groups.at(-1)?.entries[0].id).toBe('video-new-model')
  })

  it('reads Resolution chips and the starting value from the model, so they match the block', () => {
    for (const entry of catalogByCategory('video')) {
      const modelId = entry.modelId as ModelId
      const choices = (AI_VIDEO_MODELS[modelId].options as { resolution?: { choices?: readonly string[] } }).resolution?.choices ?? []
      const resolution = cardChipSets(entry).find(set => set.label === 'Resolution')
      if (choices.length > 1) {
        expect(resolution?.chips, entry.id).toHaveLength(choices.length)
        expect(resolution?.start, entry.id).toBeTruthy()
      } else {
        expect(resolution, entry.id).toBeUndefined()
      }
    }
    const seedance = cardChipSets(findCatalogEntry('video-seedance-2-5')!)
    expect(seedance.find(set => set.label === 'Resolution')).toEqual({
      label: 'Resolution',
      chips: ['480p draft', '720p', '1080p'],
      start: '480p draft',
    })
    expect(defaultOptionsForModel('seedance-2-5').resolution).toBe('480p')
    expect(cardChipSets(findCatalogEntry('video-kling-3-0')!).find(set => set.label === 'Resolution')?.chips).toEqual([
      '720p',
      '1080p',
      '4K',
    ])
  })

  it('shows a fixed Length range, except where the length follows the clip', () => {
    expect(cardChipSets(findCatalogEntry('video-seedance-2-5')!).find(set => set.label === 'Length')?.chips).toEqual(['4–30 s'])
    expect(cardChipSets(findCatalogEntry('video-genjutsu-restyle')!).some(set => set.label === 'Length')).toBe(false)
    expect(cardChipSets(findCatalogEntry('video-kling-3-0-motion')!).some(set => set.label === 'Length')).toBe(false)
    // Gemini always runs about 10 s, so there is no range to show.
    expect(cardChipSets(findCatalogEntry('video-gemini-omni-flash')!).some(set => set.label === 'Length')).toBe(false)
  })

  it('starts every chip set on one of its own chips', () => {
    for (const entry of getPowerStudioCatalog()) {
      for (const set of cardChipSets(entry)) {
        if (set.start) expect(set.chips, `${entry.id} ${set.label}`).toContain(set.start)
      }
    }
  })
})
