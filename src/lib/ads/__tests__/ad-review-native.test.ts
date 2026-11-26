/**
 * ENG-2262 — feels native: does the video look like something a real person filmed, or like every
 * other AI ad? Warn only, never fail, in the same single call.
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import type { OpenRouterCompletion } from '@/lib/ai/openrouter'
import { adCheckData } from '@/lib/mcp/check-ad'

import {
  AD_REVIEW_PROMPT_HASH,
  AD_REVIEW_SYSTEM,
  NATIVE_RULE,
  REEL_REVIEW_PROMPT_HASH,
  REEL_REVIEW_SYSTEM,
  nativeCheck,
  reviewAdVideo,
  type AdReviewBrand,
} from '../ad-review'
import { AD_CHECK_IDS_V11, AD_CHECK_LABELS, AD_CHECK_VERSION, REEL_CHECK_IDS, adCheckIdsFor } from '../ad-review-checks'
import { parseAiCheck } from '../ad-review-view'
import { failingChecks } from '../auto-check-ad'
import {
  AD_QUESTION_V10_HASH,
  AD_QUESTION_V11_HASH,
  AD_QUESTION_V8_HASH,
  AD_QUESTION_V9_HASH,
  adQuestionV10,
  adQuestionV11,
  adQuestionV8,
  adQuestionV9,
  fingerprint,
} from './ad-question-history'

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
  offer: { pass: true, reason: 'Shows "20% off your first order".' },
  cta: { pass: true, reason: 'Ends on "Try it tonight".' },
  captions: { pass: true, reason: 'Text on screen throughout.' },
  payoff: { pass: true, reason: 'The dry patch looks calmer.', at: '0:08' },
  audio: { verdict: 'pass', reason: 'Clear voice.' },
  visual: { pass: true, reason: 'Hands and bottle stay solid.', issues: [] },
  caption_match: { verdict: 'pass', reason: 'Every caption matches.' },
}

const plastic = {
  verdict: 'warn' as const,
  reason: 'Her skin looks airbrushed.',
  signs: [
    { kind: 'skin' as const, at: '0:02', what: 'In shot 1 her cheeks have no pores, like a doll.' },
    { kind: 'stock' as const, at: '0:12', what: 'The bottle gleams on a seamless peach backdrop.' },
  ],
}

function completion(content: string): OpenRouterCompletion {
  return { content, finishReason: 'stop', model: 'google/gemini-4-argon', usage: null, costUsd: 0.012, requestId: 'req' } as OpenRouterCompletion
}

let dir: string
let video: string
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'ad-native-'))
  video = join(dir, 'ad.mp4')
  await writeFile(video, Buffer.from('not really a video'))
})
afterAll(async () => rm(dir, { recursive: true, force: true }))

async function review(native: unknown) {
  const callModel = vi.fn().mockResolvedValue(completion(JSON.stringify({ ...base, native })))
  return reviewAdVideo({
    videoPath: video,
    brand,
    platform: 'tiktok',
    callModel,
    probeFile: async () => ({ durationSeconds: 12, isVideo: true, hasAudio: true }),
    motionSheets: async () => null,
  })
}

describe('feels native check list (ENG-2262)', () => {
  it('is new in version 11, so older stored results keep their checks and meaning', () => {
    expect(AD_CHECK_VERSION).toBeGreaterThanOrEqual(11)
    expect(adCheckIdsFor(11)).toEqual(AD_CHECK_IDS_V11)
    expect(AD_CHECK_IDS_V11).toContain('native')
    expect(adCheckIdsFor(10)).not.toContain('native')
    expect(adCheckIdsFor(10)).toContain('on_plan')
    const twelve = Object.fromEntries(adCheckIdsFor(10).map((id) => [id, { pass: true, reason: 'ok' }]))
    const parsed = parseAiCheck({ v: 10, checks: twelve, overall: 'pass' })
    expect(parsed).toMatchObject({ overall: 'pass', passed: 12 })
    expect(parsed?.checks.map((c) => c.id)).not.toContain('native')
  })

  it('is an ad check only', () => {
    expect(REEL_CHECK_IDS).not.toContain('native')
    expect(adCheckIdsFor(11, 'reel')).toEqual(REEL_CHECK_IDS)
    expect(AD_CHECK_LABELS.native).toBe('Feels native')
  })
})

describe('feels native question', () => {
  it('is asked in the ad question, as a twelfth thing, and passes creator-style footage', () => {
    expect(AD_REVIEW_SYSTEM).toContain(NATIVE_RULE)
    expect(adQuestionV11()).toContain('Judge twelve things.')
    expect(AD_REVIEW_SYSTEM).toContain('"native":{"verdict":"warn"')
    expect(NATIVE_RULE).toContain('this check never fails')
    expect(NATIVE_RULE).toContain('a person talking to a selfie camera')
    // Week 45 re-run (ENG-2262): a borderline styled pour flipped once in 3 runs, so unsure passes.
    expect(NATIVE_RULE).toContain('When you are unsure, pass.')
  })

  it('pins the new fingerprint, and leaves versions 10, 9 and 8 word for word', () => {
    // Re-pinned after ENG-2263 rewrote the visual rule on staging; the feels-native wording is unchanged.
    // ENG-2379 added proof after it: version 11's question is today's without the proof wording.
    // ENG-2360 rewrote the visual rule again (soft products), so version 11 and the current hash both move.
    expect(fingerprint(adQuestionV11())).toBe(AD_QUESTION_V11_HASH)
    expect(AD_REVIEW_PROMPT_HASH).not.toBe(AD_QUESTION_V11_HASH)
    expect(fingerprint(adQuestionV10())).toBe(AD_QUESTION_V10_HASH)
    expect(fingerprint(adQuestionV9())).toBe(AD_QUESTION_V9_HASH)
    expect(fingerprint(adQuestionV8())).toBe(AD_QUESTION_V8_HASH)
  })

  it('leaves the Reel question word for word', () => {
    expect(REEL_REVIEW_SYSTEM).not.toContain('"native"')
    expect(REEL_REVIEW_PROMPT_HASH).toBe('4aa1917a550c')
  })
})

describe('nativeCheck', () => {
  it('passes with no sign', () => {
    expect(nativeCheck({ verdict: 'pass', reason: 'Handheld phone footage at a real counter.' })).toEqual({
      pass: true,
      reason: 'Handheld phone footage at a real counter.',
    })
  })

  it('warns with each sign and its second, never a fail', () => {
    expect(nativeCheck(plastic)).toEqual({
      pass: true,
      status: 'warn',
      reason: 'Plastic skin: In shot 1 her cheeks have no pores, like a doll at 0:02; Stock look: The bottle gleams on a seamless peach backdrop at 0:12.',
      at: '0:02',
      issues: [
        { at: '0:02', what: 'Plastic skin: In shot 1 her cheeks have no pores, like a doll' },
        { at: '0:12', what: 'Stock look: The bottle gleams on a seamless peach backdrop' },
      ],
      whyNotFail: 'Feels native only warns: how real a video looks is a judgement, not a mistake.',
    })
    expect(nativeCheck({ ...plastic, verdict: 'fail' }).pass).toBe(true)
  })

  it('passes a warning or fail with no sign to point to', () => {
    expect(nativeCheck({ verdict: 'fail', reason: 'Feels a bit AI.' })).toEqual({ pass: true, reason: 'Nothing named looks like a stock or AI ad.' })
  })

  it('is skipped with no answer', () => {
    expect(nativeCheck(undefined)).toMatchObject({ pass: true, status: 'skipped' })
  })
})

describe('reviewAdVideo with feels native', () => {
  it('a warning never fails the ad, and check_ad shows it as a warning', async () => {
    const result = await review(plastic)
    expect(result.overall).toBe('pass')
    expect(result.reason).toContain('Warning on feels native')
    expect(failingChecks(result)).toEqual([])
    expect(adCheckData(result, 1).checks).toContainEqual({
      check: 'feels native',
      status: 'warn',
      pass: true,
      warning: result.checks.native.reason,
      at: '0:02',
    })
  })

  it('keeps the other answers when the feels native answer is odd', async () => {
    const result = await review({ verdict: 'meh' })
    expect(result.checks.native).toMatchObject({ pass: true, status: 'skipped' })
    expect(result.checks.hook.pass).toBe(true)
    expect(result.overall).toBe('pass')
  })

  it('is left out, never failed, when the model gives no usable answer', async () => {
    const callModel = vi.fn().mockResolvedValue(completion('not json'))
    const result = await reviewAdVideo({
      videoPath: video,
      brand,
      platform: 'tiktok',
      callModel,
      probeFile: async () => ({ durationSeconds: 12, isVideo: true, hasAudio: true }),
      motionSheets: async () => null,
    })
    expect(result.checks.native).toMatchObject({ pass: true, status: 'skipped' })
  })
})
