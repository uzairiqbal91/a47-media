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
  calculateVideoCreditCost,
  calculateSeedanceCreditsFromCompletionTokens,
  getDefaultOptions,
  getModelAudioDefault,
  getModelDurationBounds,
  getModelProvider,
  getModelResolutionChoices,
  getModelResolutionDefault,
  getVideoModelSelection,
  getVisibleModelGroups,
  isModelReadyForSubmission,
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
    expect(groups.map(group => group.label)).toEqual(['Seedance', 'Gemini', 'HappyHorse', 'Wan', 'Kling'])
    expect(groups.find(group => group.family === 'wan')?.models).toEqual([
      'wan2.7-t2v',
      'wan2.7-i2v',
      'wan2.7-r2v',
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
      'seedance-2-0',
      'seedance-2-0-fast',
      'seedance-2-0-mini',
      'seedance-2-5',
    ])
  })

  it('does not expose hidden variants while retaining them in the registry', () => {
    const visible = getVisibleModelGroups().flatMap(group => group.models)
    expect(visible).toContain('seedance-2-0-fast')
    expect(visible).toContain('seedance-2-0-mini')
    expect(visible).not.toContain('happyhorse-1.0-t2v')
    expect(isValidModelId('seedance-2-0-fast')).toBe(true)
  })

  it('resolves supported tuples and reverse-maps stored slugs', () => {
    expect(resolveVideoModelId('wan', '2.7', 'i2v')).toBe('wan2.7-i2v')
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
        id === 'seedance-2-0' ? ['720p', '1080p'] : ['720p'],
      )
    }
  })

  it('registers Seedance 2.5 as a ready 720p-only Seedance variant', () => {
    expect(AI_VIDEO_MODELS['seedance-2-5'].modelId).toBe('dreamina-seedance-2-5-260628')
    expect(getVideoModelSelection('seedance-2-5')).toMatchObject({
      family: 'seedance',
      version: '2.5',
      mode: 'multimodal',
    })
    expect(getModelResolutionChoices('seedance-2-5')).toEqual(['720p'])
    expect(resolveModelResolution('seedance-2-5', '720P')).toBe('720p')
    expect(resolveModelResolution('seedance-2-5', '1080p')).toBeNull()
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

  it('offers 720p and 1080p on Kling while Seedance 2.0 variants expose only verified HD output (AE3)', () => {
    for (const id of KLING_IDS) {
      expect(AI_VIDEO_MODELS[id].options.resolution.choices).toEqual(['720p', '1080p'])
    }
    expect(AI_VIDEO_MODELS['seedance-2-0'].options.resolution.choices).toEqual(['720p', '1080p'])
    expect(AI_VIDEO_MODELS['seedance-2-0-fast'].options.resolution.choices).toEqual(['720p'])
    expect(AI_VIDEO_MODELS['seedance-2-0-mini'].options.resolution.choices).toEqual(['720p'])
  })

  it('charges Seedance 2.0 Standard 1080p at two credits per output second', () => {
    expect(calculateVideoCreditCost('seedance-2-0', 4, '1080p')).toBe(8)
    expect(calculateVideoCreditCost('seedance-2-0', 15, '1080p')).toBe(30)
  })

  it('rounds a Seedance reference-video hold once per generation', () => {
    expect(calculateVideoCreditCost('seedance-2-0', 11, '720p', 15)).toBe(21)
    expect(calculateVideoCreditCost('seedance-2-0', 5, '1080p', 4)).toBe(18)
    expect(calculateVideoCreditCost('seedance-2-0-fast', 5, '720p', 4)).toBe(6)
    expect(calculateVideoCreditCost('seedance-2-0-mini', 5, '720p', 4)).toBe(5)
  })

  it('settles the measured Standard 720p smoke job at 17 whole credits', () => {
    expect(calculateSeedanceCreditsFromCompletionTokens('seedance-2-0', '720p', 454_500)).toBe(17)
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
      'seedance-2-0',
      'seedance-2-0-fast',
      'seedance-2-0-mini',
      'seedance-2-5',
      'gemini-omni-flash',
      'happyhorse-1.1-t2v',
      'happyhorse-1.1-i2v',
      'happyhorse-1.1-r2v',
      'wan2.7-t2v',
      'wan2.7-i2v',
      'wan2.7-r2v',
      'kling-3-0',
      'kling-3-0-turbo',
      'kling-3-0-omni',
      'kling-3-0-motion',
    ])
  })

  it('bills Kling identically to Seedance at the same duration and resolution (R6)', () => {
    for (const id of KLING_IDS) {
      expect(calculateVideoCreditCost(id, 5, '720p')).toBe(calculateVideoCreditCost('seedance-2-0', 5, '720p'))
      expect(calculateVideoCreditCost(id, 5, '720p')).toBe(5)
      expect(calculateVideoCreditCost(id, 5, '1080p')).toBe(10)
    }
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
    ['seedance-2-5',       { min: 4, max: 15, resDefault: '720p', audio: true }],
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
    // Wan 3.0 deliberately mirrors 2.7's bounds rather than the model's own 30s ceiling —
    // see the ENG-417 block below for why.
    ['wan3.0-t2v',         { min: 2, max: 15, resDefault: '720P', audio: undefined }],
    ['wan3.0-i2v',         { min: 2, max: 15, resDefault: '720P', audio: undefined }],
    ['wan3.0-r2v',         { min: 2, max: 10, resDefault: '720P', audio: undefined }],
    ['kling-3-0',          { min: 3, max: 15, resDefault: '720p', audio: false }],
    ['kling-3-0-turbo',    { min: 3, max: 15, resDefault: '720p', audio: undefined }], // audio always-on native, no toggle
    ['kling-3-0-omni',     { min: 3, max: 15, resDefault: '720p', audio: false }],
    ['kling-3-0-motion',   { min: 3, max: 30, resDefault: '720p', audio: true }], // audio free on MC; route pins billing to the orientation cap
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

describe('Wan 3.0 registry entries (ENG-417)', () => {
  const WAN3_IDS = ['wan3.0-t2v', 'wan3.0-i2v', 'wan3.0-r2v'] as const

  it('registers all three modes under the existing dashscope provider', () => {
    // No new provider — unlike Kling (ENG-205). This is why the migration widens only the
    // model CHECK and not the provider one, and why no SSRF/CSP entry was needed.
    for (const id of WAN3_IDS) {
      expect(isValidModelId(id)).toBe(true)
      expect(getModelProvider(id)).toBe('dashscope')
    }
  })

  it('points every mode at the SINGLE wan3.0-video wire model', () => {
    // The load-bearing divergence. Wan 3.0 is All-in-One: one wire model infers T2V/I2V/R2V
    // from the media in `input`. Every earlier DashScope entry has modelId === its registry
    // key, so submitWanJob used to send the key and nobody noticed. It now reads `modelId`.
    // If someone "normalises" these three to match their keys, DashScope 400s every request.
    for (const id of WAN3_IDS) {
      expect(AI_VIDEO_MODELS[id].modelId).toBe('wan3.0-video')
    }
    // Contrast: Wan 2.7 keeps key === modelId, so the same code path is a no-op there.
    expect(AI_VIDEO_MODELS['wan2.7-t2v'].modelId).toBe('wan2.7-t2v')
  })

  it('ships hidden, so the visible picker is unchanged until the un-hide PR', () => {
    for (const id of WAN3_IDS) {
      expect(AI_VIDEO_MODELS[id].hidden, `${id} must stay hidden until live validation`).toBe(true)
    }
    // The picker must still offer ONLY Wan 2.7 under the Wan family.
    expect(getVisibleModelGroups().find(g => g.family === 'wan')?.models)
      .toEqual(['wan2.7-t2v', 'wan2.7-i2v', 'wan2.7-r2v'])
    // And the resolver must never hand a hidden 3.0 entry back to the picker.
    expect(resolveVideoModelId('wan', '3.0', 't2v')).toBeNull()
  })

  it('caps duration at the Wan 2.7 ceilings even though the model does 30s', () => {
    // 30s is VERIFIED working (task 8e8ee1b9-7102-46d3-9541-5a92c0d3f82b returned
    // output_video_duration 30.0). It is withheld on BLAST RADIUS, not capability: at 2 cr/s
    // a 30s 1080p clip is 60 credits — an entire Starter pack ($15) on one mis-click.
    // Raising this is a product decision; margin (~60%) is unaffected either way.
    expect(getModelDurationBounds('wan3.0-t2v')).toEqual({ min: 2, max: 15 })
    expect(getModelDurationBounds('wan3.0-i2v')).toEqual({ min: 2, max: 15 })
    expect(getModelDurationBounds('wan3.0-r2v')).toEqual({ min: 2, max: 10 })
  })

  it('omits 480P despite the model supporting it', () => {
    // 480P works (both live smoke tasks ran at SR:480) but our credit rate is resolution-only
    // and integer, so 480P would bill identically to 720P at 1 cr/s — pricing a draft tier as
    // a delivery tier. Needs a rate decision before it ships.
    for (const id of WAN3_IDS) {
      expect(getModelResolutionChoices(id)).toEqual(['720P', '1080P'])
    }
  })

  it('bills identically to Wan 2.7 at the same duration and resolution', () => {
    // Provider cost is $0.10/s at 720P (same as 2.7) and $0.20/s at 1080P (vs 2.7's $0.15).
    // Both clear the 30% margin floor at the flat rate, so no per-model override is needed —
    // contrast the Seedance reference-video floor in calculateVideoCreditCost.
    for (const id of WAN3_IDS) {
      expect(calculateVideoCreditCost(id, 5, '720P')).toBe(calculateVideoCreditCost('wan2.7-t2v', 5, '720P'))
      expect(calculateVideoCreditCost(id, 5, '1080P')).toBe(calculateVideoCreditCost('wan2.7-t2v', 5, '1080P'))
    }
    expect(calculateVideoCreditCost('wan3.0-t2v', 5, '720P')).toBe(5)
    expect(calculateVideoCreditCost('wan3.0-t2v', 5, '1080P')).toBe(10)
  })

  it('keeps the mode flags that drive buildWanInput dispatch', () => {
    // buildWanInput branches on these flags, never on model-id strings — which is the only
    // reason three registry keys can share one wire model without touching the builder.
    expect(AI_VIDEO_MODELS['wan3.0-t2v'].requiresImage).toBe(false)
    expect(AI_VIDEO_MODELS['wan3.0-t2v'].requiresReferences).toBe(false)
    expect(AI_VIDEO_MODELS['wan3.0-i2v'].requiresImage).toBe(true)
    expect(AI_VIDEO_MODELS['wan3.0-r2v'].requiresReferences).toBe(true)
  })

  it('is admissible for submission — no pricing-pending gate', () => {
    // Margin is confirmed against a measured live charge, so the fail-closed readiness gate
    // is deliberately NOT set. `hidden` is the exposure lever here, not readiness.
    for (const id of WAN3_IDS) {
      expect(isModelReadyForSubmission(id)).toBe(true)
    }
  })

  it('places 3.0 under the Wan family for when it is un-hidden', () => {
    expect(getVideoModelSelection('wan3.0-t2v')).toEqual({
      family: 'wan', familyLabel: 'Wan', version: '3.0', mode: 't2v', modeLabel: 'Text to video',
    })
  })
})
