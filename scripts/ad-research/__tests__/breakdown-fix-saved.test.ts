import { describe, expect, it } from 'vitest'

import { CLAIM_SLOT, fixSavedRecipe, MAKE_WITH, MAKE_WITH_FALLBACK, RECIPE_SYSTEM_PROMPT, replaceClaims } from '../breakdown-recipe.mjs'

// Shaped like the saved Dunkin' POV recipe on staging (ad_library_items 59176288, 6 Nov).
function savedDunkin() {
  return {
    kind: 'video',
    cast: 'one person',
    lengthSeconds: 14.2,
    shots: [
      { n: 1, startSec: 0, endSec: 1.1, shows: 'Woman in bed lifting a sleep mask', camera: 'medium', transition: 'hard cut' },
      { n: 2, startSec: 1.1, endSec: 1.6, shows: 'Shop sign', camera: 'wide', transition: 'hard cut' },
    ],
    frames: [],
    transcript: [],
    onScreenText: [
      { startSec: 0, endSec: 1.1, text: "pov: you snoozed the alarm but Dunkin' has your back" },
      { startSec: 1.3, endSec: 2.4, text: 'I accidentally slept in' },
    ],
    sound: { source: 'trending sound', music: null, effects: [], energy: 'medium' },
    structure: { hook: { startSec: 0, endSec: 1.1, what: 'Late wake-up' }, beats: [], productMomentsSec: [1.6], offer: { atSec: null, what: null }, cta: { atSec: null, what: null }, lengthSeconds: 14.2 },
    template: { id: 'pov', name: 'POV', confidence: 0.71 },
    howToMake: [
      { n: 1, with: 'Filmed', note: 'Film a groggy wake-up in bed' },
      { n: 2, with: 'Stock footage', note: 'Buy a shop-front clip' },
    ],
    ourVersion: {
      oneLiner: 'A late wake-up rescued by our coffee.',
      goal: 'sales',
      hookPattern: 'H1',
      style: 'phone-ugc',
      hook: null,
      script: [],
      onScreen: [{ startSec: 7.6, endSec: 9.7, text: 'Rich Dark Roast Aroma' }],
      shots: [],
      cta: null,
    },
    copyCheck: {
      passed: false,
      flagged: [
        { line: 'pov: you snoozed the alarm but your kitchen stash has you covered', field: 'hook' },
        { line: 'pov: you snoozed the alarm but your coffee stash has your back', field: 'onScreen' },
      ],
    },
  }
}

describe('saved recipes follow the 10 Nov decisions (ENG-2016)', () => {
  it('never offers filming or stock footage', () => {
    expect(MAKE_WITH).not.toContain('Filmed')
    expect(MAKE_WITH).not.toContain('Stock footage')
    expect(MAKE_WITH).toContain(MAKE_WITH_FALLBACK)
    expect(RECIPE_SYSTEM_PROMPT).not.toMatch(/"Filmed"|"Stock footage"/)
  })

  it('turns filmed and stock shots into generated ones and drops their film-shoot notes', () => {
    const { recipe, changes } = fixSavedRecipe(savedDunkin())
    expect(recipe.howToMake).toEqual([
      { n: 1, with: 'Seedance 2.5', note: null },
      { n: 2, with: 'Seedance 2.5', note: null },
    ])
    expect(changes[0]).toMatch(/shots 1 \(Filmed\), 2 \(Stock footage\) now Seedance 2\.5/)
  })

  it('restores the lines the old copy check removed, timed like the competitor line', () => {
    const { recipe, changes } = fixSavedRecipe(savedDunkin())
    expect(recipe.ourVersion.hook).toBe('pov: you snoozed the alarm but your kitchen stash has you covered')
    expect(recipe.ourVersion.onScreen[0]).toEqual({ startSec: 0, endSec: 1.1, text: 'pov: you snoozed the alarm but your coffee stash has your back' })
    expect(recipe.ourVersion.onScreen).toHaveLength(2)
    expect(recipe).not.toHaveProperty('copyCheck')
    expect(changes.filter((c) => c.startsWith('Restored'))).toHaveLength(2)
    expect(recipe.planAd.brief.hook).toBe('pov: you snoozed the alarm but your kitchen stash has you covered')
  })

  it('is safe to run twice', () => {
    const once = fixSavedRecipe(savedDunkin()).recipe
    const twice = fixSavedRecipe(once)
    expect(twice.recipe).toEqual(once)
    expect(twice.changes).toEqual([])
  })

  it('leaves a recipe with nothing to fix unchanged apart from its plan_ad brief', () => {
    const clean = { ...savedDunkin(), howToMake: [{ n: 1, with: 'Seedance 2.5', note: 'x' }], copyCheck: undefined }
    delete (clean as { copyCheck?: unknown }).copyCheck
    const { recipe, changes } = fixSavedRecipe(clean)
    expect(changes).toEqual([])
    expect(recipe.howToMake).toEqual(clean.howToMake)
  })
})

describe('"#1" becomes one claim slot, with no stray "#"', () => {
  it.each([
    ['The #1 roast in town', `The ${CLAIM_SLOT} roast in town`],
    ['Rated #1 by baristas', `Rated ${CLAIM_SLOT} by baristas`],
    ['our number one pick', `our ${CLAIM_SLOT} pick`],
  ])('%s', (input, out) => {
    expect(replaceClaims(input).text).toBe(out)
    expect(replaceClaims(input).text).not.toMatch(/#\[/)
  })
})
