/**
 * Registry contract tests for AI_VIDEO_MODELS — added with the Kling entries (ENG-205).
 *
 * The Kling rows are the first in the registry whose audio default is FALSE (audio is +50%
 * on Kling while our credit charge is resolution-only), the first whose quantity is capped
 * at 1 (5-slot provider ceiling), and the first whose modelId is a request-PATH segment
 * rather than a request-body value. These tests pin those divergences so a later "normalise
 * the registry" edit cannot silently undo a priced decision.
 */
import { describe, it, expect } from 'vitest'
import {
  AI_VIDEO_MODELS,
  PROVIDER_LABELS,
  VIDEO_MODEL_PRESENTATION,
  contentBlockedMessage,
  calculateVideoCreditCost,
  calculateSeedanceCreditsFromCompletionTokens,
  getDefaultOptions,
  getModelAudioDefault,
  getModelDurationBounds,
  getModelProvider,
  getModelResolutionChoices,
  getModelResolutionDefault,
  generationModeOptions,
  getPickerProductForModel,
  getVideoModelSelection,
  getVisibleModelGroups,
  getVisibleProviderGroups,
  isModelReadyForSubmission,
  isHiddenVideoModel,
  modelIdForPickerProduct,
  pickerSelectionLabel,
  isSeedance2,
  isValidModelId,
  normalizeModelResolution,
  resolveModelResolution,
  resolveModelImageUrl,
  resolveVideoModelId,
  validateVideoModelMediaShape,
  type ModelId,
} from '@/lib/ai/ai-video-models'

describe('model family presentation', () => {
  it('groups visible model variants under product families', () => {
    const groups = getVisibleModelGroups()
    expect(groups.map(group => group.label)).toEqual(['Seedance', 'Gemini', 'HappyHorse', 'Wan', 'Kling', 'MiniMax H3', 'Genjutsu'])
    expect(groups.find(group => group.family === 'wan')?.models).toEqual([
      'wan3.0-t2v',
      'wan3.0-i2v',
      'wan3.0-r2v',
    ])
    expect(groups.find(group => group.family === 'wan')?.variants).toEqual([
      {
        version: '3.0',
        modes: [
          { mode: 't2v', label: 'Text to video', modelId: 'wan3.0-t2v' },
          { mode: 'i2v', label: 'Image to video', modelId: 'wan3.0-i2v' },
          { mode: 'r2v', label: 'Reference to video', modelId: 'wan3.0-r2v' },
        ],
      },
    ])
    expect(groups.find(group => group.family === 'happyhorse')?.models).toEqual([
      'happyhorse-1.1-t2v',
      'happyhorse-1.1-i2v',
      'happyhorse-1.1-r2v',
    ])
    expect(groups.find(group => group.family === 'happyhorse')?.variants).toEqual([
      {
        version: '1.1',
        modes: [
          { mode: 't2v', label: 'Text to video', modelId: 'happyhorse-1.1-t2v' },
          { mode: 'i2v', label: 'Image to video', modelId: 'happyhorse-1.1-i2v' },
          { mode: 'r2v', label: 'Reference to video', modelId: 'happyhorse-1.1-r2v' },
        ],
      },
    ])
    expect(groups.find(group => group.family === 'seedance')?.models).toEqual([
      'seedance-2-5',
      'seedance-2-5-flash',
      'seedance-2-0',
    ])
  })

  it('does not expose hidden variants while retaining them in the registry', () => {
    const visible = getVisibleModelGroups().flatMap(group => group.models)
    expect(visible).not.toContain('seedance-2-0-fast')
    expect(visible).not.toContain('seedance-2-0-mini')
    expect(visible).toContain('seedance-2-5')
    expect(visible).toContain('seedance-2-0')
    expect(isHiddenVideoModel('seedance-2-0-fast')).toBe(true)
    expect(isHiddenVideoModel('seedance-2-0-mini')).toBe(true)
    expect(visible).not.toContain('happyhorse-1.0-t2v')
    expect(visible).not.toContain('wan2.7-t2v')
    expect(visible).not.toContain('wan2.7-i2v')
    expect(visible).not.toContain('wan2.7-r2v')
    expect(visible).toContain('wan3.0-t2v')
    expect(isValidModelId('wan2.7-t2v')).toBe(true)
    expect(isHiddenVideoModel('wan2.7-t2v')).toBe(true)
    expect(isHiddenVideoModel('wan3.0-t2v')).toBe(false)
    expect(isValidModelId('seedance-2-0-fast')).toBe(true)
  })

  it('resolves supported tuples and reverse-maps stored slugs', () => {
    expect(resolveVideoModelId('wan', '2.7', 'i2v')).toBeNull()
    expect(resolveVideoModelId('wan', '3.0', 'i2v')).toBe('wan3.0-i2v')
    expect(resolveVideoModelId('kling', '3.0', 'motion')).toBe('kling-3-0-motion')
    expect(resolveVideoModelId('wan', '2.7', 'motion')).toBeNull()
    expect(getVideoModelSelection('happyhorse-1.1-r2v')).toMatchObject({
      family: 'happyhorse',
      version: '1.1',
      mode: 'r2v',
    })
  })

  it('validates mode-specific generic media without changing concrete model IDs', () => {
    expect(validateVideoModelMediaShape('wan2.7-i2v', {})).toBe('An image is required for Image-to-Video')
    expect(validateVideoModelMediaShape('wan2.7-i2v', { imgUrl: 'https://example.test/image.png' })).toBeNull()
    expect(validateVideoModelMediaShape('wan2.7-r2v', { media: [] })).toBe('At least one reference is required for Reference-to-Video')
    expect(validateVideoModelMediaShape('wan2.7-r2v', { media: [{ url: 'https://example.test/ref.png' }] })).toBeNull()
    expect(validateVideoModelMediaShape('wan2.7-t2v', { imgUrl: 'https://example.test/stale.png' })).toBe('A source image is not supported for this model mode')
  })

  it('groups picker products by provider and collapses T2V/I2V/R2V', () => {
    const groups = getVisibleProviderGroups()
    expect(groups.map(group => group.provider)).toEqual(['byteplus', 'google', 'dashscope', 'kling', 'minimax', 'higgsfield'])
    expect(groups.find(group => group.provider === 'higgsfield')?.label).toBe('Genjutsu')
    expect(groups.find(group => group.provider === 'higgsfield')?.products.map(product => product.label)).toEqual([
      'Motion transfer',
      'Object swap',
      'Restyle',
      'Motion transfer Light',
      'Object swap Light',
    ])
    expect(groups.find(group => group.provider === 'byteplus')?.products.map(product => product.label)).toEqual([
      'Seedance 2.5',
      'Seedance 2.5 Flash',
      'Seedance 2.0',
    ])
    expect(groups.find(group => group.provider === 'dashscope')?.products.map(product => product.label)).toEqual([
      'HappyHorse 1.1',
      'Wan 3.0',
    ])
    expect(groups.find(group => group.provider === 'dashscope')?.products.find(product => product.label === 'Wan 3.0')?.models).toEqual([
      'wan3.0-t2v',
      'wan3.0-i2v',
      'wan3.0-r2v',
    ])
    expect(getPickerProductForModel('kling-3-0')?.label).toBe('Kling 3.0')
    expect(getPickerProductForModel('kling-3-0-motion')?.label).toBe('Kling Motion Control')
    expect(getPickerProductForModel('wan2.7-i2v')).toBeUndefined()
    expect(pickerSelectionLabel('wan3.0-i2v')).toBe('Wan 3.0')
    expect(pickerSelectionLabel('wan2.7-i2v')).toBe('Wan 2.7 I2V')
    expect(generationModeOptions('wan3.0-i2v').map(mode => mode.mode)).toEqual(['t2v', 'i2v', 'r2v'])
    expect(generationModeOptions('wan2.7-i2v')).toEqual([])
    expect(generationModeOptions('kling-3-0')).toEqual([])
    expect(generationModeOptions('kling-3-0-omni')).toEqual([])

    const visible = (Object.keys(AI_VIDEO_MODELS) as ModelId[])
      .filter(id => !('hidden' in AI_VIDEO_MODELS[id] && AI_VIDEO_MODELS[id].hidden))
    expect(groups.flatMap(group => group.products.flatMap(product => product.models))).toEqual(visible)
    expect(modelIdForPickerProduct(getPickerProductForModel('wan3.0-t2v')!, 'wan2.7-i2v')).toBe('wan3.0-i2v')
  })

  it('enforces HappyHorse 1.1 R2V’s image-only nine-reference contract', () => {
    const images = Array.from({ length: 9 }, (_, index) => ({
      type: 'image',
      url: `https://example.test/reference-${index + 1}.png`,
    }))

    expect(validateVideoModelMediaShape('happyhorse-1.1-r2v', { media: images })).toBeNull()
    expect(validateVideoModelMediaShape('happyhorse-1.1-r2v', {
      media: [...images, { type: 'image', url: 'https://example.test/reference-10.png' }],
    })).toBe('Maximum 9 reference images allowed')
    expect(validateVideoModelMediaShape('happyhorse-1.1-r2v', {
      media: [{ type: 'video', url: 'https://example.test/reference.mp4' }],
    })).toBe('HappyHorse R2V supports reference images only')
    expect(validateVideoModelMediaShape('happyhorse-1.1-r2v', {
      media: [{ type: 'audio', url: 'https://example.test/reference.mp3' }],
    })).toBe('HappyHorse R2V supports reference images only')
    expect(validateVideoModelMediaShape('happyhorse-1.1-r2v', {
      imgUrl: 'https://example.test/stale.png',
      media: images,
    })).toBe('A source image is not supported for Reference-to-Video')
  })

  it('never resolves a picker tuple to a hidden model', () => {
    // Hidden entries are declared FIRST in the registry, so a first-match-wins scan hands the
    // picker a retired model the moment a live one reuses its version string.
    const hidden = (Object.keys(AI_VIDEO_MODELS) as ModelId[])
      .filter(id => 'hidden' in AI_VIDEO_MODELS[id] && AI_VIDEO_MODELS[id].hidden)
    expect(hidden.length).toBeGreaterThan(0)

    for (const id of hidden) {
      const { family, version, mode } = getVideoModelSelection(id)
      expect(resolveVideoModelId(family, version, mode)).not.toBe(id)
    }
  })

  it('answers the imgUrl/img_url alias with ONE precedence for validation and persistence', () => {
    // The bypass this closes: the guard read the pair first-truthy-wins while the persist step
    // read it last-write-wins, so a payload carrying both had `imgUrl` ownership-checked and
    // `img_url` handed to the provider. Both callers now resolve through here, so the alias the
    // guard judges is by construction the alias that ships.
    expect(resolveModelImageUrl({ imgUrl: 'https://a.test/own.png', img_url: 'https://b.test/evil.png' }))
      .toBe('https://a.test/own.png')
    expect(resolveModelImageUrl({ img_url: 'https://b.test/only.png' })).toBe('https://b.test/only.png')
    expect(resolveModelImageUrl({ imgUrl: '', img_url: 'https://b.test/fallback.png' })).toBe('https://b.test/fallback.png')
    expect(resolveModelImageUrl({ imgUrl: 42 })).toBeUndefined()
    expect(resolveModelImageUrl({})).toBeUndefined()

    // The shape validator agrees with the resolver, rather than re-spelling the `||` itself.
    expect(validateVideoModelMediaShape('wan2.7-t2v', { img_url: 'https://b.test/stale.png' }))
      .toBe('A source image is not supported for this model mode')
    expect(validateVideoModelMediaShape('wan2.7-i2v', { img_url: 'https://b.test/src.png' })).toBeNull()
  })

  it('preserves model-aware resolution normalization', () => {
    expect(normalizeModelResolution('seedance-2-0', '1080p')).toBe('1080p')
    expect(normalizeModelResolution('kling-3-0', '1080p')).toBe('1080p')
    expect(normalizeModelResolution('wan2.7-t2v', undefined)).toBe('720P')
  })

  it('resolves supported resolution casing and rejects unsupported explicit values', () => {
    expect(resolveModelResolution('seedance-2-0-mini', '480P')).toBeNull()
    expect(resolveModelResolution('seedance-2-0-fast', '720P')).toBe('720p')
    expect(resolveModelResolution('seedance-2-0-mini', '1080p')).toBeNull()
    expect(resolveModelResolution('seedance-2-0', '1080P')).toBe('1080p')
    expect(resolveModelResolution('seedance-2-0', undefined)).toBe('720p')
  })

  it('registers every Seedance 2.0 variant with its exact provider model id', () => {
    expect(AI_VIDEO_MODELS['seedance-2-0'].modelId).toBe('dreamina-seedance-2-0-260128')
    expect(AI_VIDEO_MODELS['seedance-2-0-fast'].modelId).toBe('dreamina-seedance-2-0-fast-260128')
    expect(AI_VIDEO_MODELS['seedance-2-0-mini'].modelId).toBe('dreamina-seedance-2-0-mini-260615')
    for (const id of ['seedance-2-0', 'seedance-2-0-fast', 'seedance-2-0-mini']) {
      expect(isSeedance2(id)).toBe(true)
      expect(getModelResolutionChoices(id as ModelId)).toEqual(
        id === 'seedance-2-0' ? ['720p', '1080p', '4k'] : ['720p'],
      )
    }
  })

  it('registers Seedance 2.5 with the BytePlus resolutions 480p, 720p, and 1080p', () => {
    expect(AI_VIDEO_MODELS['seedance-2-5'].options.duration.max).toBe(30)
    expect(AI_VIDEO_MODELS['seedance-2-5'].modelId).toBe('dreamina-seedance-2-5-260628')
    expect(getVideoModelSelection('seedance-2-5')).toMatchObject({
      family: 'seedance',
      version: '2.5',
      mode: 'multimodal',
    })
    expect(getModelResolutionChoices('seedance-2-5')).toEqual(['480p', '720p', '1080p'])
    expect(getModelResolutionDefault('seedance-2-5')).toBe('480p')
    expect(resolveModelResolution('seedance-2-5', '720P')).toBe('720p')
    expect(resolveModelResolution('seedance-2-5', '1080p')).toBe('1080p')
    expect(resolveModelResolution('seedance-2-5', '480p')).toBe('480p')
    expect(resolveModelResolution('seedance-2-5', '4k')).toBeNull()
    expect(isSeedance2('seedance-2-5')).toBe(true)
    expect(isModelReadyForSubmission('seedance-2-5')).toBe(true)
    expect(getVisibleModelGroups().flatMap(group => group.models)).toContain('seedance-2-5')
  })
})

const KLING_IDS = ['kling-3-0', 'kling-3-0-turbo', 'kling-3-0-omni', 'kling-3-0-motion'] as const

type AnyModel = (typeof AI_VIDEO_MODELS)[ModelId]

const audioDefault = (m: AnyModel): boolean | undefined => {
  const opt = (m.options as Record<string, { default?: unknown }>).generateAudio
  return typeof opt?.default === 'boolean' ? opt.default : undefined
}

describe('Kling registry entries (ENG-205)', () => {
  it('registers all three Kling models under the kling provider', () => {
    for (const id of KLING_IDS) {
      expect(isValidModelId(id)).toBe(true)
      expect(getModelProvider(id)).toBe('kling')
    }
    expect(PROVIDER_LABELS.kling).toBe('Kling')
  })

  it('audio defaults FALSE on 3.0/Omni, no toggle on Turbo, TRUE everywhere else that has one', () => {
    // Pins the deliberate divergence (R3): audio is free on Seedance and +50% on Kling
    // 3.0/Omni, so those default off. Turbo has NO toggle — its API carries no audio field
    // and its single rate includes native audio, so a toggle would promise a saving that
    // does not exist.
    expect(audioDefault(AI_VIDEO_MODELS['kling-3-0-turbo'])).toBeUndefined()
    // Motion Control defaults TRUE: its rate card has a single price row (audio is free
    // there, unlike the +50% on 3.0/Omni), and 'original' is Kling's own default.
    expect(audioDefault(AI_VIDEO_MODELS['kling-3-0-motion'])).toBe(true)
    for (const [id, model] of Object.entries(AI_VIDEO_MODELS)) {
      const def = audioDefault(model as AnyModel)
      if (def === undefined) continue // models with no audio toggle (Gemini, HappyHorse, Wan, Kling Turbo)
      if (id === 'kling-3-0-motion') continue // priced-free audio, asserted above
      if ((KLING_IDS as readonly string[]).includes(id)) {
        expect(def, `${id} must default audio OFF`).toBe(false)
      } else {
        expect(def, `${id} audio default changed — this is a priced decision, not a style nit`).toBe(true)
      }
    }
  })

  it('offers 4K only on Seedance 2.0 Standard and Kling 3.0/Omni', () => {
    expect(AI_VIDEO_MODELS['kling-3-0'].options.resolution.choices).toEqual(['720p', '1080p', '4k'])
    expect(AI_VIDEO_MODELS['kling-3-0-omni'].options.resolution.choices).toEqual(['720p', '1080p', '4k'])
    expect(AI_VIDEO_MODELS['kling-3-0-turbo'].options.resolution.choices).toEqual(['720p', '1080p'])
    expect(AI_VIDEO_MODELS['kling-3-0-motion'].options.resolution.choices).toEqual(['720p', '1080p'])
    expect(AI_VIDEO_MODELS['seedance-2-0'].options.resolution.choices).toEqual(['720p', '1080p', '4k'])
    expect(AI_VIDEO_MODELS['seedance-2-0-fast'].options.resolution.choices).toEqual(['720p'])
    expect(AI_VIDEO_MODELS['seedance-2-0-mini'].options.resolution.choices).toEqual(['720p'])
    expect(AI_VIDEO_MODELS['seedance-2-5'].options.resolution.choices).toEqual(['480p', '720p', '1080p'])
    expect(resolveModelResolution('seedance-2-0', '4K')).toBe('4k')
    expect(resolveModelResolution('seedance-2-0-mini', '4k')).toBeNull()
    expect(resolveModelResolution('kling-3-0-turbo', '4k')).toBeNull()
  })

  it('charges Seedance 2.0 at its token cost + tax × 2.25, in cents (ENG-1142: 16.3¢ / 40.4¢ a second)', () => {
    expect(calculateVideoCreditCost('seedance-2-0', 5, '720p')).toBe(184)
    expect(calculateVideoCreditCost('seedance-2-0', 4, '1080p')).toBe(364)
    expect(calculateVideoCreditCost('seedance-2-0', 15, '1080p')).toBe(1363)
  })

  it('quotes a 4K Seedance 2.0 reference clip on combined seconds at the reference rate + tax (ENG-1142)', () => {
    // 5 s out + 15 s held reference = 20 s × $0.46656 ÷ ($0.1667 × 0.7) → 80, above 45 output-only.
    expect(calculateVideoCreditCost('seedance-2-0', 5, '4k', 15)).toBe(2266)
    expect(calculateVideoCreditCost('seedance-2-0', 5, '4k')).toBe(944)
  })

  it('rounds a Seedance reference-video hold once per generation', () => {
    expect(calculateVideoCreditCost('seedance-2-0', 11, '720p', 15)).toBe(587)
    expect(calculateVideoCreditCost('seedance-2-0', 5, '1080p', 4)).toBe(500)
    expect(calculateVideoCreditCost('seedance-2-0-fast', 5, '720p', 4)).toBe(156)
    expect(calculateVideoCreditCost('seedance-2-0-mini', 5, '720p', 4)).toBe(100)
  })

  it('holds WAN 3.0 reference video at the 15-second allowance and settles from provider usage', () => {
    expect(calculateVideoCreditCost('wan3.0-r2v', 5, '720P', 15)).toBe(681)
    expect(calculateVideoCreditCost('wan3.0-r2v', 5, '1080P', 15)).toBe(1361)
    expect(calculateVideoCreditCost('wan3.0-r2v', 5, '720P', 1)).toBe(205)
    expect(calculateVideoCreditCost('wan3.0-r2v', 5, '1080P', 1)).toBe(409)
  })

  it('settles the measured Standard 720p reference-video smoke job at 475 cents', () => {
    expect(calculateSeedanceCreditsFromCompletionTokens('seedance-2-0', '720p', 454_500, true)).toBe(475)
  })

  // ENG-1140: BytePlus invoice rates + ~7.9% tax, against $0.1667 a credit less a 30% margin.
  it('settles a job without a reference video at the higher no-reference rate', () => {
    // 5 s at 720p = 108,000 tokens × $7.0/M × 1.079 = $0.816 → 7 credits.
    expect(calculateSeedanceCreditsFromCompletionTokens('seedance-2-0', '720p', 108_000, false)).toBe(184)
    expect(calculateSeedanceCreditsFromCompletionTokens('seedance-2-0', '720p', 108_000, true)).toBe(113)
    expect(calculateSeedanceCreditsFromCompletionTokens('seedance-2-0', '1080p', 243_000, false)).toBe(455)
    expect(calculateSeedanceCreditsFromCompletionTokens('seedance-2-0', '1080p', 243_000, true)).toBe(278)
    expect(calculateSeedanceCreditsFromCompletionTokens('seedance-2-0', '4k', 972_000, false)).toBe(944)
    expect(calculateSeedanceCreditsFromCompletionTokens('seedance-2-0', '4k', 972_000, true)).toBe(567)
  })

  it('never settles below what BytePlus charges us, tax included, × 2.25 (ENG-1142)', () => {
    const cheapestUsdPerCredit = 1 / 225
    const cases = [
      ['seedance-2-0', '720p', 7.0], ['seedance-2-0', '1080p', 7.7], ['seedance-2-0', '4k', 4.0],
      ['seedance-2-0-fast', '720p', 5.6], ['seedance-2-0-mini', '720p', 3.5],
    ] as const
    for (const [model, resolution, usdPerMillion] of cases) {
      const tokens = 250_000
      const credits = calculateSeedanceCreditsFromCompletionTokens(model, resolution, tokens, false)!
      expect(credits * cheapestUsdPerCredit).toBeGreaterThanOrEqual(tokens * usdPerMillion * 1.079 / 1_000_000)
    }
  })

  it('does not settle Seedance 2.5 here — it has its own token pricing', () => {
    expect(calculateSeedanceCreditsFromCompletionTokens('seedance-2-5', '720p', 108_000, false)).toBeNull()
  })

  it('exposes every Kling entry, appended after the pre-Kling picker (R5)', () => {
    const visible = (Object.keys(AI_VIDEO_MODELS) as ModelId[])
      .filter(id => !('hidden' in AI_VIDEO_MODELS[id] && AI_VIDEO_MODELS[id].hidden))
    // Un-hidden after the ENG-205 operator smoke pass. `hidden` is still the ONLY exposure
    // lever (a compile-time literal, no env/DB switch), so this assertion keeps working in
    // the other direction: it pins the exact visible set, and any change to who is in the
    // picker — a re-hide, or another model riding along — has to edit this list on purpose.
    for (const id of KLING_IDS) {
      expect('hidden' in AI_VIDEO_MODELS[id]).toBe(false)
      expect(visible).toContain(id)
    }
    // The whole visible set, exactly — so no OTHER hidden model (seedance-1-5,
    // happyhorse-1.0-*) rode along on this un-hide.
    expect(visible).toEqual([
      'seedance-2-5',
      'seedance-2-5-flash',
      'seedance-2-0',
      'gemini-omni-flash',
      'happyhorse-1.1-t2v',
      'happyhorse-1.1-i2v',
      'happyhorse-1.1-r2v',
      'wan3.0-t2v',
      'wan3.0-i2v',
      'wan3.0-r2v',
      'kling-3-0',
      'kling-3-0-turbo',
      'kling-3-0-omni',
      'kling-3-0-motion',
      'minimax-h3-max',
      'minimax-h3-max-reference',
      'genjutsu-motion-transfer',
      'genjutsu-object-swap',
      'genjutsu-restyle',
      'genjutsu-light-motion-transfer',
      'genjutsu-light-object-swap',
    ])
  })

  it('bills Kling per second from the price list, with sound dearer (ENG-1142)', () => {
    for (const id of ['kling-3-0', 'kling-3-0-omni'] as const) {
      // Sound on (or unknown): 13.6¢ / 18.1¢ a second. Sound off: 9.1¢ / 12.1¢.
      expect(calculateVideoCreditCost(id, 5, '720p')).toBe(153)
      expect(calculateVideoCreditCost(id, 5, '720p', 0, true)).toBe(153)
      expect(calculateVideoCreditCost(id, 5, '720p', 0, false)).toBe(103)
      expect(calculateVideoCreditCost(id, 5, '1080p', 0, false)).toBe(137)
      expect(calculateVideoCreditCost(id, 5, '1080p')).toBe(204)
    }
    // Turbo always has sound and Motion keeps the clip's own: one row each, the flag is ignored.
    expect(calculateVideoCreditCost('kling-3-0-turbo', 5, '720p', 0, false)).toBe(137)
    expect(calculateVideoCreditCost('kling-3-0-turbo', 5, '1080p')).toBe(170)
    expect(calculateVideoCreditCost('kling-3-0-motion', 5, '720p', 0, false)).toBe(153)
    expect(calculateVideoCreditCost('kling-3-0-motion', 5, '1080p')).toBe(204)
  })

  it('charges 4K at its own rows: Seedance 2.0 by tokens, Kling 3.0/Omni at 45.4¢ a second (ENG-1142)', () => {
    expect(calculateVideoCreditCost('seedance-2-0', 5, '4k')).toBe(944)
    expect(calculateVideoCreditCost('kling-3-0', 5, '4k')).toBe(511)
    expect(calculateVideoCreditCost('kling-3-0-omni', 5, '4k', 0, false)).toBe(511)
  })

  it('defaults kling-3-0 to 5s, 720p, silent (AE1 registry half)', () => {
    expect(getDefaultOptions('kling-3-0')).toMatchObject({
      duration: 5,
      resolution: '720p',
      generateAudio: false,
      quantity: 1,
      ratio: '16:9',
    })
  })

  it('caps quantity at 1 so the route\'s `?? 2` fallback is never reached', () => {
    // The submit route derives max quantity as options.quantity?.max ?? 2. Against a
    // 5-slot provider ceiling, an omitted quantity option would silently permit 2/submit.
    for (const id of KLING_IDS) {
      expect(AI_VIDEO_MODELS[id].options.quantity.max).toBe(1)
    }
  })

  it('bounds duration 3-15 — Kling floors at 3s where DashScope floors at 2s', () => {
    for (const id of KLING_IDS) {
      expect(AI_VIDEO_MODELS[id].options.duration.min).toBe(3)
      // Motion Control's ceiling is the 30s orientation cap; the t2v/i2v family is 15
      expect(AI_VIDEO_MODELS[id].options.duration.max).toBe(id === 'kling-3-0-motion' ? 30 : 15)
    }
  })

  it('caps the prompt at 2500 — Kling rejects above 3072 and negatives fold in after validation', () => {
    for (const id of KLING_IDS) {
      expect(AI_VIDEO_MODELS[id].maxPromptChars).toBe(2500)
    }
  })

  it('stores the dotted wire path segment in modelId, distinct from the dashed registry key', () => {
    expect(AI_VIDEO_MODELS['kling-3-0'].modelId).toBe('kling-3.0')
    expect(AI_VIDEO_MODELS['kling-3-0-turbo'].modelId).toBe('kling-3.0-turbo')
    expect(AI_VIDEO_MODELS['kling-3-0-omni'].modelId).toBe('kling-3.0-omni')
    // Motion Control shares kling-3.0 as its path segment — the ENDPOINT differs
    // (/motion-control/kling-3.0), routed by the motionControl flag, not the modelId.
    expect(AI_VIDEO_MODELS['kling-3-0-motion'].modelId).toBe('kling-3.0')
    expect(AI_VIDEO_MODELS['kling-3-0-motion'].motionControl).toBe(true)
  })

  it('splits first/last-frame support 3.0/Omni yes, Turbo no — the seam-capability line', () => {
    expect(AI_VIDEO_MODELS['kling-3-0'].supportsFirstLastFrame).toBe(true)
    expect(AI_VIDEO_MODELS['kling-3-0-omni'].supportsFirstLastFrame).toBe(true)
    expect(AI_VIDEO_MODELS['kling-3-0-turbo'].supportsFirstLastFrame).toBe(false)
  })

  it('declares Omni reference images as optional-capability, not required (max 7)', () => {
    const omni = AI_VIDEO_MODELS['kling-3-0-omni']
    expect(omni.requiresReferences).toBe(false) // required refs would 400 a plain prompt
    expect(omni.supportsReferenceImages).toBe(true)
    expect(omni.maxReferenceImages).toBe(7)
  })
})

describe('registry-derived bounds match the pre-refactor route behaviour (ENG-205 U3)', () => {
  // Characterization table. Expected values are what the submit route's provider ternaries
  // produced BEFORE the registry-lookup refactor:
  //   maxDuration: google ? 10 : (seedance2 ? 15 : (byteplus ? 12 : 15))
  //   minDuration: google ? 10 : (byteplus ? 4 : 2)
  //   resolution default: google ? '720p' : (byteplus ? '720p' : '720P')
  //   audio default: literal `true` for everyone
  // Two deliberate divergences, marked below:
  //   - wan2.7-r2v max tightens 15 → 10 to match its OWN registry entry (only a non-form
  //     caller could ever have reached 11-15; the form slider caps at 10).
  //   - Kling rows are new; their audio default is false by decision R3.
  const table: Array<[ModelId, { min: number; max: number; resDefault: string; audio: boolean | undefined }]> = [
    ['seedance-1-5',       { min: 4, max: 12, resDefault: '720p', audio: true }],
    ['seedance-2-0',       { min: 4, max: 15, resDefault: '720p', audio: true }],
    ['seedance-2-0-fast',  { min: 4, max: 15, resDefault: '720p', audio: true }],
    ['seedance-2-0-mini',  { min: 4, max: 15, resDefault: '720p', audio: true }],
    ['seedance-2-5',       { min: 4, max: 30, resDefault: '480p', audio: true }],
    ['seedance-2-5-flash', { min: 4, max: 30, resDefault: '480p', audio: true }],
    ['gemini-omni-flash',  { min: 10, max: 10, resDefault: '720p', audio: undefined }],
    ['happyhorse-1.0-t2v', { min: 2, max: 15, resDefault: '720P', audio: undefined }],
    ['happyhorse-1.0-i2v', { min: 2, max: 15, resDefault: '720P', audio: undefined }],
    ['happyhorse-1.0-r2v', { min: 2, max: 15, resDefault: '720P', audio: undefined }],
    ['happyhorse-1.1-t2v', { min: 2, max: 15, resDefault: '720P', audio: undefined }],
    ['happyhorse-1.1-i2v', { min: 2, max: 15, resDefault: '720P', audio: undefined }],
    ['happyhorse-1.1-r2v', { min: 2, max: 15, resDefault: '720P', audio: undefined }],
    ['wan2.7-t2v',         { min: 2, max: 15, resDefault: '720P', audio: undefined }],
    ['wan2.7-i2v',         { min: 2, max: 15, resDefault: '720P', audio: undefined }],
    ['wan2.7-r2v',         { min: 2, max: 10, resDefault: '720P', audio: undefined }], // ← intended tightening (was 15 via fall-through)
    ['wan3.0-t2v',         { min: 2, max: 30, resDefault: '720P', audio: undefined }],
    ['wan3.0-i2v',         { min: 2, max: 30, resDefault: '720P', audio: undefined }],
    ['wan3.0-r2v',         { min: 2, max: 30, resDefault: '720P', audio: undefined }],
    ['kling-3-0',          { min: 3, max: 15, resDefault: '720p', audio: false }],
    ['kling-3-0-turbo',    { min: 3, max: 15, resDefault: '720p', audio: undefined }], // audio always-on native, no toggle
    ['kling-3-0-omni',     { min: 3, max: 15, resDefault: '720p', audio: false }],
    ['kling-3-0-motion',   { min: 3, max: 30, resDefault: '720p', audio: true }], // audio free on MC; route pins billing to the orientation cap
    ['minimax-h3-max',     { min: 2, max: 15, resDefault: '768p', audio: undefined }], // native audio always on
    ['minimax-h3-max-reference', { min: 2, max: 15, resDefault: '768p', audio: undefined }],
    ['genjutsu-motion-transfer', { min: 4, max: 30, resDefault: '720p', audio: undefined }],
    ['genjutsu-object-swap', { min: 4, max: 30, resDefault: '720p', audio: undefined }],
    ['genjutsu-restyle', { min: 4, max: 30, resDefault: '720p', audio: undefined }],
    ['genjutsu-light-motion-transfer', { min: 4, max: 15, resDefault: '720p', audio: undefined }],
    ['genjutsu-light-object-swap', { min: 4, max: 15, resDefault: '720p', audio: undefined }],
  ]

  it('covers every model in the registry — a new model must be added to this table deliberately', () => {
    expect(table.map(([id]) => id).sort()).toEqual(Object.keys(AI_VIDEO_MODELS).sort())
  })

  it.each(table)('%s resolves the pre-refactor bounds', (id, expected) => {
    expect(getModelDurationBounds(id)).toEqual({ min: expected.min, max: expected.max })
    expect(getModelResolutionDefault(id)).toBe(expected.resDefault)
    expect(getModelResolutionChoices(id)).toContain(expected.resDefault)
    expect(getModelAudioDefault(id)).toBe(expected.audio)
  })

  it('pins Gemini to a single 720p resolution choice so the route clamp reproduces the billing pin', () => {
    // The route used to hardcode `provider === 'google' ? '720p'` so a crafted
    // resolution:'1080p' could not over-charge. The registry-derived clamp reproduces
    // that only because Gemini's choices contain nothing else.
    expect(getModelResolutionChoices('gemini-omni-flash')).toEqual(['720p'])
  })
})

describe('MiniMax H3 Max registry entries (ENG-1135)', () => {
  it('registers two blocks behind one MiniMax H3 picker family', () => {
    expect(AI_VIDEO_MODELS['minimax-h3-max'].provider).toBe('minimax')
    expect(AI_VIDEO_MODELS['minimax-h3-max-reference'].provider).toBe('minimax')
    expect(PROVIDER_LABELS.minimax).toBe('MiniMax')
    expect(VIDEO_MODEL_PRESENTATION['minimax-h3-max']).toMatchObject({ family: 'minimax', familyLabel: 'MiniMax H3', version: 'H3 Max' })
    expect(VIDEO_MODEL_PRESENTATION['minimax-h3-max-reference']).toMatchObject({ family: 'minimax', version: 'H3 Max', mode: 'r2v' })
  })

  it('never names the transport vendor in a visible label', () => {
    for (const id of ['minimax-h3-max', 'minimax-h3-max-reference'] as const) {
      expect(`${AI_VIDEO_MODELS[id].label} ${AI_VIDEO_MODELS[id].description}`.toLowerCase()).not.toContain('fal')
    }
  })

  it('offers 480p, 768p and 1080p with 768p as the default and no audio toggle', () => {
    expect(getModelResolutionChoices('minimax-h3-max')).toEqual(['480p', '768p', '1080p'])
    expect(getDefaultOptions('minimax-h3-max').resolution).toBe('768p')
    expect(getModelAudioDefault('minimax-h3-max')).toBeUndefined()
  })

  it('names the model vendor, not fal, when content is blocked', () => {
    expect(contentBlockedMessage('minimax-h3-max', 'policy')).toBe("Content blocked by MiniMax's content policy: policy")
    expect(contentBlockedMessage('kling-3-0', 'policy')).toBe("Content blocked by Kling's content policy: policy")
  })
})
