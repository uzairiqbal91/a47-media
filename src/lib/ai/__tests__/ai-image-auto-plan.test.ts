import { describe, expect, it } from 'vitest'
import {
  autoImageInputFingerprint,
  deterministicAutoImagePlan,
  eligibleAutoImageModels,
  normalizeAutoImageCandidate,
  normalizeAutoImageSubmission,
  rankAutoImageModels,
  type ImageModelAvailability,
} from '@/lib/ai/ai-image-auto-plan'
import {
  imageCreditsPerImage,
  isImageModelId,
  VALID_MODELS,
  type ImageModelId,
  type ImageModelSelection,
} from '@/lib/ai/ai-image-models'

const allAvailable: ImageModelAvailability = {
  seedream: true,
  'seedream-pro': true,
  'gpt-image-2.5-flare': true,
  'gpt-image-2.5-sunburst': true,
  'nano-banana-flash': true,
  'nano-banana-pro': true,
}

const inputs = (overrides: Partial<{ prompt: string; referenceImages: string[]; imageCount: number }> = {}) => ({
  prompt: '  A finely detailed product shot  ',
  referenceImages: [],
  imageCount: 1,
  ...overrides,
})

describe('AI image Auto plan policy', () => {
  it('keeps Auto as a UI-only selection, outside the provider model ID enum', () => {
    const selection: ImageModelSelection = 'auto'

    expect(selection).toBe('auto')
    expect(isImageModelId('auto')).toBe(false)
  })

  it('returns every registered model when the request is universally compatible', () => {
    const candidates = eligibleAutoImageModels(inputs(), allAvailable)

    expect(candidates.map(candidate => candidate.model)).toEqual([
      'gpt-image-2.5-sunburst',
      'gpt-image-2.5-flare',
      'nano-banana-pro',
      'nano-banana-flash',
      'seedream-pro',
      'seedream',
    ])
    // ENG-1138 — every model a request may choose; GPT Image 2 is retired and never planned.
    // ENG-2140 — Seedream 5.5 is a manual choice only; Auto does not plan it yet.
    expect(candidates.map(candidate => candidate.model).sort())
      .toEqual(VALID_MODELS.filter(model => model !== 'seedream-5-5').sort())
    expect(candidates.map(candidate => candidate.model)).not.toContain('gpt-image-2')
  })

  it('enforces the 14-reference input ceiling before considering model capabilities', () => {
    expect(() => eligibleAutoImageModels(inputs({
      referenceImages: Array.from({ length: 15 }, (_, index) => `https://example.test/${index}`),
    }), allAvailable)).toThrow(/14 reference images/i)
  })

  it.each([
    ['seedream', 14, true],
    ['seedream-pro', 10, false],
    ['gpt-image-2.5-flare', 10, false],
    ['nano-banana-flash', 10, false],
    ['nano-banana-pro', 14, true],
  ] satisfies [ImageModelId, number, boolean][])('respects the %s reference cap', (model, referenceCap, eligibleAtFourteen) => {
    const candidates = eligibleAutoImageModels(inputs({
      referenceImages: Array.from({ length: 14 }, (_, index) => `https://example.test/${index}`),
    }), allAvailable)

    expect(candidates.map(candidate => candidate.model).includes(model)).toBe(eligibleAtFourteen)
    expect(referenceCap).toBe(eligibleAtFourteen ? 14 : 10)
  })

  it.each([
    ['seedream', 4],
    ['seedream-pro', 4],
    ['gpt-image-2.5-flare', 1],
    ['nano-banana-flash', 1],
    ['nano-banana-pro', 1],
  ] satisfies [ImageModelId, number][])('respects the %s batch cap', (model, batchCap) => {
    const candidates = eligibleAutoImageModels(inputs({ imageCount: batchCap + 1 }), allAvailable)

    expect(candidates.map(candidate => candidate.model)).not.toContain(model)
  })

  it('excludes unavailable models without changing the deterministic priority order', () => {
    const candidates = eligibleAutoImageModels(inputs(), {
      ...allAvailable,
      seedream: false,
      'seedream-pro': false,
    })

    expect(candidates.map(candidate => candidate.model)).toEqual([
      'gpt-image-2.5-sunburst',
      'gpt-image-2.5-flare',
      'nano-banana-pro',
      'nano-banana-flash',
    ])
  })

  it.each([
    ['text_layout', 'nano-banana-pro'],
    ['reference_edit', 'seedream-pro'],
    ['precise_composition', 'gpt-image-2.5-sunburst'],
    ['product_brand', 'gpt-image-2.5-sunburst'],
    ['character_consistency', 'gpt-image-2.5-sunburst'],
    ['fast_draft', 'gpt-image-2.5-flare'],
    ['new_image', 'gpt-image-2.5-sunburst'],
  ] as const)('ranks %s requests to the best compatible model', (intent, expectedModel) => {
    expect(rankAutoImageModels(intent, inputs(), allAvailable)[0]?.model).toBe(expectedModel)
  })

  it('keeps a text-layout request on an eligible fallback when Nano Banana Pro is unavailable', () => {
    expect(rankAutoImageModels('text_layout', inputs(), {
      ...allAvailable,
      'nano-banana-pro': false,
    })[0]?.model).toBe('gpt-image-2.5-sunburst')
  })

  it('keeps an edit on Seedream Pro and a heavy reference set on Nano Banana Pro', () => {
    const refs = (count: number) => Array.from({ length: count }, (_, index) => `https://example.test/${index}`)
    expect(rankAutoImageModels('reference_edit', inputs({ referenceImages: refs(2) }), allAvailable)[0]?.model).toBe('seedream-pro')
    expect(rankAutoImageModels('product_brand', inputs({ referenceImages: refs(1) }), allAvailable)[0]?.model).toBe('seedream-pro')
    expect(rankAutoImageModels('precise_composition', inputs({ referenceImages: refs(1) }), allAvailable)[0]?.model).toBe('seedream-pro')
    expect(rankAutoImageModels('text_layout', inputs({ referenceImages: refs(12) }), allAvailable)[0]?.model).toBe('nano-banana-pro')
  })

  it('never falls back to GPT Image 2 for a new picture when GPT Image 2.5 is off', () => {
    expect(rankAutoImageModels('new_image', inputs(), {
      ...allAvailable,
      'gpt-image-2.5-flare': false,
      'gpt-image-2.5-sunburst': false,
    })[0]?.model).toBe('nano-banana-pro')
  })

  it('forces multi-image requests onto a model with batch capacity regardless of intent', () => {
    expect(rankAutoImageModels('text_layout', inputs({ imageCount: 4 }), allAvailable)[0]?.model).toBe('seedream')
  })

  it.each(['low', 'medium', 'high'] as const)('retains valid GPT Image 2.5 Flare %s quality', quality => {
    const plan = normalizeAutoImageCandidate({
      model: 'gpt-image-2.5-flare',
      aspectRatio: 'unsupported',
      quality,
      size: 'not-a-size',
      reasonCode: 'prompt_fidelity',
    }, inputs({ imageCount: 1 }))

    expect(plan).toMatchObject({
      model: 'gpt-image-2.5-flare',
      aspectRatio: '1:1',
      size: '1:1',
      quality,
      reasonCode: 'prompt_fidelity',
      reason: 'Best for precise prompt following and detailed single images.',
      // ENG-1142: usage cents held — High $1.02, Low and Medium $0.27 (settled to exact cost).
      estimatedCredits: quality === 'high' ? 102 : 27,
      source: 'ai',
    })
  })

  it('defaults invalid GPT Image 2.5 Sunburst quality to medium and Flare to low', () => {
    const sunburst = normalizeAutoImageCandidate({
      model: 'gpt-image-2.5-sunburst',
      quality: 'unsupported',
      reasonCode: 'prompt_fidelity',
    }, inputs())
    const flare = normalizeAutoImageCandidate({
      model: 'gpt-image-2.5-flare',
      quality: 'unsupported',
      reasonCode: 'fast_single_image',
    }, inputs())

    expect(sunburst.quality).toBe('medium')
    expect(flare.quality).toBe('low')
  })

  it('falls back to the first available eligible model with a stable automatic reason', () => {
    const plan = deterministicAutoImagePlan(inputs({ imageCount: 4 }), allAvailable)

    expect(plan).toMatchObject({
      model: 'seedream',
      reasonCode: 'automatic_fallback',
      reason: 'Recommended automatically.',
      imageCount: 4,
      estimatedCredits: 4 * imageCreditsPerImage('seedream', null),
      source: 'deterministic',
    })
  })

  it('normalizes a plan to the existing generation request fields', () => {
    const plan = deterministicAutoImagePlan(inputs(), allAvailable)

    expect(normalizeAutoImageSubmission(plan)).toEqual({
      model: 'gpt-image-2.5-sunburst',
      aspectRatio: '1:1',
      quality: 'medium',
      size: '1:1',
      imageCount: 1,
    })
  })

  it('preserves exact supported GPT settings for paid submission', () => {
    const plan = normalizeAutoImageCandidate({
      model: 'gpt-image-2.5-flare',
      aspectRatio: '16:9',
      quality: 'high',
      size: '16:9',
      reasonCode: 'prompt_fidelity',
    }, inputs())

    expect(normalizeAutoImageSubmission(plan)).toEqual({
      model: 'gpt-image-2.5-flare',
      aspectRatio: '16:9',
      quality: 'high',
      size: '16:9',
      imageCount: 1,
    })
  })

  it('fingerprints trimmed prompts and is sensitive to reference ordering and image count', () => {
    const baseline = autoImageInputFingerprint(inputs({
      referenceImages: ['https://example.test/a', 'https://example.test/b'],
    }))

    expect(autoImageInputFingerprint(inputs({
      prompt: 'A finely detailed product shot',
      referenceImages: ['https://example.test/a', 'https://example.test/b'],
    }))).toBe(baseline)
    expect(autoImageInputFingerprint(inputs({
      prompt: 'A different product shot',
      referenceImages: ['https://example.test/a', 'https://example.test/b'],
    }))).not.toBe(baseline)
    expect(autoImageInputFingerprint(inputs({
      referenceImages: ['https://example.test/b', 'https://example.test/a'],
    }))).not.toBe(baseline)
    expect(autoImageInputFingerprint(inputs({
      referenceImages: ['https://example.test/a', 'https://example.test/b'],
      imageCount: 2,
    }))).not.toBe(baseline)
  })
})
