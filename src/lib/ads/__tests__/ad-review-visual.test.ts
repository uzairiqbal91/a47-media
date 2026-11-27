// @vitest-environment node
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import type { OpenRouterCompletion } from '@/lib/ai/openrouter'
import { ffmpegBinaryPath } from '@/lib/clip-reel/compose-seventy-thirty'

import { AD_REVIEW_SYSTEM, REEL_REVIEW_SYSTEM, reviewAdVideo, VISUAL_FAILS, visualCheck, type AdReviewBrand } from '../ad-review'
import { adQuestionV8 } from './ad-question-history'
import { AD_CHECK_IDS, AD_CHECK_VERSION, adCheckIdsFor } from '../ad-review-checks'
import { makeMotionSheets, MOTION_MAX_SHEETS, motionFps, motionSheetArgs, motionSheetLabel } from '../ad-review-frames'
import { parseAiCheck } from '../ad-review-view'

const brand: AdReviewBrand = {
  name: 'Lumen Dew (test)',
  hasSavedLook: false,
  colors: { background: '#fff', foreground: '#000', accent: '#c96', surface: null },
  fonts: { heading: null, body: null },
  lookName: null,
  tone: null,
}

const reply = (visual: unknown) => ({
  brand: { pass: true, reason: 'Fine.' },
  hook: { pass: true, reason: 'Fine.' },
  offer: { pass: true, reason: 'Fine.' },
  cta: { pass: true, reason: 'Fine.' },
  captions: { pass: true, reason: 'Fine.' },
  payoff: { pass: true, reason: 'Fine.' },
  audio: { verdict: 'pass', reason: 'Clear.' },
  visual,
})

const completion = (content: string): OpenRouterCompletion =>
  ({ content, finishReason: 'stop', model: 'google/gemini-4-argon', usage: null, costUsd: 0.02, requestId: 'r' }) as OpenRouterCompletion

let dir: string
let video: string
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'ad-visual-'))
  video = join(dir, 'ad.mp4')
  await writeFile(video, Buffer.from('not really a video'))
})
afterAll(async () => rm(dir, { recursive: true, force: true }))

describe('visual quality check list (ENG-2015 part 2)', () => {
  it('is in version 4 only, so older stored results keep their checks and meaning', () => {
    expect(AD_CHECK_VERSION).toBeGreaterThanOrEqual(8)
    expect(adCheckIdsFor(5)).toContain('visual')
    expect(adCheckIdsFor(4)).toContain('visual')
    expect(adCheckIdsFor(3)).not.toContain('visual')
    expect(adCheckIdsFor(3)).toHaveLength(8)
    expect(adCheckIdsFor(undefined)).toHaveLength(6)
    const eight = Object.fromEntries(adCheckIdsFor(3).map((id) => [id, { pass: true, reason: 'ok' }]))
    expect(parseAiCheck({ v: 3, checks: eight, overall: 'pass' })).toMatchObject({ overall: 'pass', passed: 8 })
    // A version 4 result with no visual answer reads "Not checked", never a silent pass.
    expect(parseAiCheck({ v: 4, checks: eight, overall: 'pass' })).toMatchObject({ overall: 'fail', passed: 8 })
  })
})

describe('visualCheck', () => {
  const flagged = {
    pass: false,
    reason: 'A hand moves through the bottle.',
    issues: [
      { at: '0:03', what: 'The hand holding the dropper bottle passes through the bottle.' },
      { at: '0:09', what: 'Serum is dropped on one hand, then rubbed in with both' },
    ],
  }

  it('warns by default and names each mistake with its second', () => {
    expect(VISUAL_FAILS).toBe(false)
    expect(visualCheck(flagged)).toEqual({
      pass: true,
      status: 'warn',
      reason: 'The hand holding the dropper bottle passes through the bottle at 0:03; Serum is dropped on one hand, then rubbed in with both at 0:09.',
      at: '0:03',
      issues: [
        { at: '0:03', what: 'The hand holding the dropper bottle passes through the bottle' },
        { at: '0:09', what: 'Serum is dropped on one hand, then rubbed in with both' },
      ],
      whyNotFail: 'Visual quality is set to warn, not fail.',
    })
  })

  it('fails the ad when the switch is on', () => {
    expect(visualCheck(flagged, true)).toMatchObject({ pass: false, at: '0:03' })
    expect(visualCheck(flagged, true).status).toBeUndefined()
  })

  it('flags only serious mistakes, and names small ones in a pass (ENG-2263)', () => {
    const mixed = {
      pass: false,
      reason: 'x',
      issues: [
        { at: '0:04', what: 'Grounds fall from a scoop that stays full', serious: false },
        { at: '0:09', what: 'Serum is dropped on one hand, then applied with both', serious: true },
      ],
    }
    expect(visualCheck(mixed)).toMatchObject({
      status: 'warn',
      reason: 'Serum is dropped on one hand, then applied with both.',
      at: '0:09',
      issues: [{ at: '0:09', what: 'Serum is dropped on one hand, then applied with both' }],
    })
    const smallOnly = { pass: false, reason: 'x', issues: [mixed.issues[0]] }
    expect(visualCheck(smallOnly)).toEqual({
      pass: true,
      reason: 'No serious AI mistakes. Small ones, not counted: Grounds fall from a scoop that stays full at 0:04.',
    })
    expect(visualCheck(smallOnly, true).pass).toBe(true)
  })

  it('takes the verdict from the issues, not the model\'s own pass', () => {
    const contradicts = { pass: true, reason: 'Fine.', issues: [{ at: '0:03', what: 'The bottle melts', serious: true }] }
    expect(visualCheck(contradicts)).toMatchObject({ status: 'warn', reason: 'The bottle melts.', at: '0:03' })
  })

  it('changes only the visual rule: the rest of the ad and Reel questions are as on staging before', () => {
    const cut = (system: string) =>
      system.replace(/- visual:[\s\S]*?\n(?=- caption_match:)/, '').replace(',"serious":true', '')
    const hash = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 12)
    // Product match (ENG-2260) is removed first. What remains, minus the visual rule, is the pre-ENG-2263 question.
    expect(hash(cut(adQuestionV8()))).toBe('0d0f95454193')
    expect(hash(cut(REEL_REVIEW_SYSTEM))).toBe('773ba96f4ef4')
  })

  it('ENG-2360: a soft product that stays a solid lump is serious, and a soft product spreading is not a mistake', () => {
    for (const system of [AD_REVIEW_SYSTEM, REEL_REVIEW_SYSTEM]) {
      expect(system).toContain('stays a firm ball or solid lump when it is pressed onto lips, skin or a')
      expect(system).toContain('smearing or thinning as it is applied is not a mistake')
    }
  })

  it('ENG-2226: asks for steps shown before the step they need, and not for a result-first opening or a reveal', () => {
    for (const system of [AD_REVIEW_SYSTEM, REEL_REVIEW_SYSTEM]) {
      expect(system).toContain('a step shown before the step it needs, inside one continuous run of shots')
      expect(system).toContain('Give that issue "order":true.')
      expect(system).toContain('a before-and-after, or a reveal is')
      expect(system).toContain('never a detail inside one shot such as steam, a level or a colour')
      expect(system).toContain('Wrong order is not a method that would fail in real life: only judge which step')
    }
  })

  it('ENG-2226: a step out of order warns by default, reads apart from other mistakes and keeps its mark', () => {
    const outOfOrder = {
      pass: false,
      reason: 'Out of order.',
      issues: [{ at: '0:02', what: 'The cake is sliced and eaten before it goes into the oven', serious: true, order: true }],
    }
    expect(visualCheck(outOfOrder)).toEqual({
      pass: true,
      status: 'warn',
      whyNotFail: 'Visual quality is set to warn, not fail.',
      reason: 'Steps out of order: The cake is sliced and eaten before it goes into the oven.',
      at: '0:02',
      issues: [{ at: '0:02', what: 'Steps out of order: The cake is sliced and eaten before it goes into the oven', order: true }],
    })
    // With the switch on it fails, like any other serious visual mistake.
    expect(visualCheck(outOfOrder, true)).toMatchObject({ pass: false })
  })

  it('ENG-2226: a step out of order is serious even when the model marks it small or leaves serious out', () => {
    for (const serious of [false, undefined]) {
      const check = visualCheck({ pass: true, reason: 'Fine.', issues: [{ at: '0:04', what: 'A drink is sipped before it is poured', serious, order: true }] })
      expect(check).toMatchObject({ status: 'warn', issues: [{ order: true }] })
    }
  })

  it('ENG-2226: other mistakes carry no order mark, and both kinds are listed together', () => {
    const check = visualCheck({
      pass: false,
      reason: 'Two mistakes.',
      issues: [
        { at: '0:01', what: 'The hand passes through the jar', serious: true },
        { at: '0:05', what: 'The pack is used before it is opened', serious: true, order: true },
      ],
    })
    expect(check.issues).toEqual([
      { at: '0:01', what: 'The hand passes through the jar' },
      { at: '0:05', what: 'Steps out of order: The pack is used before it is opened', order: true },
    ])
    expect(check.reason).toBe('The hand passes through the jar at 0:01; Steps out of order: The pack is used before it is opened at 0:05.')
  })

  it('asks the model to mark each mistake serious or not', () => {
    expect(AD_REVIEW_SYSTEM).toContain('"serious":true')
    expect(AD_REVIEW_SYSTEM).toContain('"serious" is false for everything else')
  })

  it('passes a clean video, and falls back to the reason when no issue is listed', () => {
    expect(visualCheck({ pass: true, reason: 'Hands and product stay solid.' })).toEqual({ pass: true, reason: 'Hands and product stay solid.' })
    expect(visualCheck({ pass: false, reason: 'The label text is garbled.', at: '0:05' })).toMatchObject({
      status: 'warn',
      reason: 'The label text is garbled.',
      at: '0:05',
    })
  })
})

describe('reviewAdVideo with visual quality', () => {
  it('asks visual quality in the same single call, with the motion sheets after the video', async () => {
    const callModel = vi.fn().mockResolvedValue(completion(JSON.stringify(reply({
      pass: false,
      reason: 'x',
      issues: [{ at: '0:04', what: 'The hand bends through the bottle' }],
    }))))
    const motionSheets = vi.fn().mockResolvedValue({
      fps: 4,
      sheets: [
        { startSec: 0, endSec: 1.75, base64: 'AAA', mimeType: 'image/jpeg' },
        { startSec: 2, endSec: 3.75, base64: 'BBB', mimeType: 'image/jpeg' },
      ],
    })
    const review = await reviewAdVideo({ videoPath: video, brand, platform: 'tiktok', callModel, probeDuration: async () => 10, motionSheets })
    expect(callModel).toHaveBeenCalledTimes(1)
    const [system, , userText, options] = callModel.mock.calls[0]
    expect(system).toBe(AD_REVIEW_SYSTEM)
    expect(userText).toContain('MOTION SHEETS: 2 picture(s)')
    expect(options.extraParts).toEqual([
      { type: 'text', text: expect.stringContaining('0.00s–1.75s') },
      { type: 'image', base64: 'AAA', mimeType: 'image/jpeg' },
      { type: 'text', text: expect.stringContaining('2.00s–3.75s') },
      { type: 'image', base64: 'BBB', mimeType: 'image/jpeg' },
    ])
    expect(review.motion).toEqual({ fps: 4, sheets: 2 })
    expect(review.checks.visual).toMatchObject({ status: 'warn', reason: 'The hand bends through the bottle.', at: '0:04' })
    // A warning never fails the ad.
    expect(review.overall).toBe('pass')
    expect(Object.keys(review.checks).sort()).toEqual([...AD_CHECK_IDS].sort())
  })

  it('still checks the video when no motion sheets could be made', async () => {
    const callModel = vi.fn().mockResolvedValue(completion(JSON.stringify(reply({ pass: true, reason: 'Clean.' }))))
    const review = await reviewAdVideo({
      videoPath: video, brand, platform: 'tiktok', callModel, probeDuration: async () => 10,
      motionSheets: async () => { throw new Error('ffmpeg missing') },
    })
    expect(review.motion).toBeNull()
    expect(callModel.mock.calls[0][3].extraParts).toBeUndefined()
    expect(callModel.mock.calls[0][2]).toContain('MOTION SHEETS: none were made')
    expect(review.checks.visual).toEqual({ pass: true, reason: 'Clean.' })
  })

  it('reads "Not checked" when the answer has no visual part', async () => {
    const noVisual = reply(undefined) as Record<string, unknown>
    delete noVisual.visual
    const callModel = vi.fn().mockResolvedValue(completion(JSON.stringify(noVisual)))
    const review = await reviewAdVideo({ videoPath: video, brand, platform: 'tiktok', callModel, probeDuration: async () => 10, motionSheets: async () => null })
    expect(review.checks.visual.pass).toBe(false)
    expect(review.checks.visual.reason).toMatch(/^Not checked/)
  })
})

describe('motion sheets', () => {
  it('uses 4 frames a second, fewer for a long video so it fits the sheet limit', () => {
    expect(motionFps(9)).toBe(4)
    expect(motionFps(18)).toBe(4)
    expect(motionFps(30)).toBe(3)
    expect(motionFps(60)).toBe(1.5)
    expect(Math.ceil((60 * motionFps(60)) / 8)).toBeLessThanOrEqual(MOTION_MAX_SHEETS)
  })

  it('builds an argv with no sound and 4×2 tiles', () => {
    const args = motionSheetArgs('/in.mp4', '/out/sheet_%03d.jpg', 4)
    expect(args).toContain('-an')
    expect(args[args.indexOf('-vf') + 1]).toBe('fps=4,scale=270:480:force_original_aspect_ratio=decrease,pad=270:480:(ow-iw)/2:(oh-ih)/2,tile=4x2')
    expect(motionSheetLabel({ startSec: 2, endSec: 3.75, base64: '', mimeType: 'image/jpeg' }, 4)).toContain('0.25s apart')
  })

  it('returns null, never throws, when there is no ffmpeg or the file is not a video', async () => {
    expect(await makeMotionSheets(video, 10, { ffmpegPath: null })).toBeNull()
    const ffmpeg = ffmpegBinaryPath()
    if (ffmpeg) expect(await makeMotionSheets(video, 10, { ffmpegPath: ffmpeg })).toBeNull()
  })

  it.skipIf(!ffmpegBinaryPath())('makes one sheet per 2 seconds from a real clip', async () => {
    const clip = join(dir, 'clip.mp4')
    execFileSync(ffmpegBinaryPath()!, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=360x640:rate=30', '-t', '5', '-pix_fmt', 'yuv420p', clip])
    const made = await makeMotionSheets(clip, 5)
    expect(made?.fps).toBe(4)
    // 5 s at 4 a second is 20 frames: 3 sheets of 8, the last one part-filled.
    expect(made?.sheets.map((s) => [s.startSec, s.endSec])).toEqual([[0, 1.75], [2, 3.75], [4, 5]])
    expect(made?.sheets[0].base64.length).toBeGreaterThan(1000)
  }, 30_000)
})
