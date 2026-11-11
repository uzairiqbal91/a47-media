import { describe, expect, it } from 'vitest'
import { z } from 'zod'

import {
  GOALS,
  HOOK_PATTERN_IDS,
  INVENTED_CLAIM,
  PLAN_AD_DURATION,
  STYLE_IDS,
  TEMPLATE_IDS,
  TEMPLATE_STYLES,
  buildRecipe,
  normaliseRecipe,
  planAdBrief,
  summariseRecipe,
} from '../breakdown-recipe.mjs'

function briefOf<T>(brief: T | null): T {
  if (brief == null) throw new Error('expected a plan_ad brief')
  return brief
}

function shotsOf(brief: { shots?: Array<{ startSec: number, endSec: number, action: string, camera: string, onScreen?: string, image?: string }> } | null) {
  const shots = briefOf(brief).shots
  if (!shots) throw new Error('expected shots on the plan_ad brief')
  return shots
}

// plan_ad's input schema, as `adBriefSchema` in src/app/api/mcp/route.ts on
// fish/eng-1842-ad-template-style-library. Strict, so a field plan_ad does not take fails here.
const planAdInput = z
  .object({
    template: z.enum(TEMPLATE_IDS as [string, ...string[]]),
    style: z.enum(STYLE_IDS as [string, ...string[]]).optional(),
    product: z.string().trim().min(1).max(120),
    problem: z.string().trim().max(200).optional(),
    hook: z.string().trim().max(200).optional(),
    offer: z.string().trim().max(200).optional(),
    cta: z.string().trim().max(120).optional(),
    claim: z.string().trim().max(200).optional(),
    goal: z.enum(GOALS as [string, ...string[]]),
    styleSetId: z.string().trim().uuid().optional(),
    person: z.string().trim().max(300).optional(),
    durationSec: z.number().int().min(PLAN_AD_DURATION.min).max(PLAN_AD_DURATION.max).optional(),
    hookPattern: z.enum(HOOK_PATTERN_IDS as [string, ...string[]]).optional(),
    personImage: z.boolean().optional(),
    productImage: z.boolean().optional(),
    // ENG-1944's `shots` (src/app/api/mcp/route.ts on
    // ken/eng-1944-plan_ad-use-the-competitor-ads-measured-shots-and-pace-from). Copied until it merges.
    shots: z
      .array(
        z
          .object({
            startSec: z.number().min(0).max(120),
            endSec: z.number().min(0).max(120),
            action: z.string().trim().min(1).max(300),
            camera: z.string().trim().min(1).max(120),
            onScreen: z.string().trim().max(120).optional(),
            image: z.enum(['person', 'product']).optional(),
          })
          .strict(),
      )
      .min(1)
      .max(40)
      .optional(),
  })
  .strict()

const row = {
  category: 'coffee',
  source: 'meta',
  advertiser: 'Dunkin',
  media_type: 'VIDEO',
  link: 'https://example.com/ad/1',
  text: 'pov: you snoozed the alarm but we have your back',
  cta: 'Order now',
  labels: { templateId: 'pov' },
}

const measured = {
  shots: [
    { n: 1, startSec: 0, endSec: 2.5 },
    { n: 2, startSec: 2.5, endSec: 7 },
    { n: 3, startSec: 7, endSec: 14.2 },
  ],
  lengthSeconds: 14.2,
  kind: 'video' as const,
}

function rawAnswer(ourVersion: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) {
  return {
    cast: 'one person',
    shots: [
      { n: 1, shows: 'alarm clock, person groans', camera: 'handheld', transition: 'jump cut' },
      { n: 2, shows: 'hand grabs a cup', camera: 'close-up', transition: 'hard cut' },
      { n: 3, shows: 'person smiles with the cup', camera: 'medium', transition: 'none' },
    ],
    transcript: [],
    onScreenText: [{ startSec: 0, endSec: 2.5, text: 'pov: you snoozed the alarm but we have your back', style: 'caption' }],
    sound: { source: 'trending sound', music: 'upbeat pop', effects: [], energy: 'high' },
    structure: {
      hook: { startSec: 0, endSec: 2.5, what: 'pov caption over a groggy morning' },
      beats: [
        { job: 'hook', startSec: 0, endSec: 2.5 },
        { job: 'demo', startSec: 2.5, endSec: 7 },
        { job: 'proof', startSec: 7, endSec: 12 },
        { job: 'cta', startSec: 12, endSec: 14.2 },
      ],
      productMomentsSec: [2.5],
      offer: { atSec: null, what: null },
      cta: { atSec: 12, what: 'Order now' },
    },
    template: { id: 'pov', confidence: 0.9, why: 'pov caption, product saves the moment' },
    howToMake: [
      { n: 1, with: 'Seedance 2.5', note: 'handheld morning' },
      { n: 2, with: 'Seedance 2.5', note: 'hand grabs the bag' },
      { n: 3, with: 'Seedance 2.5', note: 'smile with a mug' },
    ],
    ourVersion: {
      oneLiner: 'A late morning turns around with one good brew.',
      goal: 'awareness',
      hookPattern: 'H1',
      style: 'phone-ugc',
      hook: 'you missed the bus and the kettle is your only friend',
      problem: 'groggy mornings',
      person: 'A man in his late twenties in a hoodie, messy hair',
      script: [],
      onScreen: [{ startSec: 0, endSec: 2.5, text: 'pov: you missed the bus' }],
      shots: [{ n: 1, startSec: 0, endSec: 2.5, shows: 'groggy kitchen' }],
      cta: 'Get a bag.',
      ...ourVersion,
    },
    ...extra,
  }
}

describe('plan_ad brief from a recipe', () => {
  it('builds a brief plan_ad accepts as is', () => {
    const recipe = buildRecipe(rawAnswer(), row, measured)
    const { brief, fillFromBrief, removed } = recipe.planAd
    expect(planAdInput.safeParse(brief).success).toBe(true)
    expect(brief).toEqual({
      template: 'pov',
      style: 'phone-ugc',
      product: "our test brand's bag of bold ground coffee",
      goal: 'awareness',
      hookPattern: 'H1',
      durationSec: 14,
      hook: 'you missed the bus and the kettle is your only friend',
      problem: 'groggy mornings',
      cta: 'Get a bag.',
      person: 'A man in his late twenties in a hoodie, messy hair',
      productImage: true,
    })
    expect(fillFromBrief).toEqual(['offer', 'claim'])
    expect(removed).toEqual([])
  })

  it('never fills offer or claim, even when the model writes them', () => {
    const recipe = buildRecipe(rawAnswer({ offer: 'Buy one get one', claim: 'Smoothest brew' }), row, measured)
    expect(recipe.planAd.brief).not.toHaveProperty('offer')
    expect(recipe.planAd.brief).not.toHaveProperty('claim')
  })

  it('drops any brief line with a number, price, rating or proof word', () => {
    const recipe = buildRecipe(
      rawAnswer({ hook: 'Rated 5 stars by our fans', problem: 'the best fix for tired mornings', cta: 'Get 20% off' }),
      row,
      measured,
    )
    const { brief, removed } = recipe.planAd
    expect(brief).not.toHaveProperty('hook')
    expect(brief).not.toHaveProperty('problem')
    expect(brief).not.toHaveProperty('cta')
    expect(removed.map((r: { field: string }) => r.field)).toEqual(['hook', 'problem', 'cta'])
    expect(planAdInput.safeParse(brief).success).toBe(true)
  })

  it("keeps a hook that repeats the competitor's words and names the advertiser (no copy check)", () => {
    const hook = 'pov: you snoozed the alarm but Dunkin has your back'
    const recipe = buildRecipe(rawAnswer({ hook }), row, measured)
    expect(recipe).not.toHaveProperty('copyCheck')
    expect(recipe.ourVersion.hook).toBe(hook)
    expect(recipe.planAd.brief?.hook).toBe(hook)
    expect(recipe.planAd.removed).toEqual([])
    expect(planAdInput.safeParse(recipe.planAd.brief).success).toBe(true)
  })

  it('still slots an invented claim in a copied line, and keeps it out of the brief', () => {
    const recipe = buildRecipe(rawAnswer({ hook: 'Dunkin has your back, the number one coffee for $6' }), row, measured)
    expect(recipe.ourVersion.hook).toBe('Dunkin has your back, the [claim from brief] coffee for [offer from brief]')
    expect(recipe.claimCheck.passed).toBe(false)
    expect(recipe.planAd.brief).not.toHaveProperty('hook')
    expect(recipe.planAd.removed.map((r: { field: string }) => r.field)).toContain('hook')
  })

  it('drops H4 on a template with no one on camera', () => {
    const recipe = buildRecipe(
      rawAnswer({ hookPattern: 'H4', style: 'clean-studio' }, { cast: 'hands only', template: { id: 'texture', confidence: 0.9 } }),
      { ...row, labels: { templateId: 'texture' } },
      measured,
    )
    expect(briefOf(recipe.planAd.brief).template).toBe('texture')
    expect(briefOf(recipe.planAd.brief)).not.toHaveProperty('hookPattern')
    expect(briefOf(recipe.planAd.brief)).not.toHaveProperty('person')
    expect(recipe.planAd.notes.join(' ')).toMatch(/H4 .* needs someone on camera/)
  })

  it("falls back to the template's first style when the pick does not fit", () => {
    const recipe = buildRecipe(rawAnswer({ style: 'bold-motion' }), row, measured)
    expect(briefOf(recipe.planAd.brief).style).toBe(TEMPLATE_STYLES.pov[0])
    expect(recipe.planAd.notes.join(' ')).toMatch(/bold-motion is not one of POV's styles/)
  })

  it('clamps the length to 6-20 s for most templates and says so', () => {
    const long = buildRecipe(rawAnswer(), row, { ...measured, lengthSeconds: 34 })
    expect(briefOf(long.planAd.brief).durationSec).toBe(20)
    expect(long.planAd.notes.join(' ')).toMatch(/runs 34s/)
    const short = buildRecipe(rawAnswer(), row, { ...measured, lengthSeconds: 4 })
    expect(briefOf(short.planAd.brief).durationSec).toBe(6)
  })

  it('lets talking head and presenter run to 30 s (ENG-1951)', () => {
    const talking = buildRecipe(rawAnswer({}, { template: { id: 'talking-head', confidence: 0.9 } }), row, { ...measured, lengthSeconds: 34 })
    expect(briefOf(talking.planAd.brief).template).toBe('talking-head')
    expect(briefOf(talking.planAd.brief).durationSec).toBe(30)
    expect(talking.planAd.notes.join(' ')).toMatch(/plan_ad takes 6-30s for Talking head/)
    const sameLengthPov = buildRecipe(rawAnswer(), row, { ...measured, lengthSeconds: 26 })
    expect(briefOf(sameLengthPov.planAd.brief).durationSec).toBe(20)
  })

  it('defaults the goal to sales and notes a hook picked for another goal', () => {
    const recipe = buildRecipe(rawAnswer({ goal: null }), row, measured)
    expect(briefOf(recipe.planAd.brief).goal).toBe('sales')
    expect(recipe.planAd.notes.join(' ')).toMatch(/H1 POV moment suits awareness ads; this one is for sales/)
  })

  it('makes no brief for a still or with no template match', () => {
    const still = buildRecipe(rawAnswer(), row, { shots: [], lengthSeconds: null, kind: 'still', frameCount: 1 })
    expect(still.planAd.brief).toBeNull()
    const noMatch = planAdBrief({ kind: 'video', template: { id: null }, shots: [], howToMake: [], ourVersion: {} })
    expect(noMatch.brief).toBeNull()
  })

  it('lists what the recipe knows that plan_ad cannot take', () => {
    const recipe = buildRecipe(
      rawAnswer(
        {},
        {
          cast: 'two people',
          howToMake: [
            { n: 1, with: 'Seedance 2.5' },
            { n: 2, with: 'Kling 3.0' },
            { n: 3, with: 'Power Studio: Product Hero' },
          ],
        },
      ),
      row,
      measured,
    )
    const notCarried = recipe.planAd.notCarried.join(' ')
    expect(notCarried).not.toMatch(/measured shots/)
    expect(notCarried).toMatch(/Transitions: jump cut/)
    expect(notCarried).toMatch(/trending sound, upbeat pop/)
    expect(notCarried).toMatch(/Shots 2, 3: Kling 3.0, Power Studio: Product Hero\. plan_ad writes for Seedance 2.5 only/)
    expect(notCarried).toMatch(/Two people on camera/)
  })

  it('reads the new our-version fields loosely and rejects unknown values', () => {
    const recipe = normaliseRecipe(rawAnswer({ hookPattern: 'h3', style: 'neon', goal: 'Sales' }), measured)
    expect(recipe.ourVersion.hookPattern).toBe('H3')
    expect(recipe.ourVersion.style).toBeNull()
    expect(recipe.ourVersion.goal).toBe('sales')
  })

  it('puts the brief in the readable summary', () => {
    const recipe = buildRecipe(rawAnswer(), row, measured)
    expect(summariseRecipe(recipe, row)).toMatch(/plan_ad: pov · phone-ugc · H1 · awareness · 14s\. From the client's brief: offer, claim\./)
  })

  it("uses the same claim words as Fish's plan-ad test", () => {
    for (const bad of ['20% off', '$5', 'clinically proven', 'the best', '#1 brew', 'doctor approved', '4.8 stars']) {
      expect(INVENTED_CLAIM.test(bad)).toBe(true)
    }
    expect(INVENTED_CLAIM.test('Get a bag.')).toBe(false)
  })
})

// Coffee 1, @mo.farns kitchen how-to (ENG-1832 plan v2, C1): 13 shots measured over 17.8 s, with
// "our version" as saved on staging (6 Nov).
const COFFEE_1_CUTS = [0, 3.17, 4.6, 5.63, 7.47, 8.47, 9.37, 10.2, 11.17, 12.2, 13.17, 14.7, 16.23, 17.8]
const COFFEE_1_OURS = [
  'Hand lifts a ceramic mug topped with thick golden crema above a wooden counter.',
  'Hand dips a metal spoon into our open bag of bold ground coffee.',
  'Spoon tips dark ground coffee into a clean ceramic brewer mug.',
  'Second heaping spoonful drops into the mug beside our coffee bag.',
  'Glass carafe pours a small splash of cool water over the dark grounds.',
  'Carafe pulls back as the grounds absorb the water.',
  'Handheld whisk spins the wet coffee concentrate into a velvety foam.',
  'Whisk lifts out, leaving a glossy tan layer in the mug.',
  'Hand pours a ribbon of fresh milk into the foamed coffee base.',
  'Matte black kettle begins pouring steaming water into the cup.',
  'Hot water fills the mug as thick foam rises to the rim.',
  'Spoon gives the foamy top a gentle circular stir.',
  'Hand raises the finished frothy mug toward the lens for a cheers.',
]
const coffee1Row = { ...row, advertiser: 'mo.farns', source: 'tiktok', text: 'the only way to make coffee', cta: null, labels: { templateId: 'before-and-after' } }
const coffee1Measured = {
  shots: COFFEE_1_CUTS.slice(0, -1).map((startSec, i) => ({ n: i + 1, startSec, endSec: COFFEE_1_CUTS[i + 1] })),
  lengthSeconds: 17.8,
  kind: 'video' as const,
}
function coffee1(ourVersion: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) {
  return rawAnswer(
    {
      hookPattern: 'H3',
      style: 'matched-cut',
      hook: 'Stop ruining your morning brew, do this instead',
      problem: null,
      person: null,
      cta: 'Grab a bag and try this tomorrow morning',
      shots: COFFEE_1_OURS.map((shows, i) => ({ n: i + 1, startSec: COFFEE_1_CUTS[i], endSec: COFFEE_1_CUTS[i + 1], shows })),
      onScreen: [
        { startSec: 0, endSec: 3.2, text: 'Stop ruining your morning brew, do this instead' },
        { startSec: 3.2, endSec: 7.5, text: 'Scoop the bold grounds' },
        { startSec: 7.5, endSec: 9.4, text: 'Cool water splash first (the secret)' },
        { startSec: 9.4, endSec: 11.2, text: 'Whip the base' },
        { startSec: 11.2, endSec: 12.2, text: 'Dash of milk' },
        { startSec: 12.2, endSec: 14.7, text: 'Top with hot water' },
        { startSec: 14.7, endSec: 16.2, text: 'Slow swirl' },
        { startSec: 16.2, endSec: 17.8, text: 'Sip the difference' },
      ],
      ...ourVersion,
    },
    {
      cast: 'hands only',
      shots: COFFEE_1_OURS.map((_, i) => ({ n: i + 1, shows: 'kitchen step', camera: 'top-down', transition: i === 12 ? 'none' : 'jump cut' })),
      onScreenText: [{ startSec: 0, endSec: 3.2, text: 'The ONLY way to make coffee', style: 'headline' }],
      structure: {
        hook: { startSec: 0, endSec: 3.2, what: 'Finished frothy mug first' },
        beats: [
          { job: 'hook', startSec: 0, endSec: 3.2 },
          { job: 'demo', startSec: 3.2, endSec: 16.2 },
          { job: 'proof', startSec: 16.2, endSec: 17.8 },
        ],
        productMomentsSec: [3.2, 4.6, 5.6],
        offer: { atSec: null, what: null },
        cta: { atSec: null, what: null },
      },
      template: { id: 'before-and-after', confidence: 0.6, why: 'result first, then the steps' },
      howToMake: [],
      ...extra,
    },
  )
}

describe('plan_ad shots from the measured cuts (ENG-1944)', () => {
  it('turns Coffee 1 into 13 valid shots on its measured cuts', () => {
    const recipe = buildRecipe(coffee1(), coffee1Row, coffee1Measured)
    const { brief, notes, notCarried } = recipe.planAd
    expect(planAdInput.safeParse(brief).success).toBe(true)
    const shots = shotsOf(brief)
    expect(shots).toHaveLength(13)
    expect(shots.map((s: { startSec: number }) => s.startSec)).toEqual(COFFEE_1_CUTS.slice(0, -1))
    expect(shots.at(-1)?.endSec).toBe(17.8)
    // Shot 1: the result, captioned with our hook (plan_ad's two opening rules).
    expect(shots[0]).toMatchObject({ camera: 'top-down', onScreen: 'Stop ruining your morning brew, do this instead' })
    expect(shots[0].action).toMatch(/^The result: /)
    // Captions land on the shot they start in, rounded times and all.
    expect(shots[1].onScreen).toBe('Scoop the bold grounds')
    expect(shots[6].onScreen).toBe('Whip the base')
    expect(shots[12].onScreen).toBe('Sip the difference')
    // Product moments and "our" mark the product shots; the last shot gets it for the close.
    expect(shots[1].image).toBe('product')
    expect(shots[12]).toMatchObject({ image: 'product' })
    expect(shots[12].action).toMatch(/\{product\} in frame for the call to action/)
    expect(notes.join(' ')).toMatch(/Shot 13 gets the product in frame/)
    expect(notCarried.join(' ')).not.toMatch(/measured shots/)
    for (const s of shots) expect(INVENTED_CLAIM.test(`${s.action} ${s.onScreen ?? ''}`)).toBe(false)
  })

  it('keeps slot lines out of the captions', () => {
    const recipe = buildRecipe(
      coffee1({ onScreen: [{ startSec: 0, endSec: 3.2, text: 'Ours' }, { startSec: 3.2, endSec: 7.5, text: '[offer from brief] this week' }] }),
      coffee1Row,
      coffee1Measured,
    )
    const shots = shotsOf(recipe.planAd.brief)
    expect(shots[0].onScreen).toBe('Ours')
    expect(shots[1].onScreen).toBeUndefined()
    expect(JSON.stringify(shots)).not.toMatch(/from brief/)
  })

  it('uses the hook as the caption when only the competitor had text on shot 1', () => {
    const recipe = buildRecipe(coffee1({ onScreen: [] }), coffee1Row, coffee1Measured)
    expect(shotsOf(recipe.planAd.brief)[0].onScreen).toBe('{hook}')
  })

  it('captions shot 1 with the hook line when nobody had text there, and says so', () => {
    const recipe = buildRecipe(coffee1({ onScreen: [] }, { onScreenText: [] }), coffee1Row, coffee1Measured)
    const { brief, notes } = recipe.planAd
    expect(shotsOf(brief)[0].onScreen).toBe('{hook}')
    expect(briefOf(brief).hook).toBe('Stop ruining your morning brew, do this instead')
    expect(planAdInput.safeParse(brief).success).toBe(true)
    expect(notes.join(' ')).toMatch(/Shot 1 had no on-screen text, so it carries the hook line/)
  })

  it('matches claim words as whole words: "hydrated" is not "rated"', () => {
    for (const shows of ['Skin looks hydrated after one swipe', 'Hydrating gel on the cheek', 'A rejuvenated glow', 'A decorated cup', 'A quick preview of the bag']) {
      const ours = COFFEE_1_OURS.map((x, i) => ({ n: i + 1, startSec: COFFEE_1_CUTS[i], endSec: COFFEE_1_CUTS[i + 1], shows: i === 4 ? shows : x }))
      expect(shotsOf(buildRecipe(coffee1({ shots: ours }), coffee1Row, coffee1Measured).planAd.brief)).toHaveLength(13)
      expect(INVENTED_CLAIM.test(shows)).toBe(false)
    }
    for (const claim of ['rated 5 stars', 'The top-rated serum', 'Rated by derms', 'Five-star ratings', 'Doctors love it', 'Guaranteed glow', 'Unproven? Proven.']) {
      expect(INVENTED_CLAIM.test(claim)).toBe(true)
    }
  })

  it('leaves shots out and says why when shot 1 has no caption', () => {
    const recipe = buildRecipe(
      coffee1({ hook: null, onScreen: [{ startSec: 0, endSec: 3.2, text: '[offer from brief]' }] }),
      coffee1Row,
      coffee1Measured,
    )
    expect(briefOf(recipe.planAd.brief).shots).toBeUndefined()
    expect(recipe.planAd.notes.join(' ')).toMatch(/template's own beat timings: shot 1 has no on-screen text/)
  })

  it('leaves shots out when the last shot cannot show the product', () => {
    const recipe = buildRecipe(coffee1({ cta: null }), coffee1Row, coffee1Measured)
    expect(briefOf(recipe.planAd.brief).shots).toBeUndefined()
    expect(recipe.planAd.notes.join(' ')).toMatch(/the last shot does not show the product/)
  })

  it('leaves shots out when a shot needs a claim, or trips the claim words', () => {
    const slot = COFFEE_1_OURS.map((shows, i) => ({ n: i + 1, startSec: COFFEE_1_CUTS[i], endSec: COFFEE_1_CUTS[i + 1], shows: i === 4 ? '[claim from brief] in every cup' : shows }))
    expect(buildRecipe(coffee1({ shots: slot }), coffee1Row, coffee1Measured).planAd.notes.join(' ')).toMatch(/shot 5 needs an offer or claim/)
    const rated = slot.map((s, i) => (i === 4 ? { ...s, shows: 'Top-rated grounds bloom' } : s))
    expect(buildRecipe(coffee1({ shots: rated }), coffee1Row, coffee1Measured).planAd.notes.join(' ')).toMatch(/finds "rated" in our version of shot 5/)
  })

  it('leaves one continuous shot to the template', () => {
    const one = { shots: [{ n: 1, startSec: 0, endSec: 10 }], lengthSeconds: 10, kind: 'video' as const }
    const recipe = buildRecipe(rawAnswer(), row, one)
    expect(briefOf(recipe.planAd.brief).shots).toBeUndefined()
    expect(recipe.planAd.notes.join(' ')).toMatch(/one continuous shot/)
  })
})
