import { describe, expect, it } from 'vitest'
import { AD_CHECK_IDS as REVIEW_CHECK_IDS } from '../ad-review'
import {
  AD_CHECK_IDS,
  aiHumanAgreement,
  aiHumanLine,
  fmtUsd,
  groupTestVideos,
  parseAiCheck,
  parseReviewForm,
  type AdTestVideo,
} from '../ad-review-view'
import { checkRunRow, parseRunInput, planForReview } from '../ad-review-trace'

const VIDEO_ID = '0f3c1a52-2b6e-4f1e-9a51-6f1f0c9b1d2a'

const video = (over: Partial<AdTestVideo>): AdTestVideo => ({
  id: VIDEO_ID,
  workspaceId: 'ws-1',
  workspaceName: 'Test brand: coffee',
  category: 'coffee',
  template: 'Reveal',
  hook: 'The bag opens on a cold brew pour',
  sourceAdId: null,
  sourceAdvertiser: null,
  aiCheck: null,
  costUsd: null,
  createdAt: '2026-11-05T10:00:00Z',
  videoPath: null,
  durationSec: null,
  videoGenerationId: null,
  plan: null,
  ...over,
})

const form = (fields: Record<string, string>) => {
  const f = new FormData()
  for (const [k, v] of Object.entries(fields)) f.set(k, v)
  return f
}

describe('ad review view (ENG-1891)', () => {
  it('keeps its six check ids equal to the ENG-1832 check', () => {
    expect([...AD_CHECK_IDS]).toEqual([...REVIEW_CHECK_IDS])
  })

  it('shows the 9 planned slots as "Not made yet" when no video exists', () => {
    const groups = groupTestVideos([], new Map())
    expect(groups.map((g) => g.label)).toEqual(['Skincare', 'Coffee', 'Sneakers'])
    expect(groups.flatMap((g) => g.slots)).toHaveLength(9)
    expect(groups.flatMap((g) => g.slots).every((s) => s.kind === 'empty')).toBe(true)
  })

  it('puts each video under its brand, oldest first, and pads the rest', () => {
    const later = video({ id: 'b', createdAt: '2026-11-05T12:00:00Z' })
    const earlier = video({ id: 'a', createdAt: '2026-11-05T09:00:00Z' })
    const review = { id: 'r', verdict: 'keep' as const, stopScrolling: true, comment: '', reviewerName: null, createdAt: '' }
    const coffee = groupTestVideos([later, earlier], new Map([['a', review]]))[1]
    expect(coffee.slots.map((s) => (s.kind === 'video' ? s.video.id : `empty-${s.n}`))).toEqual(['a', 'b', 'empty-3'])
    expect(coffee.slots[0]).toMatchObject({ latest: { verdict: 'keep' } })
    expect(coffee.slots[1]).toMatchObject({ latest: null })
  })

  it('reads the stored AI check, and counts a missing check as failed', () => {
    const pass = { pass: true, reason: 'ok' }
    const all = Object.fromEntries(AD_CHECK_IDS.map((id) => [id, pass]))
    expect(parseAiCheck({ checks: all, overall: 'pass', reason: 'All six checks passed.' })).toMatchObject({ overall: 'pass', passed: 6 })
    const missing = parseAiCheck({ checks: { ...all, captions: undefined }, overall: 'pass' })
    expect(missing).toMatchObject({ overall: 'fail', passed: 5 })
    expect(missing!.checks.find((c) => c.id === 'captions')).toMatchObject({ pass: false, reason: 'Not checked.' })
    expect(parseAiCheck(null)).toBeNull()
    expect(parseAiCheck({ overall: 'pass' })).toBeNull()
  })

  it('judges a stored result only on the checks of its own version (ENG-2015)', () => {
    const pass = { pass: true, reason: 'ok' }
    const six = { brand: pass, hook: pass, offer: pass, cta: pass, length: pass, captions: pass }
    // A result saved before payoff and audio existed keeps its meaning: still a pass, on six checks.
    const old = parseAiCheck({ checks: six, overall: 'pass', reason: 'All six checks passed.' })
    expect(old).toMatchObject({ overall: 'pass', version: 1, passed: 6, warned: 0 })
    expect(old!.checks.map((c) => c.id)).toEqual(['brand', 'hook', 'offer', 'cta', 'length', 'captions'])
    // A version 2 result with the same six is missing payoff and audio, so it reads fail.
    expect(parseAiCheck({ v: 2, checks: six, overall: 'pass' })).toMatchObject({ overall: 'fail', version: 2, passed: 6 })
  })

  it('reads a warning as not failed, with its evidence and why it is not a fail', () => {
    const pass = { pass: true, reason: 'ok' }
    const checks = {
      ...Object.fromEntries(AD_CHECK_IDS.map((id) => [id, pass])),
      payoff: { pass: true, reason: 'The pour lands.', at: '0:06' },
      audio: { pass: true, status: 'warn', reason: 'No sound.', whyNotFail: 'No voice to misunderstand.' },
    }
    const parsed = parseAiCheck({ v: 2, checks, overall: 'pass' })!
    expect(parsed).toMatchObject({ overall: 'pass', passed: 8, warned: 1 })
    expect(parsed.checks.find((c) => c.id === 'audio')).toMatchObject({ status: 'warn', pass: true, whyNotFail: 'No voice to misunderstand.' })
    expect(parsed.checks.find((c) => c.id === 'payoff')).toMatchObject({ status: 'pass', at: '0:06', whyNotFail: null })
  })

  it('compares the AI verdict with the human review', () => {
    const pass = { pass: true, reason: 'ok' }
    const all = Object.fromEntries(AD_CHECK_IDS.map((id) => [id, pass]))
    const passed = parseAiCheck({ v: 2, checks: all, overall: 'pass' })
    const failed = parseAiCheck({ v: 2, checks: { ...all, payoff: { pass: false, reason: 'Nothing pays off.' } }, overall: 'fail' })
    expect(aiHumanAgreement(passed, 'keep')).toBe('agree')
    expect(aiHumanAgreement(passed, 'drop')).toBe('disagree')
    expect(aiHumanAgreement(failed, 'fix')).toBe('agree')
    expect(aiHumanAgreement(failed, null)).toBe('no_review')
    expect(aiHumanAgreement(null, 'keep')).toBe('no_check')
    expect(aiHumanLine(failed, 'drop')).toBe('AI check: fail (payoff). Human review: Drop. They agree.')
    expect(aiHumanLine(passed, 'drop')).toBe('AI check: pass. Human review: Drop. They disagree.')
  })

  it('accepts only a valid verdict and a yes / no answer', () => {
    expect(parseReviewForm(form({ videoId: VIDEO_ID, verdict: 'fix', stopScrolling: 'no', comment: '  Slow start  ' }))).toEqual({
      ok: true,
      value: { videoId: VIDEO_ID, verdict: 'fix', stopScrolling: false, comment: 'Slow start', universal: false },
    })
    expect(parseReviewForm(form({ videoId: VIDEO_ID, verdict: 'maybe', stopScrolling: 'yes' }))).toEqual({ ok: false, error: 'Pick Keep, Fix or Drop.' })
    expect(parseReviewForm(form({ videoId: VIDEO_ID, verdict: 'keep' }))).toMatchObject({ ok: false })
    expect(parseReviewForm(form({ videoId: 'nope', verdict: 'keep', stopScrolling: 'yes' }))).toMatchObject({ ok: false })
    expect(parseReviewForm(form({ videoId: VIDEO_ID, verdict: 'keep', stopScrolling: 'yes', comment: 'x'.repeat(4001) }))).toMatchObject({ ok: false })
  })

  it('formats an unknown cost as Unknown, never $0', () => {
    expect(fmtUsd(null)).toBe('Unknown')
    expect(fmtUsd(0.4213)).toBe('$0.421')
    expect(fmtUsd(2.5)).toBe('$2.50')
  })
})

describe('AI check trace (ENG-2015)', () => {
  const saved = {
    brief: {
      hook: 'the iced pour I wait all morning for',
      shots: [
        { startSec: 0, endSec: 5.7, action: 'A hand pours coffee over ice.', onScreen: 'the iced pour' },
        { startSec: 'x', endSec: 9 },
      ],
    },
    plan: { captions: [{ startSec: 0, endSec: 5.7, text: 'The iced pour' }, { startSec: 1, endSec: 2, text: '' }] },
  }

  it('reads the hook line, shots and captions from a saved plan', () => {
    expect(planForReview(saved)).toEqual({
      hookLine: 'the iced pour I wait all morning for',
      shots: [{ startSec: 0, endSec: 5.7, action: 'A hand pours coffee over ice.', onScreen: 'the iced pour' }],
      captions: [{ startSec: 0, endSec: 5.7, text: 'The iced pour' }],
    })
    expect(planForReview(null)).toBeNull()
    expect(planForReview({ brief: {} })).toBeNull()
  })

  it('makes a new run row with the version, input, result and every raw answer', () => {
    const input = {
      platform: 'tiktok', durationSeconds: 13, hasAudio: false, brandBlock: 'BRAND: Ember', plan: planForReview(saved),
      lessons: [], productPhotos: [], userText: 'BRAND: Ember',
    }
    const result = { v: 2, promptHash: 'abc123', model: 'google/gemini-4-argon', costUsd: 0.005, attempts: 2 }
    const row = checkRunRow({ videoId: 'v1', workspaceId: 'w1', input, result, rawAnswers: ['{"brand":', '{}'] })
    expect(row).toMatchObject({
      ad_test_video_id: 'v1', client_workspace_id: 'w1', check_version: 2, prompt_hash: 'abc123',
      model: 'google/gemini-4-argon', cost_usd: 0.005, attempts: 2, raw_answers: ['{"brand":', '{}'],
    })
    expect(parseRunInput(row.input)).toEqual({ ...input, motion: null })
    expect(parseRunInput('nope')).toBeNull()
  })

  it('reads back the lessons and bans a saved plan carried (ENG-2264)', () => {
    const plan = { ...planForReview(saved)!, lessons: ['Open on the product'], bans: ['No emoji in on-screen text', 7] }
    const parsed = parseRunInput({ platform: 'tiktok', plan, lessons: ['Open on the product'], productPhotos: ['u/p.png'], userText: 'x' })
    expect(parsed?.plan).toMatchObject({ lessons: ['Open on the product'], bans: ['No emoji in on-screen text'] })
    expect(parsed?.productPhotos).toEqual(['u/p.png'])
    // A run saved before plans carried them reads with neither key, as before.
    expect(parseRunInput({ platform: 'tiktok', plan: planForReview(saved), userText: 'x' })?.plan).not.toHaveProperty('bans')
  })
})
