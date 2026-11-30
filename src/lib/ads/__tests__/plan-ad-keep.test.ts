/**
 * ENG-2484 — "what to keep if we remake it" from a kept competitor-ad recipe reaches the ad planner:
 * timings are taken out; a line with a claim word, about on-screen text, asking for one unbroken shot,
 * naming the competitor, or putting a person in a plan with none is left out; the rest goes into the
 * prompt, as many as fit its limit. Only lines a person kept reach the brief.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

import { AD_KEEP_TIMING, adKeepLines, planAd } from '@/lib/ads/plan-ad'
import { approvedBrief } from '@/lib/ads/ad-library-recipe-data'
import type { RecipeReview } from '@/lib/ads/ad-library-recipe-review'
import { buildRecipe, KEEP_TIMING, planAdBrief } from '../../../../scripts/ad-research/breakdown-recipe.mjs'

const KEEP = [
  'Start with a quick POV unboxing shot showing the product in hand before cutting to the reveal.',
  "Time the final tissue pull-back and product reveal to land on the exact gasp ('Oh my god!') at 8.5s–9s.",
  'Pull back at 0:08 to show the whole box.',
  'Keep each step to a 2-second POV cut with 1–4 word captions so it works with sound off.',
  'Single continuous top-down POV shot on a clean, textured neutral surface.',
  'Call it the #1 sneaker of the year.',
  'Hold the product right next to the creator’s face.',
]

describe('adKeepLines', () => {
  it('takes timings out and leaves out claim, text, one-take and (with no people) person lines, saying why', () => {
    const { lines, left } = adKeepLines(KEEP, 'hands only')
    expect(lines).toEqual([
      'start with a quick POV unboxing shot showing the product in hand before cutting to the reveal',
      'time the final tissue pull-back and product reveal to land on the exact gasp Oh my god',
      'pull back to show the whole box',
    ])
    expect(left.map((l) => l.why)).toEqual([
      'it is about on-screen text, which the plan adds after the render',
      'it asks for one unbroken shot, and the plan has its own cuts',
      'it has a number or a claim word',
      'it puts a person on screen, and this plan shows only hands',
    ])
  })

  it('leaves out lines about sound: the brand\'s music settings decide it (ENG-2484 follow-up)', () => {
    const { lines, left } = adKeepLines(['Use raw, music-free audio with tight jump cuts between sentences.', 'Hold the product close to the lens.', 'Keep the problem-then-solution beats.'])
    // A story beat is structure, not sound: it stays.
    expect(lines).toEqual(['hold the product close to the lens', 'keep the problem-then-solution beats'])
    expect(left).toEqual([{ line: 'Use raw, music-free audio with tight jump cuts between sentences', why: "it is about the sound, which the brand's music settings decide" }])
  })

  it('keeps a person line when the plan has people, and counts the 5-line cap after filtering', () => {
    expect(adKeepLines([KEEP[6]], 'one person').lines).toHaveLength(1)
    const many = ['#1 a', '#1 b', 'one', 'two', 'three', 'four', 'five', 'six']
    expect(adKeepLines(many).lines).toEqual(['one', 'two', 'three', 'four', 'five'])
    expect(adKeepLines(undefined)).toEqual({ lines: [], left: [] })
  })

  it('uses the same timing pattern as the brief builder', () => {
    expect(KEEP_TIMING.source).toBe(AD_KEEP_TIMING.source)
    expect(KEEP_TIMING.flags).toBe(AD_KEEP_TIMING.flags)
  })
})

describe('planAd with keep', () => {
  it('puts the kept lines in an ad prompt, with notes for the ones left out', () => {
    const result = planAd({ template: 'unboxing', product: 'Trail sneaker', offer: 'Free returns', keep: KEEP })
    if (!result.ok) throw new Error(result.error)
    expect(result.plan.prompt).toContain('Keep from the reference ad: start with a quick POV unboxing shot')
    expect(result.plan.prompt).not.toMatch(/8\.5|0:08|#1|captions so it works/)
    expect(result.plan.notes.join(' ')).toContain('"Call it the #1 sneaker of the year" was not kept from the reference ad: it has a number or a claim word.')
  })

  it('also in a Reel and an image ad, and adds nothing without keep', () => {
    const reel = planAd({ mode: 'reel', template: 'unboxing', product: 'Trail sneaker', keep: [KEEP[0]] })
    if (!reel.ok) throw new Error(reel.error)
    expect(reel.plan.prompt).toContain('Keep from the reference ad: start with a quick POV unboxing shot')
    const image = planAd({ template: 'image', product: 'Trail sneaker', keep: [KEEP[0]] })
    if (!image.ok) throw new Error(image.error)
    expect(image.plan.prompt).toContain('Keep from the reference ad:')
    const plain = planAd({ template: 'unboxing', product: 'Trail sneaker' })
    if (!plain.ok) throw new Error(plain.error)
    expect(plain.plan.prompt).not.toContain('Keep from the reference ad')
  })

  it('never takes the prompt past its 5,000-character limit', () => {
    const line = 'Keep the slow warm handheld pan across the product on a linen cloth, then the soft window light and the gentle linen folds. '
    const long = Array.from({ length: 5 }, () => line.repeat(2).slice(0, 199))
    const result = planAd({ template: 'talking-head', product: 'Trail sneaker', durationSec: 30, problem: 'Wet feet on the commute', keep: long })
    if (!result.ok) throw new Error(result.error)
    expect(result.plan.prompt.length).toBeLessThanOrEqual(5000)
  })
})

describe('the brief from a kept recipe', () => {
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
  const withSource = { ...recipe, source: { advertiser: 'Allbirds' } }

  it('carries the lines, timings out, through the claim filter, and leaves out ones naming the competitor', () => {
    const { brief, removed } = planAdBrief(withSource as never, {
      whatToKeep: [KEEP[0], KEEP[1], 'Close-ups of the Allbirds wool runner texture.', KEEP[5]],
    })
    expect(brief?.keep).toEqual([
      'Start with a quick POV unboxing shot showing the product in hand before cutting to the reveal.',
      "Time the final tissue pull-back and product reveal to land on the exact gasp ('Oh my god!').",
    ])
    expect(removed).toEqual(expect.arrayContaining([
      expect.objectContaining({ field: 'keep 3', reason: 'names the competitor' }),
      expect.objectContaining({ field: 'keep 4' }),
    ]))
    expect(planAdBrief(recipe as never).brief?.keep).toBeUndefined()
  })

  it('only passes lines that were there when a person kept the recipe', () => {
    const review = (createdAt: string): RecipeReview => ({
      id: 'r1', adItemId: 'a1', verdict: 'keep', comment: '', lines: null, recipeUpdatedAt: '2026-11-06T05:19:44Z', reviewerName: null, createdAt,
    })
    const deep = { whatToKeep: [KEEP[0]], updatedAt: '2026-11-30T07:00:00Z' }
    const recipeAt = '2026-11-06T05:19:44Z'
    const keptBefore = approvedBrief(withSource as never, review('2026-11-12T02:22:49Z'), recipeAt, deep)
    expect(keptBefore).not.toBeNull()
    expect(keptBefore?.keep).toBeUndefined()
    const keptAfter = approvedBrief(withSource as never, review('2026-11-30T08:00:00Z'), recipeAt, deep)
    expect(keptAfter?.keep).toEqual([KEEP[0]])
  })
})
