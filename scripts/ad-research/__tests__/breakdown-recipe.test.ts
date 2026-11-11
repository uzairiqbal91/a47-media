import { describe, expect, it } from 'vitest'

import {
  buildRecipe,
  matchTemplate,
  MAKE_WITH,
  normaliseRecipe,
  parseRecipe,
  RECIPE_SYSTEM_PROMPT,
  recipeUserPrompt,
  shotsFromCuts,
  summariseRecipe,
  TEMPLATE_IDS,
  words,
} from '../breakdown-recipe.mjs'
import { AD_TEMPLATE_IDS } from '../library-rows.mjs'

const row = {
  id: 'ad-1',
  category: 'sneakers',
  source: 'meta_ad_library',
  advertiser: 'Allbirds',
  link: 'https://www.facebook.com/ads/library/?id=1',
  media_type: 'VIDEO',
  text: "So light and breathable you'll forget you have them on. Try them on at home, 30 days to return.",
  cta: 'Shop now',
  labels: { templateId: 'presenter', format: 'presenter' },
}

const shots = shotsFromCuts([1.8, 4.5, 9.2], 14)

// A model answer as it arrives (mocked): loose casing, an extra shot, a copied line, an advertiser name.
// Copied lines and the advertiser's name are kept; invented claims become slots.
const modelAnswer = {
  cast: 'One person',
  shots: [
    { n: 1, shows: 'Shoe held up to the lens', camera: 'Close-up', transition: 'jump cut' },
    { n: 2, shows: 'Walking on a wet street', camera: 'tracking', transition: 'whip' },
    { n: 3, shows: 'Sole flexed in hand', camera: 'macro', transition: 'hard cut' },
    { n: 4, shows: 'Host smiles, shoe in hand', camera: 'medium', transition: 'dissolve' },
    { n: 9, shows: 'not a real shot', camera: 'wide' },
  ],
  transcript: [{ startSec: 0.2, endSec: 3, speaker: 'to-camera', text: 'So light and breathable you will forget' }],
  onScreenText: [{ startSec: 11, endSec: 14, text: 'Try them on at home, 30 days to return.', style: 'caption' }],
  sound: { source: 'Voiceover', music: 'soft acoustic', effects: ['whoosh'], energy: 'Medium' },
  structure: {
    hook: { startSec: 0, endSec: 1.8, what: 'Shoe pushed toward the lens' },
    beats: [
      { job: 'hook', startSec: 0, endSec: 1.8 },
      { job: 'demo', startSec: 1.8, endSec: 9.2 },
      { job: 'offer', startSec: 9.2, endSec: 12 },
      { job: 'cta', startSec: 12, endSec: 20 },
    ],
    productMomentsSec: [0.5, 5],
    offer: { atSec: 11, what: '30-day returns' },
    cta: { atSec: 13, what: 'Shop now' },
  },
  template: { id: 'presenter', confidence: 80, why: 'Host shows features to camera' },
  howToMake: [
    { n: 1, with: 'power studio: ugc ad', note: 'host + product' },
    { n: 2, with: 'Kling 3.0', note: 'street walk' },
    { n: 3, with: 'something unknown' },
  ],
  ourVersion: {
    oneLiner: 'A host shows why our knit sneaker shrugs off a rainy commute.',
    script: [
      { startSec: 0, endSec: 1.8, line: 'Rain day test, let us go.' },
      { startSec: 1.8, endSec: 4.5, line: 'Try them on at home, 30 days to return.' },
      { startSec: 9.2, endSec: 14, line: 'Better than Allbirds, honestly.' },
    ],
    onScreen: [{ startSec: 12, endSec: 14, text: 'Your rainy-day pair' }],
    shots: [{ n: 1, startSec: 0, endSec: 1.8, shows: 'Our sneaker held to the lens' }],
    cta: 'Find your pair',
  },
}

describe('shotsFromCuts', () => {
  it('turns measured cuts into back-to-back shots', () => {
    expect(shots).toEqual([
      { n: 1, startSec: 0, endSec: 1.8 },
      { n: 2, startSec: 1.8, endSec: 4.5 },
      { n: 3, startSec: 4.5, endSec: 9.2 },
      { n: 4, startSec: 9.2, endSec: 14 },
    ])
  })

  it('merges flash cuts, drops cuts outside the video and caps the shot count', () => {
    expect(shotsFromCuts([0.1, 2, 2.2, 3, 30], 5).map((s) => s.startSec)).toEqual([0, 2, 3])
    expect(shotsFromCuts(Array.from({ length: 60 }, (_, i) => i + 0.5), 61, { maxShots: 10 })).toHaveLength(10)
    expect(shotsFromCuts([1], null)).toEqual([])
  })
})

describe('normaliseRecipe (parsing)', () => {
  const recipe = normaliseRecipe(modelAnswer, { shots, lengthSeconds: 14, kind: 'video' })

  it('keeps the measured shot timings and ignores shots the ad does not have', () => {
    expect(recipe.shots.map((s) => [s.startSec, s.endSec])).toEqual(shots.map((s) => [s.startSec, s.endSec]))
    expect(recipe.shots).toHaveLength(4)
    expect(recipe.shots[0]).toMatchObject({ camera: 'close-up', transition: 'jump cut' })
    expect(recipe.shots[1].transition).toBe('whip pan')
    expect(recipe.shots[3].transition).toBe('none')
  })

  it('clamps times to the ad and maps loose values onto the vocabulary', () => {
    expect(recipe.structure.beats.at(-1)?.endSec).toBe(14)
    expect(recipe.cast).toBe('one person')
    expect(recipe.sound).toMatchObject({ source: 'voiceover', energy: 'medium' })
    expect(recipe.modelTemplate).toMatchObject({ id: 'presenter', confidence: 0.8 })
    expect(recipe.howToMake.map((h) => h.with)).toEqual(['Power Studio: UGC Ad', 'Kling 3.0', 'Seedance 2.5'])
    expect(recipe.howToMake.every((h) => MAKE_WITH.includes(h.with))).toBe(true)
    expect(recipe.transcript[0].speaker).toBe('to-camera')
  })

  it('reads JSON wrapped in prose and survives an empty answer', () => {
    const parsed = parseRecipe('Here you go:\n```json\n' + JSON.stringify(modelAnswer) + '\n```', { shots, lengthSeconds: 14 })
    expect(parsed.shots).toHaveLength(4)
    const empty = parseRecipe('sorry', { shots, lengthSeconds: 14 })
    expect(empty.shots.every((s) => s.shows === 'not described')).toBe(true)
    expect(empty.transcript).toEqual([])
  })

  it('gives a still a frame layout and no shots, speech or sound', () => {
    const still = normaliseRecipe(
      { frames: [{ n: 1, layout: 'Bag centred, headline top', text: 'New flavour' }], shots: [{ n: 1 }], transcript: [{ text: 'x' }] },
      { kind: 'still', frameCount: 2 },
    )
    expect(still.shots).toEqual([])
    expect(still.transcript).toEqual([])
    expect(still.frames).toHaveLength(2)
    expect(still.frames[1].layout).toBe('not described')
    expect(still.sound.energy).toBeNull()
  })
})

describe('matchTemplate', () => {
  it('uses the same ids as the ad library', () => {
    expect(TEMPLATE_IDS).toEqual(AD_TEMPLATE_IDS)
  })

  it('picks the template the model, detector, cast and beats agree on', () => {
    const recipe = normaliseRecipe(modelAnswer, { shots, lengthSeconds: 14 })
    const m = matchTemplate(recipe, 'presenter')
    expect(m.id).toBe('presenter')
    expect(m.confidence).toBeGreaterThan(0.8)
    expect(m.runnerUp?.id).not.toBe('presenter')
  })

  it('returns no match when nothing is close, and scores stills lower', () => {
    const none = matchTemplate(normaliseRecipe({}, { shots, lengthSeconds: 14 }), null)
    expect(none.id).toBeNull()
    const video = matchTemplate(normaliseRecipe(modelAnswer, { shots, lengthSeconds: 14 }), 'presenter')
    const still = matchTemplate(normaliseRecipe(modelAnswer, { kind: 'still', frameCount: 1 }), 'presenter')
    expect(still.confidence).toBeLessThan(video.confidence)
  })
})

describe('words', () => {
  it('splits text into comparable words', () => {
    expect(words("You'll forget—they’re ON!")).toEqual(['youll', 'forget', 'theyre', 'on'])
  })
})

describe('buildRecipe and summary', () => {
  it("keeps lines that repeat the competitor or name the advertiser (no copy check), and names our product", () => {
    const recipe = buildRecipe(modelAnswer, row, { shots, lengthSeconds: 14 })
    expect(recipe).not.toHaveProperty('copyCheck')
    // The copied line stays; only its invented "30 days" becomes a slot (the claim rule).
    expect(recipe.ourVersion.script.map((l) => l.line)).toEqual([
      'Rain day test, let us go.',
      'Try them on at home, [claim from brief] to return.',
      'Better than Allbirds, honestly.',
    ])
    expect(recipe.template.id).toBe('presenter')
    expect(recipe.ourVersion.product).toMatch(/sneaker/)
    expect(recipe).not.toHaveProperty('modelTemplate')
    const summary = summariseRecipe(recipe, row)
    expect(summary).toContain('Template: Presenter')
    expect(summary).toContain('4 shots')
    expect(summary).toContain('0-1.8s close-up')
    expect(summary).not.toContain('Copy check')
  })

  it("lets the model reuse the competitor's wording and names, but not invent claims", () => {
    expect(RECIPE_SYSTEM_PROMPT).toContain("may reuse the competitor's lines and brand or product names")
    expect(RECIPE_SYSTEM_PROMPT).not.toMatch(/Write every word fresh|no competitor or product names|5 or more words/)
    expect(RECIPE_SYSTEM_PROMPT).toContain('"our product" is the product being advertised')
    expect(RECIPE_SYSTEM_PROMPT).toContain('[claim from brief]')
  })

  it('tells the model the measured shots and our product, never asks it to time shots itself', () => {
    const prompt = recipeUserPrompt(row, { shots, lengthSeconds: 14 })
    expect(prompt).toContain('1: 0-1.8s')
    expect(prompt).toContain("our test brand's everyday knit sneaker")
    expect(recipeUserPrompt({ ...row, media_type: 'IMAGE' }, { frameCount: 3 })).toContain('slideshow of 3 images')
  })
})
