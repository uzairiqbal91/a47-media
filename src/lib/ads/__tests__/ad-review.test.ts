// @vitest-environment node
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import type { BrandIdentity } from '@/lib/brand/brand-identity'
import type { OpenRouterCompletion } from '@/lib/ai/openrouter'

import {
  AD_AUDIO_SILENT,
  AD_CHECK_VERSION,
  AD_REVIEW_HEARD_ON_SILENT,
  AD_REVIEW_NO_SOUND,
  AD_REVIEW_PROMPT_HASH,
  AD_REVIEW_SYSTEM,
  adReviewBrandBlock,
  adReviewPlanBlock,
  checkAdLength,
  checksDescribingSpeech,
  PAYOFF_FAILS,
  payoffCheck,
  reviewAdVideo,
  type AdReviewBrand,
} from '../ad-review'
import { adReviewBrandFrom } from '../ad-review-brand'

const brand: AdReviewBrand = {
  name: 'Ember Roast (test)',
  hasSavedLook: true,
  colors: { background: '#1a1410', foreground: '#f6efe6', accent: '#e8742b', surface: '#2b2119' },
  fonts: { heading: 'Anton', body: 'Inter' },
  lookName: 'Bold dark roast',
  tone: 'Cheeky, self-mocking, short sentences.',
}

const allPass = {
  brand: { pass: true, reason: 'Dark brown ground with orange accent matches.' },
  hook: { pass: true, reason: 'Opens on "me pretending I only need one cup".' },
  offer: { pass: true, reason: 'Shows the bag and "$0.80 a cup".' },
  cta: { pass: true, reason: 'Ends on "Shop the drop".' },
  captions: { pass: true, reason: 'Text on screen throughout.' },
  payoff: { pass: true, reason: 'The pour fills the glass and the bag is shown.', at: '0:06' },
  audio: { verdict: 'pass', reason: 'Clear voice over light music.' },
  visual: { pass: true, reason: 'Hands, cup and bag stay solid and consistent.', issues: [] },
}

function completion(content: string, over: Partial<OpenRouterCompletion> = {}): OpenRouterCompletion {
  return { content, finishReason: 'stop', model: 'google/gemini-4-argon', usage: null, costUsd: 0.012, requestId: 'req', ...over } as OpenRouterCompletion
}

let dir: string
let video: string
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'ad-review-'))
  video = join(dir, 'ad.mp4')
  await writeFile(video, Buffer.from('not really a video'))
})
afterAll(async () => rm(dir, { recursive: true, force: true }))

describe('checkAdLength', () => {
  it('passes inside the platform range and fails outside it', () => {
    expect(checkAdLength(15, 'tiktok').pass).toBe(true)
    expect(checkAdLength(9, 'reels').pass).toBe(true)
    expect(checkAdLength(5.9, 'reels')).toEqual({ pass: false, reason: '5.9s is shorter than 9–60s for reels and 6–30s for meta_feed.' })
    expect(checkAdLength(5.9, 'meta_feed')).toEqual({ pass: false, reason: '5.9s is shorter than 6–30s for meta_feed.' })
    expect(checkAdLength(61, 'tiktok').pass).toBe(false)
    expect(checkAdLength(null, 'tiktok').pass).toBe(false)
  })
  it('passes a short make_ad ad against the meta_feed range, end card included (ENG-2289)', () => {
    // make_ad takes 6–30 s; a 6 s ad measured 8.6 s with its end card on 23 Nov.
    for (const platform of ['tiktok', 'reels', 'shorts'] as const) {
      expect(checkAdLength(6, platform).pass).toBe(true)
      expect(checkAdLength(8.6, platform)).toEqual({ pass: true, reason: `8.6s is under 9–60s for ${platform}, and within 6–30s for meta_feed.` })
    }
    // From 9 s up nothing changes: 9–60 s passes, over 60 s fails.
    expect(checkAdLength(9, 'tiktok')).toEqual({ pass: true, reason: '9s is within 9–60s for tiktok.' })
    expect(checkAdLength(45, 'shorts').pass).toBe(true)
    expect(checkAdLength(60.4, 'tiktok')).toEqual({ pass: false, reason: '60.4s is longer than 9–60s for tiktok.' })
  })
  it('takes configurable ranges', () => {
    const ranges = { tiktok: { minSeconds: 5, maxSeconds: 10 }, reels: { minSeconds: 9, maxSeconds: 60 }, shorts: { minSeconds: 9, maxSeconds: 60 }, meta_feed: { minSeconds: 6, maxSeconds: 30 } }
    expect(checkAdLength(8, 'tiktok', ranges).pass).toBe(true)
    expect(checkAdLength(12, 'tiktok', ranges).pass).toBe(false)
  })
})

describe('reviewAdVideo', () => {
  it('passes a 6 s make_ad ad that is otherwise fine on tiktok (ENG-2289)', async () => {
    const callModel = vi.fn().mockResolvedValue(completion(JSON.stringify(allPass)))
    const review = await reviewAdVideo({ videoPath: video, brand, platform: 'tiktok', callModel, probeDuration: async () => 8.6 })
    expect(review.checks.length.pass).toBe(true)
    expect(review.overall).toBe('pass')
  })
  it('returns ten checks, an overall pass, the version and the model cost', async () => {
    const callModel = vi.fn().mockResolvedValue(completion(JSON.stringify(allPass)))
    const review = await reviewAdVideo({ videoPath: video, brand, platform: 'tiktok', callModel, probeDuration: async () => 14.2 })
    expect(review.overall).toBe('pass')
    expect(review.reason).toBe('All 9 checks passed.')
    // Caption accuracy (ENG-2135) is skipped here: this answer has none, so 9 checks are counted.
    // Product match (ENG-2260) and on-plan (ENG-2261) are skipped too: no product photo or plan was given.
    // Proof (ENG-2379) is skipped: no shot claims to prove anything.
    expect(Object.keys(review.checks).sort()).toEqual(['audio', 'brand', 'caption_match', 'captions', 'claims', 'cta', 'hook', 'length', 'native', 'offer', 'on_plan', 'payoff', 'product_match', 'proof', 'visual'])
    expect(review.checks.proof).toMatchObject({ pass: true, status: 'skipped' })
    expect(review.v).toBe(AD_CHECK_VERSION)
    expect(review.promptHash).toBe(AD_REVIEW_PROMPT_HASH)
    expect(review.checks.payoff).toEqual({ pass: true, reason: 'The pour fills the glass and the bag is shown.', at: '0:06' })
    expect(review.checks.length.pass).toBe(true)
    expect(review.costUsd).toBe(0.012)
    const [, , userText] = callModel.mock.calls[0]
    expect(userText).toContain('#e8742b')
    expect(userText).toContain('Anton')
    expect(userText).toContain('Bold dark roast')
  })

  it('fails overall and names the failing checks', async () => {
    const reply = { ...allPass, cta: { pass: false, reason: 'No call to action anywhere.' } }
    const callModel = vi.fn().mockResolvedValue(completion(JSON.stringify(reply)))
    const review = await reviewAdVideo({
      videoPath: video, brand, platform: 'reels', probeDuration: async () => 5, callModel,
    })
    expect(review.overall).toBe('fail')
    expect(review.reason).toBe('Failed call to action, length: No call to action anywhere.')
    expect(callModel).toHaveBeenCalledOnce()
  })

  it('does not call the model when the length is unknown or the file is not a video', async () => {
    const callModel = vi.fn()
    await expect(reviewAdVideo({
      videoPath: video, brand, platform: 'tiktok', callModel,
      probeDuration: async () => { throw new Error('ffmpeg down') },
    })).rejects.toThrow('could not be read')
    await expect(reviewAdVideo({
      videoPath: video, brand, platform: 'tiktok', callModel,
      probeDuration: async () => null,
    })).rejects.toThrow('could not be read')
    await expect(reviewAdVideo({
      videoPath: video, brand, platform: 'tiktok', callModel,
      probeFile: async () => ({ durationSeconds: 12, isVideo: false }),
    })).rejects.toThrow('not a video')
    expect(callModel).not.toHaveBeenCalled()
  })

  it('does not call the model when the clip is longer than the platform maximum', async () => {
    const callModel = vi.fn()
    const review = await reviewAdVideo({
      videoPath: video, brand, platform: 'reels', probeDuration: async () => 70, callModel,
    })
    expect(callModel).not.toHaveBeenCalled()
    expect(review.attempts).toBe(0)
    expect(review.costUsd).toBe(0)
    expect(review.checks.length.pass).toBe(false)
    expect(review.checks.hook.reason).toContain('longer than 60s')
    expect(review.overall).toBe('fail')
  })

  it('re-asks once on a cut-off answer and adds both costs', async () => {
    const callModel = vi.fn()
      .mockResolvedValueOnce(completion('{"brand":', { finishReason: 'length', costUsd: 0.01 }))
      .mockResolvedValueOnce(completion(JSON.stringify(allPass), { costUsd: 0.02 }))
    const review = await reviewAdVideo({ videoPath: video, brand, platform: 'tiktok', callModel, probeDuration: async () => 12 })
    expect(review.attempts).toBe(2)
    expect(review.overall).toBe('pass')
    expect(review.costUsd).toBe(0.03)
  })

  it('reports unknown cost, not zero, when a call throws, and fails unjudged checks', async () => {
    const callModel = vi.fn().mockRejectedValue(new Error('timeout'))
    const review = await reviewAdVideo({ videoPath: video, brand, platform: 'tiktok', callModel, probeDuration: async () => 12 })
    expect(review.costUsd).toBeNull()
    expect(review.overall).toBe('fail')
    expect(review.checks.hook.reason).toBe('Not checked: timeout.')
    expect(review.checks.length.pass).toBe(true)
  })

  it('skips the brand check when the brand has no saved rules, and that does not fail the ad', async () => {
    const review = await reviewAdVideo({
      videoPath: video, brand: { ...brand, hasSavedLook: false }, platform: 'tiktok', probeDuration: async () => 12,
      callModel: vi.fn().mockResolvedValue(completion(JSON.stringify(allPass))),
    })
    expect(review.checks.brand.status).toBe('skipped')
    expect(review.checks.brand.reason).toContain('no saved brand rules')
    expect(review.overall).toBe('pass')
    expect(review.reason).toBe('Passed. Brand was not checked: no saved brand rules.')
    expect(adReviewBrandBlock({ ...brand, hasSavedLook: false })).toContain('no saved brand rules')
  })
})

describe('reviewAdVideo on a file with no sound (ENG-1960)', () => {
  const silent = async () => ({ durationSeconds: 14, isVideo: true, hasAudio: false })
  const voiced = async () => ({ durationSeconds: 14, isVideo: true, hasAudio: true })
  // What Gemini wrote on two silent Week 45 test videos (S1, K2) before this fix.
  const madeUpVoice = {
    ...allPass,
    offer: { pass: true, reason: "The voiceover says 'Shop now with free returns'." },
    cta: { pass: true, reason: 'Both the voiceover and the end card tell the viewer to "Explore the serum".' },
  }
  const voiceWords = /voice[- ]?over|narrat|spoken|\bspeak|\bheard\b|dialogue/i

  it('tells the model the file has no audio track, and notes "No sound" without a seventh check', async () => {
    const callModel = vi.fn().mockResolvedValue(completion(JSON.stringify(allPass)))
    const review = await reviewAdVideo({ videoPath: video, brand, platform: 'tiktok', callModel, probeFile: silent })
    const [system, , userText] = callModel.mock.calls[0]
    expect(userText).toContain('this video has NO audio track')
    expect(userText).toContain('Never describe a voiceover')
    expect(system).toContain('never describe or quote a voiceover')
    expect(review.hasAudio).toBe(false)
    expect(review.overall).toBe('pass')
    // Audio quality on a silent file is measured, not heard: a warning that does not fail the ad.
    expect(review.checks.audio).toEqual(AD_AUDIO_SILENT)
    expect(review.reason).toBe(`Passed with a warning. Warning on audio quality: ${AD_AUDIO_SILENT.reason} ${AD_REVIEW_NO_SOUND}`)
    expect(Object.keys(review.checks)).toHaveLength(15)
  })

  it('never returns a reason that mentions a voiceover for a silent file', async () => {
    const callModel = vi.fn().mockResolvedValue(completion(JSON.stringify(madeUpVoice)))
    const review = await reviewAdVideo({ videoPath: video, brand, platform: 'tiktok', callModel, probeFile: silent })
    expect(callModel).toHaveBeenCalledTimes(2)
    for (const check of Object.values(review.checks)) expect(check.reason).not.toMatch(voiceWords)
    expect(review.reason).not.toMatch(voiceWords)
    expect(review.checks.offer).toEqual({ pass: false, reason: AD_REVIEW_HEARD_ON_SILENT })
    expect(review.checks.cta).toEqual({ pass: false, reason: AD_REVIEW_HEARD_ON_SILENT })
    expect(review.checks.hook.pass).toBe(true)
    expect(review.overall).toBe('fail')
    expect(review.costUsd).toBe(0.024)
  })

  it('keeps the second answer when the re-ask stops describing speech', async () => {
    const callModel = vi.fn()
      .mockResolvedValueOnce(completion(JSON.stringify(madeUpVoice)))
      .mockResolvedValueOnce(completion(JSON.stringify(allPass)))
    const review = await reviewAdVideo({ videoPath: video, brand, platform: 'tiktok', callModel, probeFile: silent })
    expect(review.attempts).toBe(2)
    expect(review.overall).toBe('pass')
    expect(review.checks.offer.pass).toBe(true)
  })

  it('trusts speech in the reasons when the file has sound, and adds no note', async () => {
    const callModel = vi.fn().mockResolvedValue(completion(JSON.stringify(madeUpVoice)))
    const review = await reviewAdVideo({ videoPath: video, brand, platform: 'tiktok', callModel, probeFile: voiced })
    expect(callModel).toHaveBeenCalledOnce()
    expect(review.hasAudio).toBe(true)
    expect(review.checks.offer.pass).toBe(true)
    expect(review.reason).toBe('All 9 checks passed.')
    const [, , userText] = callModel.mock.calls[0]
    expect(userText).toContain('the video has an audio track')
  })

  it('leaves sound unmeasured when only the length was probed', async () => {
    const callModel = vi.fn().mockResolvedValue(completion(JSON.stringify(madeUpVoice)))
    const review = await reviewAdVideo({ videoPath: video, brand, platform: 'tiktok', callModel, probeDuration: async () => 14 })
    expect(review.hasAudio).toBeNull()
    const [, , userText] = callModel.mock.calls[0]
    expect(userText).not.toContain('SOUND:')
  })

  it('notes "No sound" on a silent clip that is too long to check', async () => {
    const callModel = vi.fn()
    const review = await reviewAdVideo({
      videoPath: video, brand, platform: 'reels', callModel,
      probeFile: async () => ({ durationSeconds: 70, isVideo: true, hasAudio: false }),
    })
    expect(callModel).not.toHaveBeenCalled()
    expect(review.reason).toContain(AD_REVIEW_NO_SOUND)
  })
})

describe('payoff and audio quality (ENG-2015)', () => {
  const run = (reply: object, probeFile = async () => ({ durationSeconds: 14, isVideo: true, hasAudio: true })) =>
    reviewAdVideo({
      videoPath: video, brand, platform: 'tiktok', probeFile,
      callModel: vi.fn().mockResolvedValue(completion(JSON.stringify(reply))),
    })

  it('asks for both in the same single call, and gives the plan when there is one', async () => {
    const callModel = vi.fn().mockResolvedValue(completion(JSON.stringify(allPass)))
    const plan = {
      hookLine: 'the iced pour I wait all morning for',
      shots: [{ startSec: 0, endSec: 5.7, action: 'A hand pours coffee over ice.', onScreen: 'the iced pour' }],
      captions: [{ startSec: 5.7, endSec: 13, text: 'Buy 1, get 1 free.' }],
    }
    await reviewAdVideo({ videoPath: video, brand, platform: 'tiktok', callModel, probeDuration: async () => 13, plan })
    expect(callModel).toHaveBeenCalledOnce()
    const [system, , userText] = callModel.mock.calls[0]
    expect(system).toContain('- payoff:')
    expect(system).toContain('- audio:')
    expect(userText).toContain('Hook line: the iced pour I wait all morning for')
    expect(userText).toContain('Shot 1, 0s–5.7s: A hand pours coffee over ice.; on screen: the iced pour')
    expect(userText).toContain('Caption 5.7s–13s: Buy 1, get 1 free.')
    expect(adReviewPlanBlock(null)).toBe('')
  })

  it('warns by default on a weak payoff and names the second it stops delivering (Ken, 11 Nov)', async () => {
    expect(PAYOFF_FAILS).toBe(false)
    const review = await run({ ...allPass, payoff: { pass: false, reason: 'After the pour nothing happens.', at: '0:06' } })
    expect(review.overall).toBe('pass')
    expect(review.checks.payoff).toMatchObject({ pass: true, status: 'warn', reason: 'After the pour nothing happens.', at: '0:06' })
    expect(review.reason).toBe('Passed with a warning. Warning on payoff: After the pour nothing happens.')
  })

  it('fails the ad on a weak payoff when payoff is switched to fail', () => {
    expect(payoffCheck({ pass: false, reason: 'After the pour nothing happens.', at: '0:06' }, true))
      .toEqual({ pass: false, reason: 'After the pour nothing happens.', at: '0:06' })
  })

  it('warns instead when payoff is switched to warn', () => {
    const check = payoffCheck({ pass: false, reason: 'Nothing pays off.', at: '0:05' }, false)
    expect(check).toMatchObject({ pass: true, status: 'warn', at: '0:05' })
    expect(check.whyNotFail).toBeTruthy()
    expect(payoffCheck({ pass: true, reason: 'Reveal at 0:08.' }, false)).toEqual({ pass: true, reason: 'Reveal at 0:08.' })
  })

  it('warns on audio without failing the ad, and fails only when the voice cannot be understood', async () => {
    const warned = await run({ ...allPass, audio: { verdict: 'warn', reason: 'Music drowns the voice.', at: '0:02-0:05', whyNotFail: 'The words can still be made out.' } })
    expect(warned.overall).toBe('pass')
    expect(warned.checks.audio).toEqual({
      pass: true, status: 'warn', reason: 'Music drowns the voice.', at: '0:02-0:05', whyNotFail: 'The words can still be made out.',
    })
    expect(warned.reason).toBe('Passed with a warning. Warning on audio quality: Music drowns the voice.')

    const failed = await run({ ...allPass, audio: { verdict: 'fail', reason: 'The voice is garbled.', at: '0:03' } })
    expect(failed.overall).toBe('fail')
    expect(failed.checks.audio).toEqual({ pass: false, reason: 'The voice is garbled.', at: '0:03' })
  })

  it('never takes the model\'s audio answer on a silent file', async () => {
    const review = await run(
      { ...allPass, audio: { verdict: 'fail', reason: 'The voice is garbled.' } },
      async () => ({ durationSeconds: 14, isVideo: true, hasAudio: false }),
    )
    expect(review.checks.audio).toEqual(AD_AUDIO_SILENT)
    expect(review.overall).toBe('pass')
  })

  it('keeps an answer whose "at" is missing or odd', async () => {
    const review = await run({ ...allPass, hook: { pass: true, reason: 'Bold claim.', at: 42 } })
    expect(review.attempts).toBe(1)
    expect(review.checks.hook).toEqual({ pass: true, reason: 'Bold claim.' })
  })

  it('throws the answer away when payoff or audio is missing, and asks again', async () => {
    const { payoff: _p, ...noPayoff } = allPass
    const callModel = vi.fn()
      .mockResolvedValueOnce(completion(JSON.stringify(noPayoff)))
      .mockResolvedValueOnce(completion(JSON.stringify(allPass)))
    const review = await reviewAdVideo({ videoPath: video, brand, platform: 'tiktok', callModel, probeDuration: async () => 12 })
    expect(review.attempts).toBe(2)
    expect(review.overall).toBe('pass')
  })

  it('changes the prompt fingerprint whenever the wording changes', () => {
    expect(AD_REVIEW_PROMPT_HASH).toMatch(/^[0-9a-f]{12}$/)
    expect(AD_REVIEW_SYSTEM).toContain('"payoff"')
  })
})

describe('checksDescribingSpeech', () => {
  const reply = (reason: string) => ({ ...allPass, cta: { pass: true, reason } })
  it('flags reasons that describe speech', () => {
    expect(checksDescribingSpeech(reply('The voiceover says "Shop now".'))).toEqual(['cta'])
    expect(checksDescribingSpeech(reply('The narrator asks you to order.'))).toEqual(['cta'])
    expect(checksDescribingSpeech(reply('She speaks the offer to camera.'))).toEqual(['cta'])
    expect(checksDescribingSpeech(reply('"Order today" is heard at the end.'))).toEqual(['cta'])
  })
  it('lets a reason say what is absent, quote on-screen text, or mention tone of voice', () => {
    expect(checksDescribingSpeech(reply('There is no voiceover; the end card says "Shop the drop".'))).toEqual([])
    expect(checksDescribingSpeech(reply('Without any narration, the caption reads "Order now".'))).toEqual([])
    expect(checksDescribingSpeech({ ...allPass, brand: { pass: true, reason: 'Colours and tone of voice match.' } })).toEqual([])
    expect(checksDescribingSpeech(reply('Captions carry it with the sound off.'))).toEqual([])
    expect(checksDescribingSpeech(reply('Shows the speaker with "20% off".'))).toEqual([])
    expect(checksDescribingSpeech(reply('The caption reads "Hear the difference".'))).toEqual([])
    expect(checksDescribingSpeech(reply('On-screen text: “Spoken for”.'))).toEqual([])
    expect(checksDescribingSpeech(reply('No one speaks. The pack is on the table.'))).toEqual([])
    expect(checksDescribingSpeech(reply('Nobody is heard. Music only.'))).toEqual([])
  })
})

describe('adReviewBrandFrom', () => {
  const identity = { name: 'Ember Roast', hasBrandKit: true, lensVoiceBrief: 'Cheeky.', editorialGuideline: null } as BrandIdentity
  const theme = { background: '#1a1410', foreground: '#f6efe6', accent: '#e8742b', surface: '#2b2119' }

  it('reads the resolved theme colours and only fonts the brand saved', () => {
    const result = adReviewBrandFrom({
      identity, theme,
      headingFont: { family: 'Anton', chosen: true },
      bodyFont: { family: 'Inter', chosen: false },
      lookName: 'Bold dark roast',
    })
    expect(result.colors.accent).toBe('#e8742b')
    expect(result.fonts).toEqual({ heading: 'Anton', body: null })
    expect(result.lookName).toBe('Bold dark roast')
    expect(result.tone).toBe('Cheeky.')
    expect(result.hasSavedLook).toBe(true)
  })

  it('has no saved look without a brand kit', () => {
    const result = adReviewBrandFrom({ identity: { ...identity, hasBrandKit: false }, theme: null, headingFont: null, bodyFont: null, lookName: null })
    expect(result.hasSavedLook).toBe(false)
  })
})
