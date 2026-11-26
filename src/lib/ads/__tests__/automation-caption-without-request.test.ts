/**
 * ENG-2406: an ad or Reel automation whose instruction asks for no caption still saves one. Kettle & Co's
 * brief gives only "Claims for the post caption only, never on screen: …" and a send line, so ENG-2303
 * wrote nothing and Autopilot would hold the Reel. The caption says those claims word for word, ends on
 * the send line, then the brand's own hashtags, unless the brief says "No hashtags".
 */
import { describe, expect, it, vi } from 'vitest'
import {
  automationCaptionPlan,
  brandHashtags,
  checkPostCaption,
  defaultCaptionRules,
  postCaptionUserPrompt,
  writePostCaption,
  type PostCaptionRequest,
} from '@/lib/ads/automation-post-caption'
import { asksForNoHashtags, captionClaims, sendLineIn } from '@/lib/ads/brief-from-instruction'
import { NO_CAPTION_RULES } from '@/lib/mcp/post-it-caption'
import { KETTLE_INSTRUCTION } from './fixtures/kettle-instruction'

const SEND = 'Save it or send it to someone.'
const CLAIMS = [
  'Dark chocolate, toasted almond, a little dried cherry.',
  'Specialty-grade beans, roasted medium.',
  'Steeped in cold water for 24 hours.',
]
const VOICE = { sound: 'Dry, warm and unhurried. Sign off with #KettleAndCo #ColdBrewHour.', audience: 'People who take their coffee slowly.', avoid: 'No hype.' }

/** A Vale & Loom-style brief: it asks for the caption, and says no hashtags. */
const VALE_AND_LOOM = 'Organic Reel for Vale & Loom linen. Open on the fabric. Hands folding only. '
  + 'Write the Instagram caption and save it on the piece: who it is for, the weave, one care line. '
  + 'End with: Save it or send it to someone. No hashtags.'
const VALE_CAPTION = { rules: 'Who it is for, the weave, one care line.', ending: SEND }

const reply = (caption: string) => JSON.stringify({ caption })
const clean = async () => '{"breaks":[]}'

function kettleRequest(over: Partial<PostCaptionRequest> = {}): PostCaptionRequest {
  return {
    ...automationCaptionPlan({ instruction: KETTLE_INSTRUCTION, send: SEND, voice: VOICE }),
    product: 'Kettle & Co Signature cold brew',
    brandName: 'Kettle & Co',
    promise: null,
    send: null,
    voice: VOICE,
    avoid: ['faces', 'pours', 'health claims'],
    rules: NO_CAPTION_RULES,
    instruction: KETTLE_INSTRUCTION,
    ...over,
  }
}

describe('ENG-2406 reading the instruction', () => {
  it('reads Kettle & Co\'s three caption claims word for word, its send line, and no "No hashtags"', () => {
    expect(captionClaims(KETTLE_INSTRUCTION)).toEqual(CLAIMS)
    expect(sendLineIn(KETTLE_INSTRUCTION)).toBe(SEND)
    expect(asksForNoHashtags(KETTLE_INSTRUCTION)).toBe(false)
  })

  it('reads "No hashtags" in its usual wordings, and never a brief without it', () => {
    expect(asksForNoHashtags(VALE_AND_LOOM)).toBe(true)
    expect(asksForNoHashtags('Caption: two lines, without any hashtags.')).toBe(true)
    expect(asksForNoHashtags('Never use hashtags.')).toBe(true)
    expect(asksForNoHashtags('Hashtags: none.')).toBe(true)
    expect(asksForNoHashtags('End with two hashtags.')).toBe(false)
  })

  it('quotes the instruction rules out are never claims to say', () => {
    expect(captionClaims('Avoid claims in the caption like: "clinically proven", "100% organic".')).toEqual([])
    expect(captionClaims('Never make claims in the caption such as: "cures hangovers".')).toEqual([])
    expect(captionClaims('No claims in the caption: "best coffee in town" is banned.')).toEqual([])
    expect(captionClaims('Claims for the post caption: "Roasted medium." "Best in town" is banned.')).toEqual(['Roasted medium.'])
    expect(captionClaims('Claims for the caption: "Roasted medium." "Cures hangovers."\nNever say "Cures hangovers."')).toEqual(['Roasted medium.'])
  })

  it('"No hashtags" about the video, or a limit on them, is not "no hashtags"', () => {
    expect(asksForNoHashtags('No hashtags on screen.')).toBe(false)
    expect(asksForNoHashtags('No hashtags other than #KettleAndCo.')).toBe(false)
    expect(asksForNoHashtags('Hashtags: no more than three.')).toBe(false)
    expect(asksForNoHashtags('No hashtag spam.')).toBe(false)
    expect(asksForNoHashtags('No hashtags in the video. Caption: two lines.')).toBe(false)
    expect(asksForNoHashtags('Skip hashtags.')).toBe(true)
    expect(asksForNoHashtags('Leave out hashtags.')).toBe(true)
    expect(asksForNoHashtags('Leave the hashtags out.')).toBe(true)
  })

  it('a send line the instruction rules out is not the send line', () => {
    expect(sendLineIn('Do not reuse last week\'s send line: "Shop now."')).toBeUndefined()
    expect(sendLineIn('Do not reuse last week\'s send line: "Shop now." Send line: "Save it for later."')).toBe('Save it for later.')
  })

  it('a brief without a claims line has no claims; a send line that is a direction is not one', () => {
    expect(captionClaims(VALE_AND_LOOM)).toEqual([])
    expect(captionClaims('No claims. "Shop now" is never said.')).toEqual([])
    expect(sendLineIn('End with a send line and a question.')).toBeUndefined()
  })

  it('the brand\'s hashtags come from its saved voice only, never its never-say list', () => {
    expect(brandHashtags(VOICE)).toEqual(['#KettleAndCo', '#ColdBrewHour'])
    expect(brandHashtags({ sound: 'Plain.', avoid: 'Never #ad.' })).toEqual([])
    expect(brandHashtags({ sound: 'Plain. We never use #ad or #sponsored. Close with #KettleAndCo.' })).toEqual(['#KettleAndCo'])
    expect(brandHashtags(null)).toEqual([])
  })
})

describe('ENG-2406 automationCaptionPlan', () => {
  it('Kettle & Co: a caption is requested, with its claims, ending on the send line, then the brand\'s tags', () => {
    expect(automationCaptionPlan({ instruction: KETTLE_INSTRUCTION, send: SEND, voice: VOICE })).toEqual({
      caption: { rules: defaultCaptionRules(true), ending: SEND },
      claims: CLAIMS,
      hashtags: ['#KettleAndCo', '#ColdBrewHour'],
    })
  })

  it('the instruction reader failed: the claims and the send line still come from the instruction', () => {
    expect(automationCaptionPlan({ instruction: KETTLE_INSTRUCTION, voice: null })).toEqual({
      caption: { rules: defaultCaptionRules(true), ending: SEND },
      claims: CLAIMS,
      hashtags: [],
    })
  })

  it('neither a caption request nor claims: still a caption, from the brand voice and the send line', () => {
    const instruction = 'One 15 second Reel for Slow Green matcha. Hands only. End with: Save it or send it to someone.'
    const plan = automationCaptionPlan({ instruction, send: SEND, voice: { sound: 'Quiet and plain.' } })
    expect(plan).toEqual({ caption: { rules: defaultCaptionRules(false), ending: SEND }, hashtags: [] })
    expect(plan.caption.rules).toMatch(/brand's voice/)
    expect(plan.caption.rules).toMatch(/Make no claim about the product that the instruction or the brand does not give/)
  })

  it('"No hashtags" in the brief: no hashtags, even when the brand gives some', () => {
    const instruction = `${KETTLE_INSTRUCTION}\nNo hashtags.`
    expect(automationCaptionPlan({ instruction, send: SEND, voice: VOICE })).toMatchObject({ hashtags: [], noHashtags: true })
  })

  it('ENG-2303: a brief that asks for its caption keeps its own request, and adds no brand tags', () => {
    expect(automationCaptionPlan({ instruction: VALE_AND_LOOM, asked: VALE_CAPTION, send: SEND, voice: VOICE }))
      .toEqual({ caption: VALE_CAPTION, noHashtags: true, hashtags: [] })
    const asks = 'Write the Instagram caption: who it is for. End with: Save it or send it to someone.'
    expect(automationCaptionPlan({ instruction: asks, asked: { rules: 'Who it is for.', ending: SEND }, voice: VOICE }))
      .toEqual({ caption: { rules: 'Who it is for.', ending: SEND }, hashtags: ['#KettleAndCo', '#ColdBrewHour'] })
    // Rules that say something about hashtags decide them.
    const tagged = { rules: 'Who it is for. End with #slowmornings.', ending: SEND }
    expect(automationCaptionPlan({ instruction: asks, asked: tagged, voice: VOICE })).toEqual({ caption: tagged })
  })

  it('Kettle & Co, when the reader returns a caption request: its claims, the send line and the brand\'s tags all the same', () => {
    const asked = { rules: 'Use the claims for the post caption only.' }
    expect(automationCaptionPlan({ instruction: KETTLE_INSTRUCTION, asked, send: SEND, voice: VOICE })).toEqual({
      caption: { rules: asked.rules, ending: SEND },
      claims: CLAIMS,
      hashtags: ['#KettleAndCo', '#ColdBrewHour'],
    })
    // The reader found no send line: it is read from the instruction.
    expect(automationCaptionPlan({ instruction: KETTLE_INSTRUCTION, asked, voice: VOICE }).caption.ending).toBe(SEND)
  })
})

describe('ENG-2406 writePostCaption without a caption request', () => {
  const KETTLE_REPLY = 'Something slow for the afternoon.\n'
    + 'Dark chocolate, toasted almond, a little dried cherry. Specialty-grade beans, roasted medium. Steeped in cold water for 24 hours.\n'
    + '#coffee #coldbrew'

  it('Kettle & Co: says the three claims word for word, ends on the send line, then the brand\'s tags, never the writer\'s', async () => {
    const call = vi.fn(async () => reply(KETTLE_REPLY))
    const result = await writePostCaption(kettleRequest(), { call, check: clean })
    expect(result).toEqual({
      ok: true,
      caption: 'Something slow for the afternoon.\n'
        + 'Dark chocolate, toasted almond, a little dried cherry. Specialty-grade beans, roasted medium. Steeped in cold water for 24 hours.\n\n'
        + `${SEND}\n\n#KettleAndCo #ColdBrewHour`,
    })
    expect(call).toHaveBeenCalledOnce()
    const user = (call.mock.calls[0] as unknown as [string, string])[1]
    expect(user).toContain('Claims to say in the caption, word for word:')
    for (const claim of CLAIMS) expect(user).toContain(`- ${claim}`)
    expect(user).toContain(`End the caption with exactly: ${SEND}`)
    expect(user).toContain(defaultCaptionRules(true))
  })

  it('the claims and their "24 hours" are given, so no check refuses them', () => {
    const { problems } = checkPostCaption(KETTLE_REPLY, kettleRequest())
    expect(problems).toEqual([])
  })

  it('a claim the instruction did not give is refused, and the rewrite is asked to drop it', async () => {
    const invented = 'Our best-selling cold brew, 100% arabica.\nDark chocolate, toasted almond, a little dried cherry. Specialty-grade beans, roasted medium. Steeped in cold water for 24 hours.'
    expect(checkPostCaption(invented, kettleRequest()).problems.join(' ')).toMatch(/best-selling|100%/)
    const call = vi.fn()
      .mockResolvedValueOnce(reply(invented))
      .mockResolvedValueOnce(reply(KETTLE_REPLY))
    const result = await writePostCaption(kettleRequest(), { call, check: clean })
    expect(call).toHaveBeenCalledTimes(2)
    expect((call.mock.calls[1] as unknown as [string, string])[1]).toMatch(/Your last caption was refused/)
    expect(result.ok && result.caption).not.toMatch(/best-selling|100%/)
  })

  it('a caption that leaves out a claim is written once more; if the rewrite breaks a rule the first one is kept', async () => {
    const partial = 'Something slow for the afternoon.\nDark chocolate, toasted almond, a little dried cherry.'
    const call = vi.fn()
      .mockResolvedValueOnce(reply(partial))
      .mockResolvedValueOnce(reply(KETTLE_REPLY))
    const fixed = await writePostCaption(kettleRequest(), { call, check: clean })
    expect((call.mock.calls[1] as unknown as [string, string])[1]).toContain('It left out the claim "Specialty-grade beans, roasted medium."')
    expect(fixed.ok && fixed.caption).toContain('Steeped in cold water for 24 hours.')

    const worse = vi.fn()
      .mockResolvedValueOnce(reply(partial))
      .mockResolvedValueOnce(reply(`${KETTLE_REPLY}\nFree shipping today.`))
    const kept = await writePostCaption(kettleRequest(), { call: worse, check: clean })
    expect(kept).toEqual({ ok: true, caption: `${partial}\n\n${SEND}\n\n#KettleAndCo #ColdBrewHour` })
  })

  it('claims the instruction bans are refused, never exempted as asked-for', () => {
    const instruction = 'Organic Reel for Kettle & Co. Avoid claims in the caption like: "clinically proven", "100% organic". Send line: "Save it or send it to someone."'
    const request = kettleRequest({ claims: undefined, ...automationCaptionPlan({ instruction, send: SEND, voice: VOICE }), instruction })
    expect(request.claims).toBeUndefined()
    const { problems } = checkPostCaption('Clinically proven. 100% natural energy.', request)
    expect(problems.length).toBeGreaterThan(0)
    expect(problems.join(' ')).toMatch(/clinically|100%/i)
  })

  it('a brand tag that says a word the brand avoids, or one the instruction rules out, is left off', async () => {
    const voice = { sound: 'Close with #KettleAndCo #CheapCoffee #NoFizz.' }
    const plan = automationCaptionPlan({ instruction: KETTLE_INSTRUCTION, send: SEND, voice })
    expect(plan.hashtags).toEqual(['#KettleAndCo', '#CheapCoffee', '#NoFizz'])
    // The instruction's never list, as the reader found it, says fizz.
    const request = kettleRequest({ ...plan, voice, avoid: ['fizz', 'faces'], rules: { bans: [], wordsToAvoid: ['cheap'] } })
    const result = await writePostCaption(request, { call: async () => reply(KETTLE_REPLY), check: clean })
    expect(result.ok && result.caption.endsWith(`${SEND}\n\n#KettleAndCo`)).toBe(true)
  })

  it('"No hashtags" in the brief: none on the saved caption, the writer\'s or the brand\'s', async () => {
    const instruction = `${KETTLE_INSTRUCTION}\nNo hashtags.`
    const request = kettleRequest({ ...automationCaptionPlan({ instruction, send: SEND, voice: VOICE }), instruction })
    const result = await writePostCaption(request, { call: async () => reply(KETTLE_REPLY), check: clean })
    expect(result.ok && result.caption).not.toMatch(/#/)
    expect(result.ok && result.caption.endsWith(SEND)).toBe(true)
  })

  it('ENG-2303 path: a brief that asks for its caption and says no hashtags saves none of the writer\'s', async () => {
    const request: PostCaptionRequest = {
      ...automationCaptionPlan({ instruction: VALE_AND_LOOM, asked: VALE_CAPTION, send: SEND, voice: VOICE }),
      product: 'Vale & Loom linen throw',
      voice: VOICE,
      rules: NO_CAPTION_RULES,
      instruction: VALE_AND_LOOM,
    }
    const result = await writePostCaption(request, {
      call: async () => reply('For slow mornings at home. A loose, open weave. Wash it cool and dry it flat. #linen'),
      check: clean,
    })
    expect(result).toEqual({ ok: true, caption: `For slow mornings at home. A loose, open weave. Wash it cool and dry it flat.\n\n${SEND}` })
    expect(postCaptionUserPrompt(request)).not.toContain('Claims to say in the caption')
  })
})
