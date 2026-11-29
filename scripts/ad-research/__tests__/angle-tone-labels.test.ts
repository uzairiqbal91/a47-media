import { describe, expect, it } from 'vitest'

import { AD_ANGLES, AD_TONES, adAngleToneOf } from '@/lib/ads/ad-angle-tone'
import { findAdTemplate } from '@/lib/ads/ad-templates'

import {
  ANGLE_TEMPLATE,
  ANGLE_TONE_SYSTEM_PROMPT,
  ANGLE_TONE_VERSION,
  ANGLES,
  TONES,
  angleTemplateOf,
  angleTonePrompt,
  estimateAngleToneUsd,
  hasAngleTone,
  mergeAngleTone,
  normaliseAngleTone,
} from '../angle-tone-labels.mjs'
import { matchTemplate, TEMPLATE_IDS } from '../breakdown-recipe.mjs'

const reply = {
  angle: 'how-to',
  angleConfidence: 0.92,
  angleWhy: 'Captioned steps show how to whip instant coffee.',
  tone: 'informative',
  toneConfidence: 0.8,
  toneWhy: 'Calm step captions explain each move.',
}

describe('the angle and tone lists (ENG-2008)', () => {
  it('match the app’s lists, so the filters and the labeller agree', () => {
    expect(ANGLES).toEqual([...AD_ANGLES])
    expect(TONES).toEqual([...AD_TONES])
  })

  it('are all in the prompt', () => {
    for (const a of ANGLES) expect(ANGLE_TONE_SYSTEM_PROMPT).toContain(a)
    for (const t of TONES) expect(ANGLE_TONE_SYSTEM_PROMPT).toContain(t)
  })

  it('every angle template is a plan_ad template and a recipe template', () => {
    for (const id of Object.values(ANGLE_TEMPLATE)) {
      expect(findAdTemplate(id), id).not.toBeNull()
      expect(TEMPLATE_IDS, id).toContain(id)
    }
  })
})

describe('normaliseAngleTone', () => {
  it('keeps the angle and tone with a confidence and a one-line why', () => {
    expect(normaliseAngleTone(reply)).toEqual({
      angle: { value: 'how-to', confidence: 0.92, why: 'Captioned steps show how to whip instant coffee.' },
      tone: { value: 'informative', confidence: 0.8, why: 'Calm step captions explain each move.' },
    })
  })

  it('accepts loose spelling of a listed value and clamps confidence', () => {
    const r = normaliseAngleTone({ ...reply, angle: 'Problem Solution', angleConfidence: 3, tone: 'HYPE', toneConfidence: -1 })
    expect(r.angle).toMatchObject({ value: 'problem-solution', confidence: 1 })
    expect(r.tone).toMatchObject({ value: 'hype', confidence: 0 })
  })

  it('refuses a value outside the lists, a missing confidence or a missing why, so the row is retried', () => {
    expect(() => normaliseAngleTone({ ...reply, angle: 'haul' })).toThrow(/not one of the list/)
    expect(() => normaliseAngleTone({ ...reply, tone: 'edgy' })).toThrow(/not one of the list/)
    expect(() => normaliseAngleTone({ ...reply, toneConfidence: 'high' })).toThrow(/confidence/)
    for (const missing of [null, undefined, '', true]) {
      expect(() => normaliseAngleTone({ ...reply, angleConfidence: missing }), String(missing)).toThrow(/confidence/)
    }
    expect(() => normaliseAngleTone({ ...reply, angleWhy: '  ' })).toThrow(/why/)
    expect(() => normaliseAngleTone(null)).toThrow(/no JSON/)
  })
})

describe('saving', () => {
  const meta = { analysedFrom: 'video', model: 'google/gemini-4-argon', at: '2026-11-29T00:00:00Z' }

  it('merges into labels, keeps every other label, and is versioned', () => {
    const before = { format: 'ugc-creator', isAd: false, hook: { type: 'bold-claim' } }
    const after = mergeAngleTone(before, normaliseAngleTone(reply), meta)
    expect(after).toMatchObject({ ...before, angleToneVersion: ANGLE_TONE_VERSION, angleToneModel: meta.model, angleToneFrom: 'video' })
    expect(hasAngleTone(after)).toBe(true)
    expect(hasAngleTone(before)).toBe(false)
    expect(hasAngleTone({ ...after, angleToneVersion: ANGLE_TONE_VERSION - 1 })).toBe(false)
    // The app reads what the script writes.
    expect(adAngleToneOf(after)).toEqual({
      angle: { value: 'how-to', confidence: 0.92, why: reply.angleWhy },
      tone: { value: 'informative', confidence: 0.8, why: reply.toneWhy },
    })
  })

  it('estimates video rows by seconds watched, images and text at the fixed cost', () => {
    const est = { maxSeconds: 60, usdPerSecond: 0.00025, usdPerCall: 0.006 }
    expect(estimateAngleToneUsd({ length_seconds: 18 }, { ...est, analysedFrom: 'video' })).toBeCloseTo(0.0105)
    expect(estimateAngleToneUsd({ length_seconds: 300 }, { ...est, analysedFrom: 'video' })).toBeCloseTo(0.021)
    expect(estimateAngleToneUsd({ length_seconds: 0 }, { ...est, analysedFrom: 'image' })).toBe(0.006)
  })
})

describe('angleTonePrompt', () => {
  it('gives the caption, the TikTok song and the earlier labels as facts', () => {
    const prompt = angleTonePrompt({
      source: 'tiktok_trending_post',
      advertiser: 'mo.farns',
      text: 'The only way #coffee',
      raw: { musicMeta: { musicName: 'original sound', musicAuthor: 'mo.farns' } },
      labels: { trend: 'coffee hack tutorial', hook: { description: 'A foamy mug' } },
    })
    expect(prompt).toContain('"caption": "The only way #coffee"')
    expect(prompt).toContain('"sound": "original sound by mo.farns"')
    expect(prompt).toContain('"trend": "coffee hack tutorial"')
    expect(prompt).toContain('You see the video')
  })
})

describe('the angle as a template signal in the recipe match', () => {
  // The @mo.farns coffee how-to as its saved recipe reads it: hands only, hook then demo then proof.
  // Only the fields matchTemplate reads.
  const recipe = {
    kind: 'video',
    cast: 'hands only',
    structure: { beats: [{ job: 'hook' }, { job: 'demo' }, { job: 'proof' }] },
    modelTemplate: { id: 'tutorial', confidence: 0.85, why: 'Step-by-step how-to with captioned steps.' },
  } as unknown as Parameters<typeof matchTemplate>[0]

  it('counts only when the angle is at least 0.6 sure and names one template', () => {
    expect(angleTemplateOf({ angle: { value: 'how-to', confidence: 0.9 } })).toBe('tutorial')
    expect(angleTemplateOf({ angle: { value: 'how-to', confidence: 0.5 } })).toBeNull()
    expect(angleTemplateOf({ angle: { value: 'funny', confidence: 0.9 } })).toBeNull()
    expect(angleTemplateOf(null)).toBeNull()
  })

  it('a how-to recipe matches the tutorial template above 0.6, and the angle adds to it', () => {
    const without = matchTemplate(recipe, null, null)
    const withAngle = matchTemplate(recipe, null, 'tutorial')
    expect(without.id).toBe('tutorial')
    expect(without.confidence).toBeGreaterThan(0.6)
    expect(withAngle.confidence).toBeCloseTo(without.confidence + 0.2, 2)
    expect((withAngle as unknown as { parts: { detector: number } }).parts.detector).toBe(1)
  })
})
