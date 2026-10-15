import { describe, expect, it } from 'vitest'
import { TOPAZ_MODELS, parseTopazChoice, topazFilter, topazModelsInFamily } from '@/lib/ai/topaz-models'

describe('Topaz models (ENG-1250)', () => {
  it('offers the three upscaler families, each with at least one model', () => {
    expect(topazModelsInFamily('proteus').length).toBeGreaterThan(0)
    expect(topazModelsInFamily('starlight').length).toBeGreaterThan(0)
    expect(topazModelsInFamily('astra').map(model => model.id)).toEqual(['ast-2'])
    expect(new Set(TOPAZ_MODELS.map(model => model.id)).size).toBe(TOPAZ_MODELS.length)
  })

  it('defaults a missing model to Proteus and refuses an unknown one', () => {
    expect(parseTopazChoice(undefined, undefined)).toEqual({ modelId: 'prob-4', settings: {} })
    expect(parseTopazChoice('not-a-model', {})).toBeNull()
    expect(parseTopazChoice(42, {})).toBeNull()
  })

  it('clamps settings to Topaz ranges and drops ones the model does not take', () => {
    expect(parseTopazChoice('slp-2.6', { sharpness: 9, creativity: 0.5 })).toEqual({ modelId: 'slp-2.6', settings: { sharpness: 5 } })
    expect(parseTopazChoice('slf-3', { sharpness: 3 })).toEqual({ modelId: 'slf-3', settings: {} })
    expect(parseTopazChoice('ast-2', { creativity: -1, prompt: 'x'.repeat(500) })?.settings).toEqual({ creativity: 0, prompt: 'x'.repeat(200) })
  })

  it('builds the filter Topaz expects', () => {
    expect(topazFilter({ modelId: 'prob-4', settings: {} })).toEqual({ model: 'prob-4', auto: 'Auto' })
    expect(topazFilter({ modelId: 'slp-2.6', settings: { sharpness: 2 } })).toEqual({ model: 'slp-2.6', sharpness: 2 })
  })
})
