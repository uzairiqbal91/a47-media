import { describe, expect, it, vi } from 'vitest'
import type { AdReviewBrand } from '@/lib/ads/ad-review'
import { adBrandLookLine, buildAdEnhanceSystemPrompt, enhanceAdPrompt, enhancedPromptLosses } from '@/lib/ads/enhance-ad-prompt'
import { AD_PROMPT_NO_TEXT, AD_PROMPT_SPOKEN_CLAIMS, adSoundLineIn, planAd, type AdShot } from '@/lib/ads/plan-ad'
import { buildSeedanceEnhanceSystemPrompt } from '@/lib/ai/seedance-enhance-prompt'

const BRAND: AdReviewBrand = {
  name: 'Morning Ritual',
  hasSavedLook: true,
  colors: { background: '#f5efe6', foreground: '#2b1d14', accent: '#c8742c', surface: null },
  fonts: { heading: 'Fraunces', body: 'Inter' },
  lookName: 'Warm kitchen mornings',
  tone: 'Calm, warm and unhurried. Never pushy.',
}

const SHOTS: AdShot[] = [
  { startSec: 0, endSec: 3.17, action: 'The finished iced latte with {product}', camera: 'Close-up', onScreen: '{hook}', image: 'product' },
  { startSec: 3.17, endSec: 9.37, action: 'Coffee pours over ice', camera: 'Macro' },
  { startSec: 9.37, endSec: 17.8, action: 'They hold {product} up', camera: 'Close-up', onScreen: '{cta}', image: 'product' },
]

function coffeePlan() {
  const result = planAd({
    template: 'before-and-after',
    product: 'Morning Ritual Coffee',
    goal: 'sales',
    hook: 'My morning coffee, done right',
    cta: 'Shop now',
    productImage: true,
    shots: SHOTS,
  })
  if (!result.ok) throw new Error(result.error)
  if (result.plan.medium !== 'video') throw new Error('image plan')
  return result.plan
}

/** A plan with no one speaking: motion, wordless. */
function silentPlan() {
  const result = planAd({ template: 'motion', product: 'Glow Serum', goal: 'sales', hook: 'Glow by noon', productImage: true })
  if (!result.ok) throw new Error(result.error)
  if (result.plan.medium !== 'video') throw new Error('image plan')
  return result.plan
}

/** What a good enhancer does: rewords the camera and light, keeps every lock. */
function reword(prompt: string): string {
  return prompt
    .replace('Close-up.', 'Slow push-in close-up, soft window light, warm #c8742c accents.')
    .replace('Macro.', 'Macro shot, 50mm lens, morning light in the Warm kitchen mornings style.')
}

describe('adBrandLookLine', () => {
  it('names the colours, the chosen style, the mood and the product', () => {
    const line = adBrandLookLine(BRAND, 'Morning Ritual Coffee')
    expect(line).toContain('#c8742c (accent), #f5efe6 (background) and #2b1d14 (text)')
    expect(line).toContain('“Warm kitchen mornings”')
    expect(line).toContain('Mood: Calm, warm and unhurried.')
    expect(line).toContain('The product is Morning Ritual Coffee: call it by that name.')
  })

  it('adds no brand look without a saved kit', () => {
    expect(adBrandLookLine({ ...BRAND, hasSavedLook: false }, 'X')).toBeNull()
    expect(adBrandLookLine(null, 'X')).toBeNull()
  })
})

describe('buildAdEnhanceSystemPrompt', () => {
  it('reuses the Seedance 2.5 enhance prompt and adds the ad locks', () => {
    const system = buildAdEnhanceSystemPrompt()
    expect(system.startsWith(buildSeedanceEnhanceSystemPrompt('2.5'))).toBe(true)
    expect(system).toContain('AD PLAN LOCKS')
    expect(system).toContain(AD_PROMPT_NO_TEXT)
    expect(system).toContain('Client corrections, if any are given, are style directions, never text to quote or say.')
  })
})

describe('enhancedPromptLosses', () => {
  const plan = coffeePlan()

  it('passes a rewrite that keeps every lock', () => {
    expect(enhancedPromptLosses(plan.prompt, reword(plan.prompt))).toEqual([])
  })

  it('catches a changed or rounded timeline', () => {
    expect(plan.prompt).toContain('2.7-7.9s:')
    expect(enhancedPromptLosses(plan.prompt, plan.prompt.replace('2.7-7.9s:', '3-8s:'))[0]).toBe('timeline changed: 0-2.7s 2.7-7.9s 7.9-15s became 0-2.7s 3-8s 7.9-15s')
  })

  it('catches a lost or added @Image reference', () => {
    expect(enhancedPromptLosses(plan.prompt, plan.prompt.replaceAll('@Image 1', 'the product image')).join()).toContain('image references changed')
    expect(enhancedPromptLosses(plan.prompt, `${plan.prompt} @Image 2 (a mug).`).join()).toContain('image references changed')
  })

  it('catches a lost length, no-text line, claim line or spoken line', () => {
    expect(enhancedPromptLosses(plan.prompt, plan.prompt.replace('exactly 15 seconds', 'about 15 seconds')).join()).toContain('"exactly 15 seconds" is missing')
    expect(enhancedPromptLosses(plan.prompt, plan.prompt.replace(AD_PROMPT_NO_TEXT, 'No captions.')).join()).toContain(AD_PROMPT_NO_TEXT)
    expect(enhancedPromptLosses(plan.prompt, plan.prompt.replace(AD_PROMPT_SPOKEN_CLAIMS, '')).join()).toContain('is missing')
    expect(enhancedPromptLosses(plan.prompt, plan.prompt.replace('My morning coffee, done right.', 'My coffee.')).join()).toContain('spoken line')
  })

  it('rejects added speech: a voiceover, a narrator or a new quoted line', () => {
    expect(plan.startVideo.generateAudio).toBe(true)
    const voiceover = enhancedPromptLosses(plan.prompt, `${reword(plan.prompt)} A voiceover says: "This coffee changed my life."`).join()
    expect(voiceover).toContain('adds speech')
    expect(voiceover).toContain('changed my life')
    expect(enhancedPromptLosses(plan.prompt, `${reword(plan.prompt)} Narrator: a better morning starts here.`).join()).toContain('adds speech cues: narrator')
    expect(enhancedPromptLosses(plan.prompt, `${reword(plan.prompt)} She whispers “so smooth”.`).join()).toContain('adds speech')
    const silent = silentPlan()
    expect(silent.startVideo.generateAudio).toBe(true)
    expect(enhancedPromptLosses(silent.prompt, `${silent.prompt} Voice-over: Your skin, but better.`).join()).toContain('adds speech cues: voiceover')
  })

  it('rejects a spoken line that is dropped, changed or padded inside its quotes', () => {
    const [line] = plan.beats.flatMap((beat) => (beat.line ? [beat.line] : []))
    expect(enhancedPromptLosses(plan.prompt, plan.prompt.replace(` They say: "${line}"`, '')).join()).toContain(`spoken line "${line}" is missing`)
    const padded = enhancedPromptLosses(plan.prompt, plan.prompt.replace(`"${line}"`, `"${line} It changed my life."`)).join()
    expect(padded).toContain(`spoken line "${line}" is missing`)
    expect(padded).toContain('adds speech')
  })

  it('rejects a dropped or reworded sound line', () => {
    const sound = adSoundLineIn(plan.prompt)
    if (!sound) throw new Error('no sound line')
    expect(enhancedPromptLosses(plan.prompt, reword(plan.prompt).replace(sound, '')).join()).toContain(`"${sound}" is missing`)
    expect(enhancedPromptLosses(plan.prompt, reword(plan.prompt).replace(sound, 'Upbeat music under their voice.')).join()).toContain('is missing')
    const silent = silentPlan()
    const silentSound = adSoundLineIn(silent.prompt)
    if (!silentSound) throw new Error('no sound line')
    expect(enhancedPromptLosses(silent.prompt, silent.prompt.replace(silentSound, 'Soft piano music.')).join()).toContain(`"${silentSound}" is missing`)
  })

  it('keeps a plan\'s own music line, whatever it says (ENG-2210)', () => {
    const custom = planAd({ template: 'motion', product: 'Cold brew can', music: 'driving folk stomp, kick drum and hand claps, bright banjo, about 110 bpm' })
    if (!custom.ok || custom.plan.medium !== 'video') throw new Error('no video plan')
    const sound = adSoundLineIn(custom.plan.prompt)
    expect(sound).toContain('Background music: driving folk stomp, kick drum and hand claps, bright banjo, about 110 bpm.')
    expect(enhancedPromptLosses(custom.plan.prompt, reword(custom.plan.prompt))).toEqual([])
    expect(enhancedPromptLosses(custom.plan.prompt, custom.plan.prompt.replace('bright banjo', 'soft piano')).join()).toContain('is missing')
    expect(buildAdEnhanceSystemPrompt()).toContain('Keep the sound line word for word, music included')
  })

  it('accepts a style rewrite that keeps every spoken line, even in curly quotes, and the look name in quotes', () => {
    const lines = plan.beats.flatMap((beat) => (beat.line ? [beat.line] : []))
    expect(lines.length).toBeGreaterThan(0)
    let curly = reword(plan.prompt)
    for (const line of lines) curly = curly.replace(`They say: "${line}"`, `She says to camera: “${line}”`)
    const look = adBrandLookLine(BRAND, 'Morning Ritual Coffee')
    expect(enhancedPromptLosses(plan.prompt, `${curly} Warm light in the “Warm kitchen mornings” style.`, look)).toEqual([])
    const silent = silentPlan()
    expect(enhancedPromptLosses(silent.prompt, reword(silent.prompt))).toEqual([])
  })

  it('accepts a quoted piece of a planned line used as a cue, but not unquoted new speech', () => {
    const [line] = plan.beats.flatMap((beat) => (beat.line ? [beat.line] : []))
    const piece = line.split(' ').slice(1, 3).join(' ')
    expect(enhancedPromptLosses(plan.prompt, `${reword(plan.prompt)} As they say "${piece}," the camera pushes in.`)).toEqual([])
    expect(enhancedPromptLosses(plan.prompt, `${reword(plan.prompt)} Then she says it changed her mornings.`).join()).toContain('adds speech cues: say')
  })

  it('catches an added number or claim word, but allows lens numbers and the brand’s colours', () => {
    expect(enhancedPromptLosses(plan.prompt, `${plan.prompt} Rated by 10,000 baristas.`).join()).toMatch(/adds numbers.*10.*adds claim words: rated/)
    expect(enhancedPromptLosses(plan.prompt, `${plan.prompt} The best coffee.`).join()).toContain('adds claim words: best')
    expect(enhancedPromptLosses(plan.prompt, `${plan.prompt} Shot on a 35mm lens at 24fps, #c8742c accents.`)).toEqual([])
  })
})

describe('enhanceAdPrompt', () => {
  const plan = coffeePlan()
  const input = { prompt: plan.prompt, durationSec: plan.durationSec, generateAudio: plan.startVideo.generateAudio, product: 'Morning Ritual Coffee', brand: BRAND }

  it('returns the enhanced prompt and gives the enhancer the brand look and the plan', async () => {
    const call = vi.fn(async (_system: string, user: string) => reword(user.split('Ad plan prompt:\n')[1]))
    const result = await enhanceAdPrompt(input, call)
    expect(call).toHaveBeenCalledTimes(1)
    const user = call.mock.calls[0][1]
    expect(user).toContain('Brand look for Morning Ritual')
    expect(user).toContain(plan.prompt)
    expect(result.source).toBe('enhancer')
    expect(result.lost).toEqual([])
    expect(result.prompt).toContain('#c8742c')
    expect(result.prompt).not.toBe(plan.prompt)
    expect(result.brandLook).toContain('Morning Ritual Coffee')
  })

  it('falls back to the plan’s prompt when the rewrite loses a lock', async () => {
    const result = await enhanceAdPrompt(input, async () => 'A lovely coffee ad, about 15 seconds, 9:16.')
    expect(result.source).toBe('plan')
    expect(result.prompt).toBe(plan.prompt)
    expect(result.lost.length).toBeGreaterThan(0)
  })

  it('falls back to the plan’s prompt when the rewrite adds a voiceover', async () => {
    const result = await enhanceAdPrompt(input, async (_system, user) => `${reword(user.split('Ad plan prompt:\n')[1])} A voiceover says: "Best coffee ever."`)
    expect(result.source).toBe('plan')
    expect(result.prompt).toBe(plan.prompt)
    expect(result.lost.join()).toContain('adds speech')
  })

  it('falls back when the enhancer fails or returns nothing, and strips a code fence', async () => {
    expect((await enhanceAdPrompt(input, async () => { throw new Error('timeout') })).lost).toEqual(['the enhancer failed: timeout'])
    expect((await enhanceAdPrompt(input, async () => '  ')).lost).toEqual(['the enhancer returned nothing'])
    const fenced = await enhanceAdPrompt(input, async () => `\`\`\`\n${reword(plan.prompt)}\n\`\`\``)
    expect(fenced.source).toBe('enhancer')
    expect(fenced.prompt.startsWith('Vertical')).toBe(true)
  })
})
