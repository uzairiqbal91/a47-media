/**
 * ENG-2226 gap 2 — claims agree: "50% off" on screen but the full price said. The model lists the ad's
 * claims and the pairs that disagree; code decides. Since 28 Nov (Andre) a conflict fails the ad and the
 * ad is held for a person, never remade. The model reply is mocked: no live model calls.
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import type { OpenRouterCompletion } from '@/lib/ai/openrouter'
import { adCheckData, formatAdCheck } from '@/lib/mcp/check-ad'

import {
  AD_REVIEW_PROMPT_HASH,
  AD_REVIEW_SYSTEM,
  CLAIMS_RULE,
  REEL_REVIEW_PROMPT_HASH,
  REEL_REVIEW_SYSTEM,
  reviewAdVideo,
  type AdReviewBrand,
} from '../ad-review'
import { CLAIMS_NONE, claimsCheck, type ClaimsReply } from '../ad-review-claims'
import { AD_CHECK_IDS, AD_CHECK_IDS_V12, AD_CHECK_LABELS, AD_CHECK_VERSION, CLAIMS_FAILS, adCheckIdsFor } from '../ad-review-checks'
import { FIX_ROUTES, PERSON_CHECKS, failingChecks } from '../auto-check-ad'
import { AD_QUESTION_V12_HASH, adQuestionV12, fingerprint } from './ad-question-history'

const brand: AdReviewBrand = {
  name: 'Lumen Dew (test)',
  hasSavedLook: true,
  colors: { background: '#f3e3da', foreground: '#2b1d17', accent: '#c4673f', surface: null },
  fonts: { heading: null, body: null },
  lookName: null,
  tone: null,
}

const base = {
  brand: { pass: true, reason: 'Colours match.' },
  hook: { pass: true, reason: 'Bold claim in the first second.' },
  offer: { pass: true, reason: 'Shows "50% off today".' },
  cta: { pass: true, reason: 'Ends on "Shop now".' },
  captions: { pass: true, reason: 'Text on screen throughout.' },
  payoff: { pass: true, reason: 'The dry patch looks calmer.', at: '0:08' },
  audio: { verdict: 'pass', reason: 'Clear voice.' },
  visual: { pass: true, reason: 'Hands and bottle stay solid.', issues: [] },
  caption_match: { verdict: 'pass', reason: 'Every caption matches.' },
  native: { verdict: 'pass', reason: 'Phone footage.' },
}

const onScreenHalf = { at: '0:03', where: 'screen' as const, text: '50% off today' }
const saidFull = { at: '0:09', where: 'spoken' as const, text: 'just $40, full price' }

/** A known wrong price: half off on screen, the full price said. */
const wrongPrice: ClaimsReply = {
  claims: [onScreenHalf, saidFull],
  conflicts: [{ first: onScreenHalf, second: saidFull }],
}

/** A good ad: the old price next to the new one, and the same discount said another way. */
const agreeing: ClaimsReply = {
  claims: [
    { at: '0:03', where: 'screen', text: 'was $40, now $20' },
    { at: '0:05', where: 'spoken', text: 'half price this week' },
    { at: '0:10', where: 'screen', text: '50% off' },
  ],
  conflicts: [],
}

function completion(content: string): OpenRouterCompletion {
  return { content, finishReason: 'stop', model: 'google/gemini-4-argon', usage: null, costUsd: 0.012, requestId: 'req' } as OpenRouterCompletion
}

let dir: string
let video: string
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'ad-claims-'))
  video = join(dir, 'ad.mp4')
  await writeFile(video, Buffer.from('not really a video'))
})
afterAll(async () => rm(dir, { recursive: true, force: true }))

async function review(claims: unknown, hasAudio: boolean | null = true) {
  const callModel = vi.fn().mockResolvedValue(completion(JSON.stringify({ ...base, claims })))
  const result = await reviewAdVideo({
    videoPath: video,
    brand,
    platform: 'tiktok',
    callModel,
    probeFile: async () => ({ durationSeconds: 12, isVideo: true, hasAudio }),
    motionSheets: async () => null,
  })
  return { result, callModel }
}

describe('claims agree check list (ENG-2226)', () => {
  it('is new in version 13, so older stored results keep their checks and meaning', () => {
    expect(AD_CHECK_VERSION).toBe(13)
    expect(adCheckIdsFor(13)).toEqual(AD_CHECK_IDS)
    expect(AD_CHECK_IDS).toContain('claims')
    expect(adCheckIdsFor(12)).toEqual(AD_CHECK_IDS_V12)
    expect(adCheckIdsFor(12)).not.toContain('claims')
    expect(adCheckIdsFor(13, 'reel')).not.toContain('claims')
    expect(AD_CHECK_LABELS.claims).toBe('Claims agree')
  })

  it('fails the ad (Andre, 28 Nov), and a fail goes to a person, never a paid remake', () => {
    expect(CLAIMS_FAILS).toBe(true)
    expect(PERSON_CHECKS).toContain('claims')
    expect(FIX_ROUTES.claims).toBe('person')
  })
})

describe('the question', () => {
  it('asks for the claims and the pairs that disagree, in the same call', () => {
    expect(AD_REVIEW_SYSTEM).toContain(CLAIMS_RULE)
    expect(AD_REVIEW_SYSTEM).toContain('Judge fourteen things.')
    expect(CLAIMS_RULE).toContain('Do not judge whether a claim is true')
    expect(CLAIMS_RULE).toContain('"was $40, now $20"')
    // The answer's example shows no conflict, so it never hints that one is expected.
    expect(AD_REVIEW_SYSTEM).toContain('"conflicts":[]}')
  })

  it('keeps version 12 word for word once claims agree is taken out', () => {
    expect(adQuestionV12()).not.toContain('"claims"')
    expect(adQuestionV12()).toContain('Judge thirteen things.')
    expect(fingerprint(adQuestionV12())).toBe(AD_QUESTION_V12_HASH)
    expect(AD_REVIEW_PROMPT_HASH).not.toBe(AD_QUESTION_V12_HASH)
  })

  it('leaves the Reel question word for word', () => {
    expect(REEL_REVIEW_SYSTEM).not.toContain('"claims"')
    // `23b51f600c55` since the step-order line in the shared visual rule (ENG-2226 gap 1); claims never changes it.
    expect(REEL_REVIEW_PROMPT_HASH).toBe('23b51f600c55')
  })
})

describe('claimsCheck', () => {
  it('fails on a wrong price, quoting both claims and their seconds', () => {
    expect(claimsCheck(wrongPrice, true)).toEqual({
      pass: false,
      reason: '"50% off today" (on screen at 0:03) disagrees with "just $40, full price" (said at 0:09).',
      at: '0:03',
      issues: [{ at: '0:03', what: '"50% off today" (on screen at 0:03) disagrees with "just $40, full price" (said at 0:09)' }],
    })
  })

  it('only warns with the switch off', () => {
    expect(claimsCheck(wrongPrice, true, false)).toMatchObject({
      pass: true,
      status: 'warn',
      at: '0:03',
      whyNotFail: 'Claims agree is set to warn, not fail.',
    })
  })

  it('passes claims that agree and names them', () => {
    expect(claimsCheck(agreeing, true)).toEqual({
      pass: true,
      reason: 'The ad\'s claims agree: "was $40, now $20", "half price this week", "50% off".',
    })
  })

  it('is skipped when the ad states no claim, or gives no answer', () => {
    expect(claimsCheck({ claims: [], conflicts: [] }, true)).toEqual(CLAIMS_NONE)
    expect(claimsCheck(undefined, true)).toMatchObject({ pass: true, status: 'skipped' })
  })

  it('drops a spoken claim on a file with no sound, so it cannot make a conflict', () => {
    expect(claimsCheck(wrongPrice, false)).toEqual({ pass: true, reason: 'The ad\'s claims agree: "50% off today".' })
  })

  it('never flags a claim against the same words', () => {
    const same = { ...onScreenHalf, at: '0:10', where: 'spoken' as const, text: ' 50% OFF today ' }
    expect(claimsCheck({ claims: [onScreenHalf], conflicts: [{ first: onScreenHalf, second: same }] }, true).status).toBeUndefined()
  })
})

describe('reviewAdVideo with claims agree', () => {
  it('a wrong price fails the ad, and check_ad shows it as a fail', async () => {
    const { result } = await review(wrongPrice)
    expect(result.v).toBe(13)
    expect(result.overall).toBe('fail')
    expect(result.checks.claims).toMatchObject({ pass: false, at: '0:03' })
    expect(result.checks.claims.status).toBeUndefined()
    expect(failingChecks(result)).toEqual(['claims'])
    expect(adCheckData(result, 1).checks).toContainEqual(expect.objectContaining({
      check: 'claims agree',
      status: 'fail',
      pass: false,
      at: '0:03',
    }))
    expect(formatAdCheck(result, 1)).toContain('"50% off today" (on screen at 0:03) disagrees with "just $40, full price" (said at 0:09)')
    expect(formatAdCheck(result, 1)).not.toContain('Warning, claims agree')
  })

  it('leaves a good ad alone', async () => {
    const { result } = await review(agreeing)
    expect(result.checks.claims).toMatchObject({ pass: true })
    expect(result.checks.claims.status).toBeUndefined()
    expect(result.overall).toBe('pass')
  })

  it('keeps the other answers when the claims answer is odd or missing', async () => {
    const odd = await review('lots of claims')
    expect(odd.result.checks.claims).toMatchObject({ pass: true, status: 'skipped' })
    expect(odd.result.checks.hook.pass).toBe(true)
    const missing = await review(undefined)
    expect(missing.result.checks.claims).toMatchObject({ pass: true, status: 'skipped' })
    expect(missing.result.overall).toBe('pass')
  })

  it('is not checked, like the other checks that fail, when the model gives no usable answer', async () => {
    const callModel = vi.fn().mockResolvedValue(completion('not json'))
    const result = await reviewAdVideo({
      videoPath: video,
      brand,
      platform: 'tiktok',
      callModel,
      probeFile: async () => ({ durationSeconds: 12, isVideo: true, hasAudio: true }),
      motionSheets: async () => null,
    })
    expect(result.checks.claims).toMatchObject({ pass: false })
    expect(result.checks.claims.reason).toMatch(/^Not checked:/)
    expect(result.checks.claims.status).toBeUndefined()
  })
})
