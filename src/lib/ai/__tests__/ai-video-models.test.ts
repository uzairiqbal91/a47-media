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
  getDefaultOptions,
  getModelProvider,
  isValidModelId,
  type ModelId,
} from '@/lib/ai/ai-video-models'

const KLING_IDS = ['kling-3-0', 'kling-3-0-turbo', 'kling-3-0-omni'] as const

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

  it('audio defaults FALSE on every Kling entry and stays TRUE everywhere else that has the toggle', () => {
    // Pins the deliberate divergence (R3): two models in the same picker have opposite
    // audio defaults, because audio is free on Seedance and +50% on Kling.
    for (const [id, model] of Object.entries(AI_VIDEO_MODELS)) {
      const def = audioDefault(model as AnyModel)
      if (def === undefined) continue // models with no audio toggle (Gemini, HappyHorse, Wan)
      if ((KLING_IDS as readonly string[]).includes(id)) {
        expect(def, `${id} must default audio OFF`).toBe(false)
      } else {
        expect(def, `${id} audio default changed — this is a priced decision, not a style nit`).toBe(true)
      }
    }
  })

  it('offers 720p and 1080p on Kling while seedance-2-0 stays 720p-only (AE3)', () => {
    for (const id of KLING_IDS) {
      expect(AI_VIDEO_MODELS[id].options.resolution.choices).toEqual(['720p', '1080p'])
    }
    expect(AI_VIDEO_MODELS['seedance-2-0'].options.resolution.choices).toEqual(['720p'])
  })

  it('ships every Kling entry hidden, leaving the visible picker unchanged (R5)', () => {
    const visible = (Object.keys(AI_VIDEO_MODELS) as ModelId[])
      .filter(id => !('hidden' in AI_VIDEO_MODELS[id] && AI_VIDEO_MODELS[id].hidden))
    for (const id of KLING_IDS) {
      expect(AI_VIDEO_MODELS[id].hidden).toBe(true)
      expect(visible).not.toContain(id)
    }
    // The pre-Kling visible set, exactly — a Kling id appearing here is a premature un-hide.
    expect(visible).toEqual([
      'seedance-2-0',
      'gemini-omni-flash',
      'happyhorse-1.1-t2v',
      'happyhorse-1.1-i2v',
      'happyhorse-1.1-r2v',
      'wan2.7-t2v',
      'wan2.7-i2v',
      'wan2.7-r2v',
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
      expect(AI_VIDEO_MODELS[id].options.duration.max).toBe(15)
    }
  })

  it('stores the dotted wire path segment in modelId, distinct from the dashed registry key', () => {
    expect(AI_VIDEO_MODELS['kling-3-0'].modelId).toBe('kling-3.0')
    expect(AI_VIDEO_MODELS['kling-3-0-turbo'].modelId).toBe('kling-3.0-turbo')
    expect(AI_VIDEO_MODELS['kling-3-0-omni'].modelId).toBe('kling-3.0-omni')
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
