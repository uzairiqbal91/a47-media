import { describe, expect, it } from 'vitest'

import {
  applyHandChecks,
  aspectOf,
  buildRecipe,
  changedArea,
  CLAIM_SLOT,
  claimCheck,
  findCuts,
  OFFER_SLOT,
  parseSceneScores,
  replaceClaims,
  shotsFromCuts,
  summariseRecipe,
} from '../breakdown-recipe.mjs'

// One frame every 1/30 s with a quiet scene score and a little motion, plus the events given.
// Events are the values measured on the real ads in ENG-1881 check 1 (6 Nov).
function clip(seconds: number, events: Array<{ t: number; score: number; area: number; around?: number }>) {
  const frames = Array.from({ length: Math.round(seconds * 30) }, (_, i) => ({ t: i / 30, score: 0.01, area: 0.03 }))
  for (const e of events) {
    const i = Math.round(e.t * 30)
    frames[i] = { t: e.t, score: e.score, area: e.area }
    if (e.around != null) frames[i - 3] = { ...frames[i - 3], area: e.around }
  }
  return frames
}

describe('cut detection (0.3 + 0.2 + jump cuts)', () => {
  it('measures how much of the picture changed', () => {
    const a = new Uint8Array(16 * 16)
    const b = new Uint8Array(16 * 16)
    expect(changedArea(a, b, 16, 16)).toBe(0)
    b.fill(200, 0, 16 * 8) // top half of the picture changes
    expect(changedArea(a, b, 16, 16)).toBe(0.5)
  })

  it('reads ffmpeg scene scores in frame order', () => {
    const text = 'frame:0    pts:0       pts_time:0\nlavfi.scene_score=0.000000\nframe:1    pts:512     pts_time:0.0333333\nlavfi.scene_score=0.213480\n'
    expect(parseSceneScores(text)).toEqual([
      { t: 0, score: 0 },
      { t: 0.0333333, score: 0.21348 },
    ])
  })

  it('keeps 0.3 cuts, and 0.2 cuts only when the frames really differ or the text changes', () => {
    const frames = clip(12, [
      { t: 2, score: 0.39, area: 0.97 }, // Coffee 1, 3.17
      { t: 4, score: 0.25, area: 0.93 }, // Coffee 1, 5.63: 0.2 only, picture changed
      { t: 6, score: 0.22, area: 0.3 }, // 0.2 only, too little changed
      { t: 8, score: 0.22, area: 0.3 }, // the same, but a caption starts here
    ])
    const { cuts, kept, dropped } = findCuts(frames, { textTimes: [8.1] })
    expect(cuts).toEqual([2, 4, 8])
    expect(kept.map((c) => c.why)).toEqual(['scene score 0.3', 'scene score 0.2, frames differ', 'scene score 0.2, on-screen text changes'])
    expect(dropped.map((c) => c.t)).toEqual([6])
  })

  it('finds jump cuts on the same framing (Anua) but not ordinary motion (pimple patch, Allbirds 7.97)', () => {
    const frames = clip(10, [
      { t: 1.5, score: 0.15, area: 0.5, around: 0.08 }, // Anua 4.50
      { t: 3, score: 0.12, area: 0.4, around: 0.1 }, // Anua 7.67
      { t: 5, score: 0.12, area: 0.47, around: 0.38 }, // pimple patch 0.30: the selfie moves
      { t: 7, score: 0.09, area: 0.36, around: 0.33 }, // Allbirds 7.97: below the floor
    ])
    const { cuts, dropped } = findCuts(frames)
    expect(cuts).toEqual([1.5, 3])
    expect(dropped).toEqual([expect.objectContaining({ t: 5, why: 'motion: the frames around it change as much' })])
  })

  it('counts a two-frame transition once and keeps the stronger of two close cuts (Anua 15.8 / 16.0)', () => {
    const frames = clip(8, [
      { t: 2, score: 0.36, area: 0.95 },
      { t: 2 + 1 / 30, score: 0.11, area: 0.5 }, // the second frame of the same cut
      { t: 5.8, score: 0.28, area: 0.97 },
      { t: 6, score: 0.74, area: 1 },
    ])
    const { cuts, dropped } = findCuts(frames)
    expect(cuts).toEqual([2, 6])
    expect(dropped).toEqual([expect.objectContaining({ t: 5.8, why: 'within 0.4s of a stronger cut at 6s' })])
  })

  it('gives Coffee 1 its 12 truth shots plus the 8.47 jump cut, as measured', () => {
    const truth = [3.17, 4.6, 5.63, 7.47, 9.37, 10.2, 11.17, 12.2, 13.17, 14.7, 16.23]
    const shots = shotsFromCuts([...truth, 8.47], 17.83)
    expect(shots).toHaveLength(13)
    expect(shots.map((s) => s.startSec)).toEqual([0, 3.17, 4.6, 5.63, 7.47, 8.47, 9.37, 10.2, 11.17, 12.2, 13.17, 14.7, 16.23])
  })

  it('keeps a shot of exactly the minimum length (6.87 -> 7.27)', () => {
    expect(shotsFromCuts([6.87, 7.27], 14).map((s) => s.startSec)).toEqual([0, 6.87, 7.27])
  })
})

describe('claim rule (no invented claims in our version)', () => {
  it("replaces Anua's invented lines with slots to fill from the brief", () => {
    expect(replaceClaims('Flash sale: 30% OFF today').text).toBe(`Flash sale: ${OFFER_SLOT} today`)
    expect(replaceClaims('Packed with 5% Panthenol').text).toBe(`Packed with ${CLAIM_SLOT}`)
    expect(replaceClaims('24-Hour Moisture Lock').text).toBe(`${CLAIM_SLOT} Moisture Lock`)
    expect(replaceClaims('The cream dermatologists keep recommending').text).toBe(`The cream ${CLAIM_SLOT}`)
  })

  it('catches prices, ratings, proof words and any other number', () => {
    const cases = ['Only $19.99', 'Rated 4.8 stars', 'Clinically proven', 'Loved by 10k+ customers', 'Results in 7 days', 'Over 3 shades sold out']
    for (const line of cases) expect(replaceClaims(line).text).not.toMatch(/\d|clinically|proven/i)
    expect(replaceClaims('Doctor-approved formula').text).toBe(`${CLAIM_SLOT} formula`)
    expect(replaceClaims('Our new moisturiser, feels like nothing').replaced).toEqual([])
    expect(replaceClaims('Step 1: Damp Skin').text).toBe('Step 1: Damp Skin')
    expect(replaceClaims('Step 2 and 3 more reasons').text).toBe(`Step 2 and ${CLAIM_SLOT} more reasons`)
  })

  it('keeps a claim that is in the brand brief', () => {
    const r = replaceClaims('24-hour hydration with 5% panthenol', { brief: 'Claims we can make: 24-hour hydration.' })
    expect(r.text).toBe(`24-hour hydration with ${CLAIM_SLOT}`)
    expect(r.replaced).toEqual([{ found: '5% panthenol', kind: 'strength', as: CLAIM_SLOT }])
  })

  it('checks every our-version line and records what it replaced', () => {
    const ov = {
      oneLiner: 'A creator demos our moisturiser during a 30% OFF flash sale',
      hook: 'Sorry if you paid full price',
      problem: null,
      person: 'A woman in her 20s, plain grey tee',
      script: [{ startSec: 0, endSec: 3, line: 'The cream dermatologists keep recommending' }],
      onScreen: [{ startSec: 3, endSec: 6, text: '5% Panthenol' }, { startSec: 6, endSec: 9, text: '24-Hour Moisture Lock' }],
      shots: [{ n: 1, startSec: 0, endSec: 3, shows: 'Creator holds up the jar' }],
      cta: 'Grab yours',
    }
    const { ourVersion, claimCheck: check } = claimCheck(ov)
    expect(ourVersion.oneLiner).toContain(OFFER_SLOT)
    expect(ourVersion.onScreen.map((l: { text: string }) => l.text)).toEqual([CLAIM_SLOT, `${CLAIM_SLOT} Moisture Lock`])
    expect(JSON.stringify(ourVersion)).not.toMatch(/30%|5%|24-Hour|dermatologists/)
    expect(ourVersion.person).toBe('A woman in her 20s, plain grey tee') // a casting note, never shown
    expect(check.replaced).toBe(4)
    expect(check.passed).toBe(false)
  })

  it('runs in buildRecipe: the saved recipe carries slots, and plan_ad gets neither the number nor the slot', () => {
    const raw = {
      cast: 'one person',
      shots: [{ n: 1, shows: 'Creator to camera', camera: 'selfie' }],
      template: { id: 'presenter', confidence: 0.8 },
      ourVersion: { oneLiner: 'Our moisturiser at 30% OFF', hook: '24-Hour Moisture Lock', script: [], onScreen: [], shots: [], cta: 'Shop now' },
    }
    const row = { id: 'x', category: 'skincare', source: 'tiktok_creative_center', advertiser: null, media_type: 'VIDEO', text: null, cta: null, labels: null }
    const recipe = buildRecipe(raw, row, { shots: shotsFromCuts([], 10), lengthSeconds: 10, aspect: '9:16' })
    expect(recipe.ourVersion.hook).toBe(`${CLAIM_SLOT} Moisture Lock`)
    // A slot never reaches plan_ad, so it can't end up in a generated video.
    expect(recipe.planAd.brief).not.toHaveProperty('hook')
    expect(recipe.planAd.removed).toEqual([expect.objectContaining({ field: 'hook', reason: "needs an offer or claim from the client's brief" })])
    expect(recipe.aspect).toBe('9:16')
    expect(summariseRecipe(recipe, row)).toContain('Claim check: "30% OFF" -> [offer from brief], "24-Hour" -> [claim from brief].')
  })
})

describe('hand checks from check 1', () => {
  const base = {
    kind: 'video',
    lengthSeconds: 10,
    cast: 'hands only',
    shots: [1, 2, 3].map((n) => ({ n, startSec: n - 1, endSec: n, shows: 'x', camera: 'static', transition: 'hard cut' })),
    frames: [],
    transcript: [],
    onScreenText: [{ startSec: 0, endSec: 10, text: 'NIKE' }, { startSec: 2, endSec: 4, text: 'See You Latte...' }],
    props: [],
    sound: { source: 'trending sound', music: null, effects: [], energy: 'medium' },
    structure: { hook: { startSec: 0, endSec: 3, what: 'x' }, beats: [], productMomentsSec: [], offer: { atSec: null, what: null }, cta: { atSec: 9, what: 'Product hero shot' }, lengthSeconds: 10 },
    template: { id: 'unboxing', name: 'Unboxing', confidence: 0.9 },
    howToMake: [],
    ourVersion: { script: [], onScreen: [], shots: [] },
  }

  it('Sneakers 3: printed box text is props, not on-screen text, and the reveal is at 9.0s', () => {
    const r = applyHandChecks(base, '58e2973b-531f-46f8-b9c6-283b720f6ac1')
    expect(r.onScreenText).toEqual([])
    expect(r.props).toEqual(['NIKE', 'See You Latte...'])
    expect(r.structure.productMomentsSec).toEqual([9])
    expect(r.handChecked.notes[0]).toMatch(/props/)
    expect(base.onScreenText).toHaveLength(2) // the input is not changed
  })

  it('Skincare 2: end-card lines, the Meta button, a 1:1 square and the dropper shot', () => {
    const r = applyHandChecks({ ...base, lengthSeconds: 15.1, onScreenText: [{ startSec: 1.3, endSec: 4.2, text: '48HR HYDRATION' }] }, '94b50c1e-b7ba-4d92-8fe2-cc32bf3f1a5e')
    expect(r.onScreenText.map((t: { text: string }) => t.text)).toEqual(['48HR HYDRATION', 'NIACINAMIDE + GLYCERIN', 'LA ROCHE-POSAY PREBIOTIC THERMAL WATER'])
    expect(r.structure.cta).toEqual({ atSec: null, what: 'Learn more (Meta button)' })
    expect(r.aspect).toBe('1:1')
    expect(r.shots[2].shows).toMatch(/dropper/i)
  })

  it('leaves other ads alone and names aspect ratios', () => {
    expect(applyHandChecks(base, 'some-other-ad')).toBe(base)
    expect(aspectOf(720, 720)).toBe('1:1')
    expect(aspectOf(576, 1024)).toBe('9:16')
    expect(aspectOf(1080, 1350)).toBe('4:5')
    expect(aspectOf(null, 720)).toBeNull()
  })
})
