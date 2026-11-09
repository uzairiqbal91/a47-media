// @vitest-environment node
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import type { BrandIdentity } from '@/lib/brand/brand-identity'
import type { OpenRouterCompletion } from '@/lib/ai/openrouter'

import { adReviewBrandBlock, checkAdLength, reviewAdVideo, type AdReviewBrand } from '../ad-review'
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
    expect(checkAdLength(8.2, 'reels')).toEqual({ pass: false, reason: '8.2s is shorter than 9–60s for reels.' })
    expect(checkAdLength(61, 'tiktok').pass).toBe(false)
    expect(checkAdLength(null, 'tiktok').pass).toBe(false)
  })
  it('takes configurable ranges', () => {
    const ranges = { tiktok: { minSeconds: 5, maxSeconds: 10 }, reels: { minSeconds: 9, maxSeconds: 60 }, shorts: { minSeconds: 9, maxSeconds: 60 }, meta_feed: { minSeconds: 6, maxSeconds: 30 } }
    expect(checkAdLength(8, 'tiktok', ranges).pass).toBe(true)
    expect(checkAdLength(12, 'tiktok', ranges).pass).toBe(false)
  })
})

describe('reviewAdVideo', () => {
  it('returns six checks, an overall pass and the model cost', async () => {
    const callModel = vi.fn().mockResolvedValue(completion(JSON.stringify(allPass)))
    const review = await reviewAdVideo({ videoPath: video, brand, platform: 'tiktok', callModel, probeDuration: async () => 14.2 })
    expect(review.overall).toBe('pass')
    expect(review.reason).toBe('All six checks passed.')
    expect(Object.keys(review.checks).sort()).toEqual(['brand', 'captions', 'cta', 'hook', 'length', 'offer'])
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
