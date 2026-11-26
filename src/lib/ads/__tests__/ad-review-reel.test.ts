// @vitest-environment node
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import type { OpenRouterCompletion } from '@/lib/ai/openrouter'

import {
  AD_REVIEW_HEARD_ON_SILENT,
  AD_REVIEW_PROMPT_HASH,
  AD_REVIEW_SYSTEM,
  REEL_REVIEW_PROMPT_HASH,
  REEL_REVIEW_SYSTEM,
  adReviewUserText,
  reelCheck,
  reelLengthCheck,
  reviewAdVideo,
  reviewReelVideo,
  reviewVideo,
  sendCheck,
  type AdReviewBrand,
} from '../ad-review'
import {
  AD_CHECK_IDS,
  AD_CHECK_VERSION,
  COMMENT_KEYWORD_FAILS,
  LOOP_FAILS,
  PACING_FAILS,
  PROMISE_FAILS,
  REEL_CHECK_IDS,
  REEL_LENGTH_FAILS,
  SEND_FAILS,
  adCheckIdsFor,
} from '../ad-review-checks'
import { parseAiCheck } from '../ad-review-view'
import { adQuestionV8, fingerprint } from './ad-question-history'

const brand: AdReviewBrand = {
  name: 'Kettle & Co (test)',
  hasSavedLook: true,
  colors: { background: '#1c1b19', foreground: '#faf8f4', accent: '#b4562b', surface: null },
  fonts: { heading: null, body: null },
  lookName: null,
  tone: null,
}

const ok = (reason: string) => ({ pass: true, reason })
const reelPass = {
  brand: ok('Caramel tones on a dark background match.'),
  hook: { pass: true, reason: 'Opens mid-pour with "Cold brew, the slow way".', at: '0:00-0:02' },
  promise: { pass: true, reason: '"Watch the foam rise" is on screen.', at: '0:03' },
  pacing: ok('A new shot or zoom every 2 to 3 seconds.'),
  send: { pass: true, reason: '"Send this to your coffee friend" is on screen.', at: '0:17', onlyCommentAsk: false },
  loop: ok('Ends on the same can-crack frame it opens on.'),
  captions: ok('Text on screen throughout.'),
  payoff: { pass: true, reason: 'The foam rises, as promised.', at: '0:14' },
  visual: { pass: true, reason: 'No AI mistakes.', issues: [] },
  audio: { verdict: 'pass', reason: 'Clear pour sounds.' },
}

function completion(content: string): OpenRouterCompletion {
  return { content, finishReason: 'stop', model: 'google/gemini-4-argon', usage: null, costUsd: 0.01, requestId: 'req' } as OpenRouterCompletion
}
const answer = (reply: unknown) => vi.fn(async (..._args: unknown[]) => completion(JSON.stringify(reply)))
const noSheets = async () => null

let dir: string
let video: string
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'reel-review-'))
  video = join(dir, 'reel.mp4')
  await writeFile(video, Buffer.from('not really a video'))
})
afterAll(async () => rm(dir, { recursive: true, force: true }))

const reel = (callModel: ReturnType<typeof answer>, seconds = 17) =>
  reviewReelVideo({ videoPath: video, brand, platform: 'reels', callModel, probeDuration: async () => seconds, motionSheets: noSheets })

describe('the Reel switches (ENG-2037: warn first)', () => {
  it('starts every new Reel check, length and "comment KEYWORD" on warn', () => {
    expect([PROMISE_FAILS, PACING_FAILS, SEND_FAILS, LOOP_FAILS, REEL_LENGTH_FAILS, COMMENT_KEYWORD_FAILS]).toEqual([
      false, false, false, false, false, false,
    ])
  })

  it('uses the same check ids as the free plan check: promise, pacing, send, loop', () => {
    expect(REEL_CHECK_IDS).toEqual(expect.arrayContaining(['promise', 'pacing', 'send', 'loop']))
    expect(REEL_CHECK_IDS).not.toContain('offer')
    expect(REEL_CHECK_IDS).not.toContain('cta')
    // Shared with an ad, not second copies.
    expect(REEL_CHECK_IDS).toEqual(expect.arrayContaining(['payoff', 'audio', 'visual', 'brand', 'hook', 'captions', 'length']))
  })
})

describe('warn vs fail for each new Reel check', () => {
  const miss = { pass: false, reason: 'Nothing by 5 seconds.', at: '0:05' }

  it.each([
    ['Promise'],
    ['Pacing'],
    ['Loop'],
  ])('%s warns while its switch is off and fails when it is on', (label) => {
    expect(reelCheck(miss, false, label)).toEqual({
      pass: true, status: 'warn', reason: 'Nothing by 5 seconds.', at: '0:05', whyNotFail: `${label} is set to warn, not fail.`,
    })
    expect(reelCheck(miss, true, label)).toEqual({ pass: false, reason: 'Nothing by 5 seconds.', at: '0:05' })
    expect(reelCheck({ pass: true, reason: 'Fine.' }, false, label)).toEqual({ pass: true, reason: 'Fine.' })
  })

  it('send line warns while SEND_FAILS is off and fails when it is on', () => {
    const none = { pass: false, reason: 'It ends on "Shop now".', onlyCommentAsk: false }
    expect(sendCheck(none, false)).toMatchObject({ pass: true, status: 'warn', whyNotFail: 'Send line is set to warn, not fail.' })
    expect(sendCheck(none, true)).toEqual({ pass: false, reason: 'It ends on "Shop now".' })
  })

  it('"comment KEYWORD" alone warns even with SEND_FAILS on, and fails only with COMMENT_KEYWORD_FAILS on (Andre)', () => {
    const comment = { pass: false, reason: 'It ends on "comment CROISSANT".', onlyCommentAsk: true }
    expect(sendCheck(comment, true, false)).toMatchObject({ pass: true, status: 'warn' })
    expect(sendCheck(comment, true, false).whyNotFail).toContain('comment KEYWORD')
    expect(sendCheck(comment, true, true)).toEqual({ pass: false, reason: 'It ends on "comment CROISSANT".' })
  })

  it('length warns outside 15–20 s (Andre kept a 34 s and an 11 s Reel), and fails only with REEL_LENGTH_FAILS on', () => {
    expect(reelLengthCheck(17)).toEqual({ pass: true, reason: '17s is within 15–20s for a Reel.' })
    expect(reelLengthCheck(34)).toMatchObject({ pass: true, status: 'warn', reason: '34s is longer than 15–20s for a Reel.' })
    expect(reelLengthCheck(11)).toMatchObject({ pass: true, status: 'warn', reason: '11s is shorter than 15–20s for a Reel.' })
    expect(reelLengthCheck(34, true)).toEqual({ pass: false, reason: '34s is longer than 15–20s for a Reel.' })
  })
})

describe('reviewReelVideo (ENG-2037)', () => {
  it('asks the Reel question once and reports the eleven Reel checks, with no offer or call to action', async () => {
    const callModel = answer(reelPass)
    const review = await reel(callModel)
    expect(callModel).toHaveBeenCalledOnce()
    expect(callModel.mock.calls[0][0]).toBe(REEL_REVIEW_SYSTEM)
    expect(review.mode).toBe('reel')
    expect(review.v).toBe(AD_CHECK_VERSION)
    expect(review.promptHash).toBe(REEL_REVIEW_PROMPT_HASH)
    expect(review.overall).toBe('pass')
    expect(review.reason).toBe('All 11 checks passed.')
    expect(Object.keys(review.checks).sort()).toEqual([...REEL_CHECK_IDS].sort())
    expect(review.checks).not.toHaveProperty('offer')
    expect(review.checks).not.toHaveProperty('cta')
    expect(review.checks.send).toEqual({ pass: true, reason: '"Send this to your coffee friend" is on screen.', at: '0:17' })
  })

  it('a Reel missing promise, pacing, send line and loop still passes, with four warnings', async () => {
    const review = await reel(answer({
      ...reelPass,
      promise: { pass: false, reason: 'No promise by 5 seconds.' },
      pacing: { pass: false, reason: 'One still shot from 4 to 12 seconds.', at: '0:04-0:12' },
      send: { pass: false, reason: 'No send line.', onlyCommentAsk: false },
      loop: { pass: false, reason: 'Fades to a logo card.' },
    }))
    expect(review.overall).toBe('pass')
    expect(review.reason).toMatch(/^Passed with 4 warnings\. Warning on promise, pacing, send line, loop: No promise by 5 seconds\./)
    for (const id of ['promise', 'pacing', 'send', 'loop'] as const) expect(review.checks[id].status).toBe('warn')
  })

  it('still fails a Reel on a shared check that fails today (hook)', async () => {
    const review = await reel(answer({ ...reelPass, hook: { pass: false, reason: 'Opens on a logo.', at: '0:00-0:02' } }))
    expect(review.overall).toBe('fail')
    expect(review.reason).toBe('Failed hook: Opens on a logo.')
  })

  it('reuses the shared payoff and visual checks: a weak payoff and an AI mistake warn, as for an ad', async () => {
    const review = await reel(answer({
      ...reelPass,
      payoff: { pass: false, reason: 'It only asks why the matcha will not foam.' },
      visual: { pass: false, reason: 'AI look.', issues: [{ at: '0:03', what: 'The cat\'s paw melts into the bowl' }] },
    }))
    expect(review.overall).toBe('pass')
    expect(review.checks.payoff).toMatchObject({ pass: true, status: 'warn', whyNotFail: 'Payoff is set to warn, not fail.' })
    expect(review.checks.visual).toMatchObject({ pass: true, status: 'warn', reason: 'The cat\'s paw melts into the bowl.', at: '0:03' })
  })

  it('judges a 33 s Reel (Andre\'s candle Reel) and warns on length, and does not send one over 60 s', async () => {
    const callModel = answer(reelPass)
    const long = await reel(callModel, 33)
    expect(callModel).toHaveBeenCalledOnce()
    expect(long.checks.length).toMatchObject({ status: 'warn', reason: '33s is longer than 15–20s for a Reel.' })
    expect(long.overall).toBe('pass')

    const tooLong = answer(reelPass)
    const skipped = await reel(tooLong, 75)
    expect(tooLong).not.toHaveBeenCalled()
    expect(skipped.attempts).toBe(0)
    expect(skipped.overall).toBe('fail')
    expect(skipped.checks.hook.reason).toBe('Not checked: the clip is longer than 60s.')
  })

  it('on a silent file, an untrusted warn-only answer is left out, and an untrusted hook fails', async () => {
    const heard = {
      ...reelPass,
      hook: { pass: true, reason: 'The voiceover says the trick.' },
      send: { pass: true, reason: 'The narrator says send this to a friend.', onlyCommentAsk: false },
    }
    const callModel = answer(heard)
    const review = await reviewReelVideo({
      videoPath: video, brand, platform: 'reels', callModel, motionSheets: noSheets,
      probeFile: async () => ({ durationSeconds: 16, isVideo: true, hasAudio: false }),
    })
    expect(callModel).toHaveBeenCalledTimes(2)
    expect(review.checks.send).toEqual({ pass: true, status: 'skipped', reason: AD_REVIEW_HEARD_ON_SILENT })
    expect(review.checks.hook).toEqual({ pass: false, reason: AD_REVIEW_HEARD_ON_SILENT })
    expect(review.checks.audio.status).toBe('warn')
    expect(callModel.mock.calls[0][2]).toContain('Judge hook, promise and send line from what is on screen only.')
  })

  it('rejects an ad-shaped answer in Reel mode rather than passing the Reel checks', async () => {
    const adReply = { brand: reelPass.brand, hook: reelPass.hook, offer: reelPass.hook, cta: reelPass.hook, captions: reelPass.captions }
    const review = await reel(answer(adReply))
    expect(review.overall).toBe('fail')
    expect(review.checks.promise.reason).toMatch(/^Not checked: unusable answer/)
  })
})

describe('ad mode is unchanged (ENG-2037)', () => {
  it('keeps the ad question word for word', () => {
    // Staging's ad question, once product match is taken out (ENG-2260). ENG-2263 changed only its visual rule.
    expect(fingerprint(adQuestionV8())).toBe('55208651f003')
    expect(AD_REVIEW_PROMPT_HASH).not.toBe('55208651f003')
    expect(AD_REVIEW_SYSTEM).not.toContain('promise:')
    expect(AD_REVIEW_SYSTEM.startsWith('You review short vertical video ads before a person sees them.')).toBe(true)
  })

  it('shares the payoff, audio, visual, brand and caption accuracy rules with the Reel question, word for word', () => {
    for (const rule of ['- payoff:', '- audio:', '- visual:', '- brand:', '- caption_match:']) {
      const start = AD_REVIEW_SYSTEM.indexOf(rule)
      const ends = ['\n- ', '\n\n'].map((end) => AD_REVIEW_SYSTEM.indexOf(end, start + 1)).filter((i) => i > 0)
      const block = AD_REVIEW_SYSTEM.slice(start, Math.min(...ends))
      expect(block.length).toBeGreaterThan(40)
      expect(REEL_REVIEW_SYSTEM).toContain(block)
    }
    expect(REEL_REVIEW_SYSTEM).not.toContain('- offer:')
    expect(REEL_REVIEW_SYSTEM).not.toContain('- cta:')
    // Hook and captions have Reel wording (Andre, 14 Nov); the ad keeps its own.
    expect(REEL_REVIEW_SYSTEM).not.toContain('present for most of the video')
    expect(AD_REVIEW_SYSTEM).toContain('present for most of the video')
  })

  it('keeps the ad user message the same when no mode is given', () => {
    const base = { brand, platform: 'tiktok' as const, durationSeconds: 12, hasAudio: false, motion: null }
    expect(adReviewUserText(base)).toContain('Judge hook, offer and call to action from what is on screen only.')
    expect(adReviewUserText({ ...base, mode: 'ad' })).toBe(adReviewUserText(base))
  })

  it('reviewVideo with no mode is the ad check: the ad question and the nine ad checks', async () => {
    const adReply = {
      brand: reelPass.brand, hook: reelPass.hook, offer: ok('Shows the can and the price.'), cta: ok('Ends on "Shop now".'),
      captions: reelPass.captions, payoff: reelPass.payoff, visual: reelPass.visual, audio: reelPass.audio,
    }
    const callModel = answer(adReply)
    const review = await reviewVideo({ videoPath: video, brand, platform: 'tiktok', callModel, probeDuration: async () => 30, motionSheets: noSheets })
    expect(callModel.mock.calls[0][0]).toBe(AD_REVIEW_SYSTEM)
    expect(review.mode).toBe('ad')
    expect(review.promptHash).toBe(AD_REVIEW_PROMPT_HASH)
    expect(Object.keys(review.checks).sort()).toEqual([...AD_CHECK_IDS].sort())
    expect(review.reason).toBe('All 9 checks passed.')
    const direct = await reviewAdVideo({ videoPath: video, brand, platform: 'tiktok', callModel: answer(adReply), probeDuration: async () => 30, motionSheets: noSheets })
    expect(direct).toEqual(review)
  })
})

describe('the check-list version and stored results (ENG-2037)', () => {
  it('bumps the version to 8, and only a version 8 result can be a Reel', () => {
    expect(AD_CHECK_VERSION).toBeGreaterThanOrEqual(8)
    expect(adCheckIdsFor(8, 'reel')).toEqual(REEL_CHECK_IDS)
    expect(adCheckIdsFor(AD_CHECK_VERSION, 'reel')).toEqual(REEL_CHECK_IDS)
    expect(adCheckIdsFor(8)).toEqual(adCheckIdsFor(7))
    // Version 7 is staging's caption accuracy list; it never carried a Reel.
    expect(adCheckIdsFor(7, 'reel')).toEqual(adCheckIdsFor(7))
    expect(adCheckIdsFor(6, 'reel')).toEqual(adCheckIdsFor(6))
    expect(adCheckIdsFor(undefined, 'reel')).toHaveLength(6)
  })

  it('still reads old stored ad results as ads, on their own version', () => {
    const six = Object.fromEntries(adCheckIdsFor(undefined).map((id) => [id, { pass: true, reason: 'ok' }]))
    expect(parseAiCheck({ checks: six, overall: 'pass' })).toMatchObject({ mode: 'ad', version: 1, overall: 'pass', passed: 6 })
    const nine = Object.fromEntries(AD_CHECK_IDS.map((id) => [id, { pass: true, reason: 'ok' }]))
    expect(parseAiCheck({ v: 6, checks: nine, overall: 'pass' })).toMatchObject({ mode: 'ad', version: 6, passed: 9 })
  })

  it('reads a stored Reel result on the Reel checks, and a missing Reel check as not checked', async () => {
    const review = await reel(answer({ ...reelPass, loop: { pass: false, reason: 'Fades to black.' } }))
    const stored = JSON.parse(JSON.stringify(review))
    const parsed = parseAiCheck(stored)
    expect(parsed).toMatchObject({ mode: 'reel', version: AD_CHECK_VERSION, overall: 'pass', warned: 1 })
    expect(parsed?.checks.map((c) => c.id)).toEqual([...REEL_CHECK_IDS])
    expect(parsed?.checks.find((c) => c.id === 'loop')?.label).toBe('Loop')

    delete stored.checks.send
    expect(parseAiCheck(stored)).toMatchObject({ overall: 'fail' })
    expect(parseAiCheck(stored)?.checks.find((c) => c.id === 'send')?.reason).toBe('Not checked.')
  })
})

describe("Andre's Reel rules (ENG-2037, 14 Nov)", () => {
  /** The question text with its line wrapping removed. */
  const flat = (text: string) => text.replace(/\s*\n\s*/g, ' ')

  it('asks the Reel hook to pass a strong visual with no hook text, and to fail only when nothing grabs attention', () => {
    const hook = flat(REEL_REVIEW_SYSTEM.slice(REEL_REVIEW_SYSTEM.indexOf('- hook:'), REEL_REVIEW_SYSTEM.indexOf('- promise:')))
    expect(hook).toContain('A visual counts on its own, with no hook text or speech')
    expect(hook).toContain('A calm, simple opening that shows what the Reel is about passes.')
    expect(hook).toContain('pass is false only when the first 2 seconds have nothing to look at')
  })

  it('asks Reel captions to fail only when the creator speaks and their words are not on screen', () => {
    const captions = flat(REEL_REVIEW_SYSTEM.slice(REEL_REVIEW_SYSTEM.indexOf('- captions:'), REEL_REVIEW_SYSTEM.indexOf('- payoff:')))
    expect(captions).toContain('pass when nobody speaks (only music, ASMR or sound effects), even with no on-screen text at all')
    expect(captions).toContain('pass is false only when the creator speaks and their words are not on screen')
  })

  it('asks Reel captions to skip borrowed audio: a trending sound, song lyrics or a film line (Ken, 20 Nov)', () => {
    const captions = flat(REEL_REVIEW_SYSTEM.slice(REEL_REVIEW_SYSTEM.indexOf('- captions:'), REEL_REVIEW_SYSTEM.indexOf('- payoff:')))
    expect(captions).toContain('Borrowed audio is not the creator speaking and needs no captions')
    expect(captions).toContain('a line from a film, TV show or another video used as the soundtrack')
  })

  it('a music-only Reel with no on-screen text passes captions, and caption accuracy is skipped', async () => {
    const review = await reel(answer({
      ...reelPass,
      captions: { pass: true, reason: 'Nobody speaks; only music plays.' },
      caption_match: { verdict: 'skip', reason: 'Nobody speaks.' },
    }))
    expect(review.overall).toBe('pass')
    expect(review.checks.captions).toEqual({ pass: true, reason: 'Nobody speaks; only music plays.' })
    expect(review.checks.caption_match).toEqual({ pass: true, status: 'skipped', reason: 'Nobody speaks.' })
  })

  it('narration with no captions still fails the Reel (Andre\'s #9 Everflask)', async () => {
    const review = await reel(answer({ ...reelPass, captions: { pass: false, reason: 'The narrator speaks with no words on screen.', at: '0:06-0:13' } }))
    expect(review.overall).toBe('fail')
    expect(review.checks.captions).toEqual({ pass: false, reason: 'The narrator speaks with no words on screen.', at: '0:06-0:13' })
  })

  it('a silent Reel passes captions from the measurement, whatever the model said', async () => {
    const callModel = answer({ ...reelPass, captions: { pass: false, reason: 'No on-screen text anywhere.' } })
    const review = await reviewReelVideo({
      videoPath: video, brand, platform: 'reels', callModel, motionSheets: noSheets,
      probeFile: async () => ({ durationSeconds: 16, isVideo: true, hasAudio: false }),
    })
    expect(review.checks.captions).toEqual({ pass: true, reason: 'No sound, so there are no spoken words that need captions.' })
    expect(review.checks.caption_match.status).toBe('skipped')
    expect(review.overall).toBe('pass')
  })

  it('caption accuracy uses the ad check: wrong words warn while CAPTION_MATCH_FAILS is off', async () => {
    const review = await reel(answer({
      ...reelPass,
      caption_match: { verdict: 'fail', reason: 'The caption names the wrong product.', at: '0:04', caption: 'Cold foam', heard: 'Cold brew' },
    }))
    expect(review.overall).toBe('pass')
    expect(review.checks.caption_match).toMatchObject({ pass: true, status: 'warn', whyNotFail: 'Caption accuracy is set to warn, not fail.' })
  })
})
