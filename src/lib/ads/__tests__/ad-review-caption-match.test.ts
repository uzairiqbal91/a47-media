// @vitest-environment node
/**
 * ENG-2135 — caption accuracy: the captions say the spoken words, while they are spoken. One more
 * question in the same check_ad call, so no extra cost. Uses the existing model fakes only.
 */
import { createHash } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import type { OpenRouterCompletion } from '@/lib/ai/openrouter'

import {
  AD_CAPTION_MATCH_SILENT,
  AD_REVIEW_SYSTEM,
  CAPTION_MATCH_RULE,
  adReviewReplySchema,
  captionMatchCheck,
  reviewAdVideo,
  type AdReviewBrand,
} from '../ad-review'
import { AD_CHECK_IDS, AD_CHECK_VERSION, CAPTION_MATCH_FAILS, adCheckIdsFor } from '../ad-review-checks'
import { parseAiCheck } from '../ad-review-view'
import { adQuestionV8, fingerprint } from './ad-question-history'
import { CAPTION_FIX_CHECKS, failingChecks } from '../auto-check-ad'
import type { PlanCheckId } from '../plan-check'

/** The question with the visual rule and its example field cut out (ENG-2263 rewrote only those). */
const withoutVisualRule = (system: string) =>
  system.replace(/- visual:[\s\S]*?\n(?=- caption_match:)/, '').replace(',"serious":true', '')

const brand: AdReviewBrand = {
  name: 'Ember Roast (test)',
  hasSavedLook: true,
  colors: { background: '#1a1410', foreground: '#f6efe6', accent: '#e8742b', surface: null },
  fonts: { heading: null, body: null },
  lookName: null,
  tone: null,
}

const base = {
  brand: { pass: true, reason: 'Colours match.' },
  hook: { pass: true, reason: 'Bold claim in the first second.' },
  offer: { pass: true, reason: 'Shows "$0.80 a cup".' },
  cta: { pass: true, reason: 'Ends on "Shop the drop".' },
  captions: { pass: true, reason: 'Text on screen throughout.' },
  payoff: { pass: true, reason: 'The pour fills the glass.', at: '0:06' },
  audio: { verdict: 'pass', reason: 'Clear voice.' },
  visual: { pass: true, reason: 'Hands and cup stay solid.', issues: [] },
}

const drift = {
  verdict: 'fail' as const,
  reason: 'The caption shows a different price from the one spoken.',
  at: '0:04–0:06',
  caption: 'Half price today',
  heard: 'twenty percent off today',
}

function completion(content: string): OpenRouterCompletion {
  return { content, finishReason: 'stop', model: 'google/gemini-4-argon', usage: null, costUsd: 0.012, requestId: 'req' } as OpenRouterCompletion
}

let dir: string
let video: string
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'ad-caption-match-'))
  video = join(dir, 'ad.mp4')
  await writeFile(video, Buffer.from('not really a video'))
})
afterAll(async () => rm(dir, { recursive: true, force: true }))

async function review(captionMatch: unknown, hasAudio: boolean | null = true) {
  const callModel = vi.fn().mockResolvedValue(completion(JSON.stringify({ ...base, caption_match: captionMatch })))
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

describe('caption accuracy check list (ENG-2135)', () => {
  it('is new in version 7, so older stored results keep their checks and meaning', () => {
    // Version 8 (ENG-2037) added Reel mode; the ad checks are version 7's.
    expect(AD_CHECK_VERSION).toBeGreaterThanOrEqual(8)
    expect(adCheckIdsFor(8)).toEqual(adCheckIdsFor(7))
    expect(AD_CHECK_IDS).toContain('caption_match')
    expect(adCheckIdsFor(7)).toContain('caption_match')
    expect(adCheckIdsFor(6)).not.toContain('caption_match')
    expect(adCheckIdsFor(6)).toHaveLength(9)
    const nine = Object.fromEntries(adCheckIdsFor(6).map((id) => [id, { pass: true, reason: 'ok' }]))
    expect(parseAiCheck({ v: 6, checks: nine, overall: 'pass' })).toMatchObject({ overall: 'pass', passed: 9 })
  })

  it('warns until a staging run proves it, and a caption fail is a caption fix, not a remake', () => {
    expect(CAPTION_MATCH_FAILS).toBe(false)
    expect(CAPTION_FIX_CHECKS).toContain('caption_match')
  })

  it('is a check id the free plan check can name', () => {
    const id: PlanCheckId = 'caption_match'
    expect(id).toBe('caption_match')
  })
})

describe('caption accuracy question', () => {
  it('is asked in the same call, with the plan as context only', () => {
    expect(AD_REVIEW_SYSTEM).toContain(CAPTION_MATCH_RULE)
    expect(adQuestionV8()).toContain('Judge nine things.')
    expect(AD_REVIEW_SYSTEM).toContain('compare the captions\nyou see with the speech you hear, never with the plan.')
    expect(AD_REVIEW_SYSTEM).toContain('"caption_match":{"verdict":"fail"')
    expect(CAPTION_MATCH_RULE).toContain('A lead of about 1 second is a fail.')
    expect(CAPTION_MATCH_RULE).not.toContain('more than about 1 second')
  })

  it('pins the new prompt fingerprint', () => {
    // Staging's question (ENG-2263 visual rule included), once product match is taken out (ENG-2260).
    expect(fingerprint(adQuestionV8())).toBe('6b2a68901f8a')
  })

  it('leaves the other ad questions word for word as they were in version 6', () => {
    // ENG-2263 rewrote the visual rule, so it is cut out here. Product match is already gone.
    const v6 = withoutVisualRule(adQuestionV8())
      .replace(`${CAPTION_MATCH_RULE}\n`, '')
      .replace('For caption_match, the plan\'s captions are only what was meant to be burned in: compare the captions\nyou see with the speech you hear, never with the plan.\n', '')
      .replace('Judge nine things.', 'Judge eight things.')
      .replace(/,"caption_match":\{[^}]*\}\}`?$/, '}')
    expect(createHash('sha256').update(v6).digest('hex').slice(0, 12)).toBe('8d245c16394a')
  })
})

describe('captionMatchCheck', () => {
  it('passes when every caption matches', () => {
    expect(captionMatchCheck({ verdict: 'pass', reason: 'Every caption matches the voice.' }, true)).toEqual({
      pass: true,
      reason: 'Every caption matches the voice.',
    })
  })

  it('warns on a small wording difference, quoting the caption and what was heard', () => {
    const check = captionMatchCheck(
      { verdict: 'warn', reason: 'One filler word is missing.', at: '0:02', caption: 'This is the one', heard: 'so this is the one' },
      true,
    )
    expect(check).toMatchObject({ pass: true, status: 'warn', at: '0:02', whyNotFail: 'Only a small wording difference.' })
    expect(check.reason).toBe('One filler word is missing. Caption: "This is the one". Heard: "so this is the one".')
  })

  it('warns on a clear mismatch while CAPTION_MATCH_FAILS is off, and fails with it on', () => {
    expect(captionMatchCheck(drift, true)).toMatchObject({
      pass: true,
      status: 'warn',
      at: '0:04–0:06',
      whyNotFail: 'Caption accuracy is set to warn, not fail.',
    })
    const failed = captionMatchCheck(drift, true, true)
    expect(failed).toEqual({
      pass: false,
      reason: 'The caption shows a different price from the one spoken. Caption: "Half price today". Heard: "twenty percent off today".',
      at: '0:04–0:06',
    })
  })

  it('skips when nobody speaks: measured silent, heard silent, or no answer', () => {
    expect(captionMatchCheck(drift, false)).toBe(AD_CAPTION_MATCH_SILENT)
    expect(captionMatchCheck({ verdict: 'skip', reason: 'Only music, nobody speaks.' }, true)).toEqual({
      pass: true,
      status: 'skipped',
      reason: 'Only music, nobody speaks.',
    })
    expect(captionMatchCheck(undefined, true)).toMatchObject({ pass: true, status: 'skipped' })
  })

  it('keeps the other answers when the caption answer is missing or odd', () => {
    expect(adReviewReplySchema.safeParse(base).success).toBe(true)
    const odd = adReviewReplySchema.safeParse({ ...base, caption_match: { verdict: 'maybe' } })
    expect(odd.success).toBe(true)
    expect(odd.success && odd.data.caption_match).toBeUndefined()
  })
})

describe('caption accuracy in the verdict', () => {
  it('a pass counts as one of 10 checks', async () => {
    const { result, callModel } = await review({ verdict: 'pass', reason: 'Every caption matches.' })
    expect(callModel).toHaveBeenCalledTimes(1)
    expect(result.v).toBe(AD_CHECK_VERSION)
    expect(result.overall).toBe('pass')
    // Product match is skipped here: no product photo was given (ENG-2260).
    expect(result.reason).toBe('All 10 checks passed.')
  })

  it('a mismatch warns and never fails the ad while it is set to warn', async () => {
    const { result } = await review(drift)
    expect(result.checks.caption_match).toMatchObject({ pass: true, status: 'warn', at: '0:04–0:06' })
    expect(result.overall).toBe('pass')
    expect(result.reason).toContain('Warning on caption accuracy')
    expect(failingChecks(result)).toEqual([])
  })

  it('a silent file is skipped by measurement, whatever the model says', async () => {
    const { result } = await review(drift, false)
    expect(result.checks.caption_match).toEqual(AD_CAPTION_MATCH_SILENT)
    expect(result.overall).toBe('pass')
  })

  it('a skipped check is left out of the count', async () => {
    const { result } = await review({ verdict: 'skip', reason: 'Nobody speaks.' })
    expect(result.checks.caption_match.status).toBe('skipped')
    expect(result.reason).toBe('All 9 checks passed.')
  })
})
