/**
 * @vitest-environment node
 */
import { describe, expect, it, vi } from 'vitest'
import {
  AD_HOOK_SHAPES,
  adHookSystemPrompt,
  adHookUserPrompt,
  adVoiceIsCalm,
  checkAdHook,
  plainAdHook,
  writeAdHooks,
  type AdHookRequest,
} from '@/lib/ads/ad-hook-writer'

const CALM = { sound: 'Calm, plain and friendly. A little dry.', audience: 'City walkers', avoid: 'No hype, no discount talk, no exclamation marks.' }

const REQUEST: AdHookRequest = {
  product: "Men's Tree Runner 2",
  category: 'footwear',
  labelText: null,
  pageNote: 'Light, breathable sneakers for walking all day.',
  claim: 'Made with eucalyptus fibre.',
  voice: CALM,
  slots: [
    { templateName: 'Reveal', pattern: { name: 'Bold claim', opening: 'One short claim as a headline.', onScreen: '{claim}' } },
  ],
}

describe('checkAdHook', () => {
  it('keeps a short line and strips wrapping quotes', () => {
    expect(checkAdHook('"Most people get this completely wrong…"', REQUEST)).toBe('Most people get this completely wrong…')
  })

  it('drops a line that invents a number, a result or a proof word', () => {
    expect(checkAdHook('I tested this for 30 days', REQUEST)).toBeNull()
    expect(checkAdHook('The best sneaker you will own', REQUEST)).toBeNull()
    expect(checkAdHook('Clinically comfier than yours', REQUEST)).toBeNull()
  })

  it('lets the product name and the brand claim through, numbers and all', () => {
    expect(checkAdHook("Nobody talks about the Men's Tree Runner 2", REQUEST)).toBe("Nobody talks about the Men's Tree Runner 2")
  })

  it('drops long, multi-line, linked, tagged or emoji lines', () => {
    expect(checkAdHook('This is a very long line that keeps going past the ten word limit', REQUEST)).toBeNull()
    expect(checkAdHook('Line one\nline two', REQUEST)).toBeNull()
    expect(checkAdHook('See allbirds.com now', REQUEST)).toBeNull()
    expect(checkAdHook('Walk more #comfy', REQUEST)).toBeNull()
    expect(checkAdHook('Walk more 👟', REQUEST)).toBeNull()
    expect(checkAdHook(42, REQUEST)).toBeNull()
  })

  it('drops an exclamation mark when the voice rules them out', () => {
    expect(checkAdHook('Stop walking in the wrong shoes!', REQUEST)).toBeNull()
    expect(checkAdHook('Stop walking in the wrong shoes!', { ...REQUEST, voice: { sound: 'Loud' } })).toBe('Stop walking in the wrong shoes!')
  })
})

describe('plainAdHook', () => {
  it('is the product name as a sentence', () => {
    expect(plainAdHook("Men's Tree Runner")).toBe("Men's Tree Runner.")
  })

  it('cuts a long name at a word', () => {
    const line = plainAdHook('The Extremely Long Product Name That Goes On And On And On Forever More')
    expect(line.length).toBeLessThanOrEqual(60)
    expect(line.endsWith('.')).toBe(true)
    expect(line).not.toMatch(/\s\.$/)
  })
})

describe('writeAdHooks', () => {
  it('asks once with the voice, the never-say list and the opening, and returns one line per ad', async () => {
    const call = vi.fn(async () => JSON.stringify({ hooks: ['Most people walk in this completely wrong…'] }))
    const hooks = await writeAdHooks(REQUEST, { call })
    expect(hooks).toEqual(['Most people walk in this completely wrong…'])
    expect(call).toHaveBeenCalledTimes(1)
    const [system, user] = call.mock.calls[0] as unknown as [string, string]
    expect(system).toContain(AD_HOOK_SHAPES[0])
    expect(system).toContain('Never invent a fact')
    expect(user).toContain('How it sounds: Calm, plain and friendly.')
    expect(user).toContain('Never say: No hype')
    expect(user).toContain('Opening: Bold claim')
    expect(user).toContain("The brand's own claim (the only claim you may use): Made with eucalyptus fibre.")
  })

  it('reads JSON wrapped in prose', async () => {
    const call = vi.fn(async () => 'Here you go: {"hooks": ["This looks simple, but it is not…"]} done')
    expect(await writeAdHooks(REQUEST, { call })).toEqual(['This looks simple, but it is not…'])
  })

  it('drops a line that breaks a rule and a repeated line, keeping the others', async () => {
    const slots = [REQUEST.slots[0]!, { templateName: 'Motion' }, { templateName: 'Unboxing' }]
    const call = vi.fn(async () => JSON.stringify({ hooks: ['Unpopular opinion, but…', 'I tested this for 30 days', 'unpopular opinion, but…'] }))
    expect(await writeAdHooks({ ...REQUEST, slots }, { call })).toEqual(['Unpopular opinion, but…', null, null])
  })

  it('never throws: a failed or empty call is a miss for every ad', async () => {
    expect(await writeAdHooks(REQUEST, { call: vi.fn(async () => { throw new Error('timeout') }) })).toEqual([null])
    expect(await writeAdHooks(REQUEST, { call: vi.fn(async () => 'not json') })).toEqual([null])
  })

  it('makes no model call without a key', async () => {
    const saved = process.env.OPENROUTER_API_KEY
    delete process.env.OPENROUTER_API_KEY
    try {
      expect(await writeAdHooks(REQUEST)).toEqual([null])
    } finally {
      if (saved !== undefined) process.env.OPENROUTER_API_KEY = saved
    }
  })

  it('tells the writer a pov opening is shown after "pov:"', () => {
    const user = adHookUserPrompt({ ...REQUEST, slots: [{ templateName: 'POV', pattern: { name: 'POV moment', opening: 'A moment.', onScreen: 'pov: {hook}' } }] })
    expect(user).toContain('shown after "pov:"')
    expect(adHookSystemPrompt()).toContain('At most 10 words')
  })
})

describe('adVoiceIsCalm', () => {
  it('is calm for a quiet voice, even one that says "no hype"', () => {
    expect(adVoiceIsCalm({ sound: 'Calm, plain and friendly. A little dry.' })).toBe(true)
    expect(adVoiceIsCalm({ sound: 'Calm, confident, a little dry. Never hype.' })).toBe(true)
    expect(adVoiceIsCalm({ sound: 'Quiet and tactile, not bold or loud.' })).toBe(true)
  })

  it('is not calm for a loud voice', () => {
    expect(adVoiceIsCalm({ sound: 'Bold, playful and cheeky.' })).toBe(false)
    expect(adVoiceIsCalm({ sound: 'High-energy and punchy' })).toBe(false)
    expect(adVoiceIsCalm({ sound: 'Never stuffy, bold and playful' })).toBe(false)
  })

  it('is unknown with no voice', () => {
    expect(adVoiceIsCalm(null)).toBeNull()
    expect(adVoiceIsCalm({ sound: '  ', avoid: 'No hype' })).toBeNull()
  })
})
