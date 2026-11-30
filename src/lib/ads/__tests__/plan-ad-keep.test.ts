/**
 * ENG-2484 — "what to keep if we remake it" from a kept competitor-ad recipe reaches the ad planner:
 * timings are taken out, a line with a claim word is left out, and the rest goes into the prompt.
 */
import { describe, expect, it } from 'vitest'
import { AD_KEEP_TIMING, adKeepLines, planAd } from '@/lib/ads/plan-ad'
import { buildRecipe, KEEP_TIMING, planAdBrief } from '../../../../scripts/ad-research/breakdown-recipe.mjs'

const KEEP = [
  'Single continuous top-down POV shot on a clean, textured neutral surface.',
  "Timing the final tissue pull-back and product reveal to land on the exact gasp ('Oh my god!') at 8.5–9.0 seconds.",
  'Keep each step to a 2-second POV cut with 1–4 word captions so it works with sound off.',
  'Call it the #1 sneaker of the year.',
  'Show 50% off on screen.',
]

describe('adKeepLines', () => {
  it('takes timings and counts out, and leaves out a line with a claim word or another number', () => {
    const { lines, left } = adKeepLines(KEEP)
    expect(lines).toEqual([
      'single continuous top-down POV shot on a clean, textured neutral surface',
      'timing the final tissue pull-back and product reveal to land on the exact gasp Oh my god',
      'keep each step to a POV cut with captions so it works with sound off',
    ])
    expect(left).toEqual(['Call it the #1 sneaker of the year', 'Show 50% off on screen'])
  })

  it('takes five lines at most and skips empty ones', () => {
    expect(adKeepLines(['', 'a', 'b', 'c', 'd', 'e', 'f']).lines).toEqual(['a', 'b', 'c', 'd'])
    expect(adKeepLines(undefined)).toEqual({ lines: [], left: [] })
  })

  it('uses the same timing pattern as the brief builder', () => {
    expect(KEEP_TIMING.source).toBe(AD_KEEP_TIMING.source)
    expect(KEEP_TIMING.flags).toBe(AD_KEEP_TIMING.flags)
  })
})

describe('planAd with keep', () => {
  it('puts the kept lines in an ad prompt and says what was left out', () => {
    const result = planAd({ template: 'unboxing', product: 'Trail sneaker', offer: 'Free returns', keep: KEEP })
    if (!result.ok) throw new Error(result.error)
    expect(result.plan.prompt).toContain('Keep from the reference ad: single continuous top-down POV shot on a clean, textured neutral surface;')
    expect(result.plan.prompt).not.toContain('8.5')
    expect(result.plan.prompt).not.toContain('#1')
    expect(result.plan.notes.join(' ')).toContain('"Show 50% off on screen" was not kept from the reference ad')
  })

  it('also in a Reel and an image ad, and adds nothing without keep', () => {
    const reel = planAd({ mode: 'reel', template: 'unboxing', product: 'Trail sneaker', keep: [KEEP[0]] })
    if (!reel.ok) throw new Error(reel.error)
    expect(reel.plan.prompt).toContain('Keep from the reference ad: single continuous top-down POV shot')
    const image = planAd({ template: 'image', product: 'Trail sneaker', keep: [KEEP[0]] })
    if (!image.ok) throw new Error(image.error)
    expect(image.plan.prompt).toContain('Keep from the reference ad:')
    const plain = planAd({ template: 'unboxing', product: 'Trail sneaker' })
    if (!plain.ok) throw new Error(plain.error)
    expect(plain.plan.prompt).not.toContain('Keep from the reference ad')
  })
})

describe('planAdBrief with what to keep', () => {
  const recipe = buildRecipe(
    {
      cast: 'hands only',
      template: { id: 'unboxing', confidence: 0.9, why: 'A box is opened.' },
      ourVersion: { hook: 'The box opens on our sneaker', goal: 'awareness', style: 'phone-ugc' },
      structure: { hook: { startSec: 0, endSec: 2 } },
    },
    { category: 'sneakers', labels: {} },
    { kind: 'video', lengthSeconds: 10, shots: [{ n: 1, startSec: 0, endSec: 10 }] },
  )

  it('carries the lines, timings out, through the same claim filter as the other brief lines', () => {
    const { brief, removed } = planAdBrief(recipe as never, { whatToKeep: KEEP })
    expect(brief?.keep).toEqual([
      'Single continuous top-down POV shot on a clean, textured neutral surface.',
      "Timing the final tissue pull-back and product reveal to land on the exact gasp ('Oh my god!').",
      'Keep each step to a POV cut with captions so it works with sound off.',
    ])
    expect(removed.map((r: { field: string }) => r.field)).toEqual(expect.arrayContaining(['keep 4', 'keep 5']))
  })

  it('adds nothing without lines', () => {
    expect(planAdBrief(recipe as never).brief?.keep).toBeUndefined()
  })
})
