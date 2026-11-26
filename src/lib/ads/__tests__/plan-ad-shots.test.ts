import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { AD_JUMP_CUT_UNDER_SEC, planAd, type AdBrief, type AdShot } from '@/lib/ads/plan-ad'
import { planAdBaselineDigests } from './plan-ad-baseline'

/** Coffee 1, @mo.farns kitchen how-to: 12 shots measured over 17.8 s (ENG-1832 plan v2, C1). */
const COFFEE_1_CUTS = [0, 3.17, 4.6, 5.63, 7.47, 9.37, 10.2, 11.17, 12.2, 13.17, 14.7, 16.23, 17.8]
const COFFEE_1_SHOTS: AdShot[] = ([
  { action: 'The finished iced latte made with {product}, the result in the glass', camera: 'Close-up', onScreen: '{hook}', image: 'product' },
  { action: 'A hand opens the bag of {product}', camera: 'Top-down' },
  { action: 'Beans pour into the grinder', camera: 'Macro' },
  { action: 'The grinder runs', camera: 'Close-up' },
  { action: 'Grounds tap into the filter', camera: 'Top-down' },
  { action: 'Hot water pours in a slow circle', camera: 'Macro' },
  { action: 'Coffee drips into the jug', camera: 'Close-up', onScreen: 'Step 2' },
  { action: 'Ice drops into a tall glass', camera: 'Close-up' },
  { action: 'The coffee pours over the ice', camera: 'Close-up' },
  { action: 'Milk swirls into the coffee', camera: 'Macro' },
  { action: 'They take the first sip and smile', camera: 'Handheld medium shot' },
  { action: 'They hold {product} up beside the glass', camera: 'Close-up', onScreen: '{offer}. {cta}', image: 'product' },
] satisfies Omit<AdShot, 'startSec' | 'endSec'>[]).map((shot, i) => ({ ...shot, startSec: COFFEE_1_CUTS[i], endSec: COFFEE_1_CUTS[i + 1] }))

const COFFEE_1: AdBrief = {
  template: 'before-and-after',
  product: 'Morning Ritual Coffee',
  goal: 'sales',
  hook: 'My morning coffee, done right',
  offer: 'Free shipping this week',
  cta: 'Shop now',
  productImage: true,
  shots: COFFEE_1_SHOTS,
}

function plan(brief: AdBrief) {
  const result = planAd(brief)
  if (!result.ok) throw new Error(result.error)
  if (result.plan.medium !== 'video') throw new Error('image plan')
  return result.plan
}

describe('planAd without shots (ENG-1944)', () => {
  it('returns exactly what staging returned before shots existed, for every template, style, pattern, length and goal', () => {
    const baseline = JSON.parse(readFileSync(join(__dirname, 'fixtures/plan-ad-baseline.json'), 'utf8'))
    expect(planAdBaselineDigests()).toEqual(baseline)
  })

  it('adds no timing field', () => {
    const { shots: _shots, ...brief } = COFFEE_1
    expect(plan(brief)).not.toHaveProperty('timing')
  })
})

describe('planAd with shots (ENG-1944)', () => {
  it('turns Coffee 1’s 12 measured shots into a 15 second prompt that follows them, hook in 0–3 s', () => {
    const result = plan(COFFEE_1)
    expect(result.durationSec).toBe(15)
    expect(result.startVideo.duration).toBe(15)
    expect(result.prompt).toContain('exactly 15 seconds')
    expect(result.timing).toEqual({ source: 'shots', shotCount: 12, averageShotSec: 1.25, jumpCuts: true })
    expect(result.beats).toHaveLength(12)
    expect(result.beats[0]).toMatchObject({ startSec: 0, job: 'hook', onScreen: 'My morning coffee, done right' })
    expect(result.beats[0].endSec).toBeLessThanOrEqual(3)
    expect(result.beats.at(-1)).toMatchObject({ endSec: 15, job: 'cta', onScreen: 'Free shipping this week. Shop now' })
    // Every cut stays where it falls in proportion: 3.17 s of 17.8 s is 2.7 s of 15 s.
    expect(result.beats.map((beat) => beat.startSec)).toEqual([0, 2.7, 3.9, 4.7, 6.3, 7.9, 8.6, 9.4, 10.3, 11.1, 12.4, 13.7])
    for (let i = 1; i < result.beats.length; i += 1) expect(result.beats[i].startSec).toBe(result.beats[i - 1].endSec)
    expect(result.prompt).toContain('0-2.7s: Close-up. The finished iced latte made with Morning Ritual Coffee, the result in the glass. Uses @Image 1.')
    expect(result.prompt).toContain('13.7-15s: Close-up. They hold Morning Ritual Coffee up beside the glass. Uses @Image 1.')
    expect(result.prompt.toLowerCase()).toContain('quick jump cuts')
    // The rules lines are unchanged.
    expect(result.prompt).toContain('No subtitles or on-screen text.')
    expect(result.captions.map((caption) => caption.text)).toEqual(['My morning coffee, done right', 'Step 2', 'Free shipping this week. Shop now'])
    // ENG-2015 part 4: three captions cover 4.8 of 15 s. check_ad wants captions for most of the video.
    expect(result.notes.filter((note) => !note.startsWith('Plan check'))).toEqual([])
    expect(result.planCheck?.issues.map((issue) => [issue.check, issue.severity, issue.at])).toEqual([['captions', 'fail', '0:02.7–0:08.6']])
    expect(result.cutdown).toBe(false)
  })

  it('says each shot’s own caption, not the template’s lines (ENG-2381)', () => {
    const result = plan(COFFEE_1)
    expect(result.beats[0].line).toBe('My morning coffee, done right')
    expect(result.beats.find((beat) => beat.onScreen === 'Step 2')?.line).toBe('Step 2')
    expect(result.beats.at(-1)?.line).toBe('Free shipping this week. Shop now')
    // A shot with no caption and no line of its own is not spoken over.
    expect(result.beats[1].line).toBeUndefined()
    expect(result.prompt).toContain('They say: "My morning coffee, done right"')
    expect(result.prompt).toContain('They say only the lines written here, word for word.')
  })

  it('plans the recipe’s 18 seconds within the 20 second limit', () => {
    const result = plan({ ...COFFEE_1, durationSec: 18 })
    expect(result.durationSec).toBe(18)
    expect(result.beats.at(-1)?.endSec).toBe(18)
    expect(result.beats[0].endSec).toBeLessThanOrEqual(3.2)
    expect(result.timing?.source).toBe('shots')
  })

  it('asks for jump cuts only when the ad cuts faster than once every 1.5 s', () => {
    const slow: AdShot[] = [
      { startSec: 0, endSec: 3, action: 'The finished latte with {product}', camera: 'Close-up', onScreen: '{hook}' },
      { startSec: 3, endSec: 8, action: 'Coffee pours', camera: 'Macro' },
      { startSec: 8, endSec: 12, action: 'They hold {product} up', camera: 'Close-up', onScreen: '{cta}' },
    ]
    const result = plan({ ...COFFEE_1, shots: slow })
    expect(result.timing).toMatchObject({ source: 'shots', averageShotSec: 5, jumpCuts: false })
    expect(result.prompt.toLowerCase()).not.toContain('jump cuts')
    expect(AD_JUMP_CUT_UNDER_SEC).toBe(1.5)
    // A slow 40 s source squeezed into 15 s is fast after fitting, so the prompt asks for jump cuts.
    const squeezed: AdShot[] = Array.from({ length: 20 }, (_, i) => ({
      startSec: i * 2,
      endSec: (i + 1) * 2,
      action: i === 0 || i === 19 ? 'They hold {product}' : 'Coffee pours',
      camera: 'Close-up',
      ...(i === 0 ? { onScreen: '{hook}' } : {}),
      ...(i === 19 ? { onScreen: '{cta}', image: 'product' as const } : {}),
    }))
    const fast = plan({ ...COFFEE_1, shots: squeezed, durationSec: 15 })
    expect(fast.timing).toMatchObject({ source: 'shots', averageShotSec: 0.75, jumpCuts: true })
    expect(fast.prompt.toLowerCase()).toContain('quick jump cuts')
  })

  it('notes a shot that uses an image the brief does not pass', () => {
    const result = plan({ ...COFFEE_1, productImage: false })
    expect(result.prompt).not.toContain('@Image')
    expect(result.notes).toContain('Shot 1 uses the product image, but no product image is passed, so it has no @Image reference.')
  })

  it('lets the shots set the opening when a hook pattern is also given', () => {
    const result = plan({ ...COFFEE_1, hookPattern: 'H1' })
    expect(result.timing?.source).toBe('shots')
    expect(result.notes.some((note) => note.includes('only sets the hook caption style'))).toBe(true)
  })

  it('captions the first shot with the brief’s claim, as the template path does', () => {
    const result = plan({ ...COFFEE_1, claim: 'Roasted in small batches' })
    expect(result.timing?.source).toBe('shots')
    expect(result.beats[0]).toMatchObject({ job: 'hook', onScreen: 'Roasted in small batches' })
    expect(result.captions[0].text).toBe('Roasted in small batches')
    expect(result.captions.map((caption) => caption.text)).not.toContain('My morning coffee, done right')
    // The claim stands in for a missing hook line in the shots path too.
    const { hook: _hook, ...noHook } = COFFEE_1
    const claimOnly = plan({ ...noHook, claim: 'Roasted in small batches' })
    expect(claimOnly.beats[0].onScreen).toBe('Roasted in small batches')
    expect(claimOnly.missing).not.toContain('hook')
  })

  it('leaves a problem the brief does not give off the shots’ captions and prompt', () => {
    const shots = swap(1, { action: 'A hand opens the bag of {product} for {problem}', camera: 'Top-down', onScreen: '{problem}' })
    const result = plan({ ...COFFEE_1, shots })
    expect(result.timing?.source).toBe('shots')
    expect(result.missing).toContain('problem')
    expect(result.prompt).not.toContain('the usual hassle')
    expect(result.prompt).toContain('2.7-3.9s: Top-down. A hand opens the bag of Morning Ritual Coffee.')
    expect(result.beats[1]).not.toHaveProperty('onScreen')
    expect(JSON.stringify(result.captions)).not.toContain('the usual hassle')
    // A given problem still fills in.
    const given = plan({ ...COFFEE_1, shots, problem: 'bitter coffee' })
    expect(given.beats[1].onScreen).toBe('Bitter coffee')
    expect(given.prompt).toContain('A hand opens the bag of Morning Ritual Coffee for bitter coffee.')
    // A hook caption that is only the missing problem is no caption, so the shots are refused.
    expect(refused(swap(0, { onScreen: '{problem}' }))).toContain('the hook has no caption')
  })

  // ENG-2380: a shot list that breaks a rule is an error with no plan, never the template's beats.
  const refused = (shots: AdShot[], extra: Partial<AdBrief> = {}) => {
    const result = planAd({ ...COFFEE_1, ...extra, shots })
    if (result.ok) throw new Error('planned, expected the shots to be refused')
    expect(result).not.toHaveProperty('plan')
    expect(result.error).toContain('Nothing was planned or quoted.')
    return result.error
  }
  const swap = (index: number, patch: Partial<AdShot>) => COFFEE_1_SHOTS.map((shot, i) => (i === index ? { ...shot, ...patch } : shot))

  it('refuses the shots when the product or result is not on screen in 0–3 s', () => {
    const shots = swap(0, { action: 'A kitchen at dawn', image: undefined }).map((shot, i) => (i === 1 ? { ...shot, action: 'A hand opens a bag' } : shot))
    expect(refused(shots)).toContain('no shot in the first 3 seconds shows the product or the result')
  })

  it('refuses the shots when the hook has no caption', () => {
    expect(refused(swap(0, { onScreen: undefined }))).toContain('the hook has no caption')
  })

  it('refuses the shots when the ad does not close on the product', () => {
    expect(refused(swap(11, { action: 'An empty glass on the counter', image: undefined }))).toContain('the last shot does not show the product')
  })

  it('refuses a shot that invents a claim, naming the shot and the word, but allows the brief’s own offer', () => {
    expect(refused(swap(6, { onScreen: 'Rated 5 stars' }))).toContain('shot 7 says "rated", a number, price, rating or proof word')
    expect(refused(swap(6, { action: 'Clinically proven beans' }))).toContain('shot 7 says "clinically"')
    // A number from the brief, through {offer}, is fine.
    expect(plan({ ...COFFEE_1, offer: '20% off this week' }).timing?.source).toBe('shots')
    // The same words typed out, or hidden in the camera line, are not.
    expect(refused(swap(6, { onScreen: '20% off this week' }), { offer: '20% off this week' })).toContain('shot 7 says')
    expect(refused(swap(6, { camera: 'Close-up, badge reads Rated #1, 50% off' }))).toContain('shot 7 says')
  })

  it('matches claim words as whole words, so "hydrated" is not "rated"', () => {
    for (const word of ['Skin looks hydrated', 'Hydrating gel on the cheek', 'A rejuvenated glow', 'A decorated cup', 'A quick preview of the bag']) {
      expect(plan({ ...COFFEE_1, shots: swap(6, { onScreen: word }) }).timing?.source).toBe('shots')
    }
    for (const claim of ['Rated 5 stars', 'The top-rated latte', 'Rated by baristas', 'Five-star ratings', 'Doctors love it', 'Guaranteed smooth']) {
      expect(refused(swap(6, { onScreen: claim }))).toContain('shot 7 says')
    }
  })

  it('refuses shots that do not start at 0 s, leave a gap or would be too quick to read', () => {
    expect(refused(COFFEE_1_SHOTS.slice(1))).toContain('the hook starts at 0s')
    expect(refused(swap(3, { startSec: 6 }))).toContain('shots 3 and 4 leave a gap or overlap')
    const many = Array.from({ length: 40 }, (_, i): AdShot => ({
      startSec: i * 0.5,
      endSec: (i + 1) * 0.5,
      action: i === 0 || i === 39 ? 'They hold {product}' : 'Coffee pours',
      camera: 'Close-up',
      ...(i === 0 ? { onScreen: '{hook}' } : {}),
    }))
    expect(refused(many, { durationSec: 6 })).toContain('would last under 0.4s')
  })
})

describe('planAd shot numbers (ENG-2380)', () => {
  // The 25 Nov repro: a how-to whose captions number the brand's own steps.
  const STEPS = 'Tilt the adhesive bra at a 45-degree angle. Lift from the bottom. Smooth from the centre out. Press and clip the front.'
  const HOW_TO: AdShot[] = [
    { startSec: 0, endSec: 2, action: 'They hold up {product}', camera: 'Close-up', onScreen: '{hook}', image: 'product' },
    { startSec: 2, endSec: 5, action: 'They tilt the cup against the skin', camera: 'Medium shot', onScreen: '1. Tilt at 45°' },
    { startSec: 5, endSec: 8, action: 'They lift the cup from the bottom', camera: 'Medium shot', onScreen: '2. Lift from the bottom' },
    { startSec: 8, endSec: 11, action: 'They smooth it from the centre', camera: 'Close-up', onScreen: 'Step 3: Smooth it out' },
    { startSec: 11, endSec: 15, action: 'They press and clip {product} at the front', camera: 'Close-up', onScreen: '4/4 Press & clip', image: 'product' },
  ]
  const BRA: AdBrief = {
    template: 'presenter',
    style: 'clean-studio',
    product: 'Sbeauti Sticky Bra',
    goal: 'sales',
    hook: 'How to wear a sticky bra',
    productImage: true,
    sourceText: STEPS,
    shots: HOW_TO,
  }
  const swap = (index: number, patch: Partial<AdShot>) => HOW_TO.map((shot, i) => (i === index ? { ...shot, ...patch } : shot))

  it('plans step-numbered captions as given when the brief states the brand’s steps', () => {
    const result = plan(BRA)
    expect(result.timing?.source).toBe('shots')
    expect(result.beats.map((beat) => beat.onScreen)).toEqual([
      'How to wear a sticky bra',
      '1. Tilt at 45°',
      '2. Lift from the bottom',
      'Step 3: Smooth it out',
      '4/4 Press & clip',
    ])
  })

  it('allows step numbering with no source text, but not a measurement the brief does not state', () => {
    const { sourceText: _source, ...noSource } = BRA
    expect(plan({ ...noSource, shots: swap(1, { onScreen: '1. Tilt it' }) }).timing?.source).toBe('shots')
    const result = planAd(noSource)
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error).toContain('shot 2 says "45°"')
  })

  it('allows a number from any brief field, such as the claim', () => {
    const { sourceText: _source, ...noSource } = BRA
    expect(plan({ ...noSource, claim: 'Holds at a 45-degree tilt' }).timing?.source).toBe('shots')
  })

  it('still refuses a made-up number, with an error naming the shot and the word, and no plan', () => {
    const result = planAd({ ...BRA, shots: swap(3, { onScreen: 'Lasts 72 hours' }) })
    expect(result).toEqual({
      ok: false,
      error: 'The 5 shots were not planned: shot 4 says "72", a number, price, rating or proof word that is not from the brief or sourceText. Fix that and call plan_ad again. Nothing was planned or quoted.',
    })
  })

  it('still refuses a price or a percentage even when its number is in the brief', () => {
    for (const onScreen of ['Only $45', '45% off']) {
      const result = planAd({ ...BRA, shots: swap(3, { onScreen }) })
      expect(result.ok).toBe(false)
      if (!result.ok) expect(result.error).toContain('shot 4 says')
    }
  })
})
