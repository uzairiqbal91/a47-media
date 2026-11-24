/**
 * ENG-2261 — on-plan: the video against its saved plan (hook line, shots, lessons and bans), in the
 * same single call.
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { SupabaseClient } from '@supabase/supabase-js'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import type { OpenRouterCompletion } from '@/lib/ai/openrouter'
import { formatAdCheck } from '@/lib/mcp/check-ad'

import {
  AD_REVIEW_PROMPT_HASH,
  AD_REVIEW_SYSTEM,
  ON_PLAN_NO_PLAN,
  ON_PLAN_RULE,
  REEL_REVIEW_PROMPT_HASH,
  REEL_REVIEW_SYSTEM,
  adReviewPlanBlock,
  onPlanCheck,
  reviewAdVideo,
  type AdReviewBrand,
} from '../ad-review'
import { AD_CHECK_IDS, AD_CHECK_LABELS, AD_CHECK_VERSION, ON_PLAN_FAILS, REEL_CHECK_IDS, adCheckIdsFor } from '../ad-review-checks'
import { banSentences, lessonsInForce, loadReviewPlan, reviewPlanFromSaved, withLessons } from '../ad-review-plan'
import { planForReview, type AdReviewPlan } from '../ad-review-trace'
import { parseAiCheck } from '../ad-review-view'
import { PERSON_CHECKS, failingChecks } from '../auto-check-ad'
import {
  AD_QUESTION_V10_HASH,
  AD_QUESTION_V8_HASH,
  AD_QUESTION_V9_HASH,
  adQuestionV10,
  adQuestionV8,
  adQuestionV9,
  fingerprint,
} from './ad-question-history'

const ME = 'a69e93c4-894f-4cb3-8c49-24660d58f41e'
const OTHER = 'b69e93c4-894f-4cb3-8c49-24660d58f41e'
const GEN = '11111111-1111-4111-8111-111111111111'
const SOURCE = '22222222-2222-4222-8222-222222222222'
const PLAN_ID = '33333333-3333-4333-8333-333333333333'

const brand: AdReviewBrand = {
  name: 'Ember Roast (test)',
  hasSavedLook: true,
  colors: { background: '#1a1410', foreground: '#f6efe6', accent: '#e8742b', surface: null },
  fonts: { heading: null, body: null },
  lookName: null,
  tone: null,
}

const plan: AdReviewPlan = {
  hookLine: 'Stop ruining your morning brew',
  shots: [
    { startSec: 0, endSec: 3, action: 'hook', onScreen: 'Stop ruining your morning brew', line: 'Stop ruining your morning brew.' },
    { startSec: 3, endSec: 8, action: 'demo', onScreen: null, line: null },
  ],
  captions: [{ startSec: 0, endSec: 3, text: 'Stop ruining your morning brew' }],
  lessons: ['Open on the product, not a face.'],
  bans: ['No emoji in the on-screen text.'],
}

const base = {
  brand: { pass: true, reason: 'Colours match.' },
  hook: { pass: true, reason: 'Bold claim in the first second.' },
  offer: { pass: true, reason: 'Shows "Buy 1, get 1 free".' },
  cta: { pass: true, reason: 'Ends on "Grab a bag".' },
  captions: { pass: true, reason: 'Text on screen throughout.' },
  payoff: { pass: true, reason: 'The pour fills the cup.', at: '0:06' },
  audio: { verdict: 'pass', reason: 'Clear voice.' },
  visual: { pass: true, reason: 'Hands and cup stay solid.', issues: [] },
  caption_match: { verdict: 'pass', reason: 'Every caption matches.' },
}

const hookMissed = {
  verdict: 'fail' as const,
  reason: 'The plan\'s hook line is never said.',
  at: '0:00-0:03',
  issues: [
    { kind: 'shot' as const, at: '0:03-0:08', what: 'Shot 2, the demo, starts at 0:06 instead of 0:03.' },
    { kind: 'hook' as const, at: '0:00-0:03', what: 'The opening says "Morning, friends" instead of the hook line.' },
  ],
}

function completion(content: string): OpenRouterCompletion {
  return { content, finishReason: 'stop', model: 'google/gemini-4-argon', usage: null, costUsd: 0.012, requestId: 'req' } as OpenRouterCompletion
}

let dir: string
let video: string
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'ad-on-plan-'))
  video = join(dir, 'ad.mp4')
  await writeFile(video, Buffer.from('not really a video'))
})
afterAll(async () => rm(dir, { recursive: true, force: true }))

async function review(onPlan: unknown, withPlan: AdReviewPlan | null = plan) {
  const callModel = vi.fn().mockResolvedValue(completion(JSON.stringify({ ...base, on_plan: onPlan })))
  const result = await reviewAdVideo({
    videoPath: video,
    brand,
    platform: 'tiktok',
    callModel,
    probeFile: async () => ({ durationSeconds: 12, isVideo: true, hasAudio: true }),
    motionSheets: async () => null,
    plan: withPlan,
  })
  return { result, callModel }
}

describe('on-plan check list (ENG-2261)', () => {
  it('is new in version 10, so older stored results keep their checks and meaning', () => {
    expect(AD_CHECK_VERSION).toBeGreaterThanOrEqual(10)
    expect(adCheckIdsFor(10)).toContain('on_plan')
    expect(adCheckIdsFor(AD_CHECK_VERSION)).toEqual(AD_CHECK_IDS)
    expect(adCheckIdsFor(9)).not.toContain('on_plan')
    expect(adCheckIdsFor(9)).toContain('product_match')
    const eleven = Object.fromEntries(adCheckIdsFor(9).map((id) => [id, { pass: true, reason: 'ok' }]))
    const parsed = parseAiCheck({ v: 9, checks: eleven, overall: 'pass' })
    expect(parsed).toMatchObject({ overall: 'pass', passed: 11 })
    expect(parsed?.checks.map((c) => c.id)).not.toContain('on_plan')
  })

  it('is an ad check only, fails on a hook or a ban, and a fail goes to a person, not a remake', () => {
    expect(REEL_CHECK_IDS).not.toContain('on_plan')
    expect(AD_CHECK_LABELS.on_plan).toBe('On plan')
    expect(ON_PLAN_FAILS).toBe(true)
    expect(PERSON_CHECKS).toContain('on_plan')
  })
})

describe('on-plan question', () => {
  it('is asked in the ad question, as an eleventh thing, judged against the plan', () => {
    expect(AD_REVIEW_SYSTEM).toContain(ON_PLAN_RULE)
    expect(adQuestionV10()).toContain('Judge eleven things.')
    expect(AD_REVIEW_SYSTEM).toContain('"on_plan":{"verdict":"warn"')
    expect(ON_PLAN_RULE).toContain('This is the one check judged against the plan.')
  })

  it('pins the new fingerprint, and leaves version 9 and 8\'s questions word for word', () => {
    // Version 10's question, once the checks added after it are taken out (ENG-2262).
    expect(fingerprint(adQuestionV10())).toBe(AD_QUESTION_V10_HASH)
    expect(AD_REVIEW_PROMPT_HASH).not.toBe(AD_QUESTION_V9_HASH)
    expect(fingerprint(adQuestionV9())).toBe(AD_QUESTION_V9_HASH)
    expect(fingerprint(adQuestionV8())).toBe(AD_QUESTION_V8_HASH)
  })

  it('leaves the Reel question word for word', () => {
    expect(REEL_REVIEW_SYSTEM).not.toContain('on_plan')
    // Staging's Reel question, including the ENG-2263 visual rule. On plan does not change it.
    expect(REEL_REVIEW_PROMPT_HASH).toBe('af776d25c5e0')
  })

  it('gives the plan\'s spoken lines, lessons and bans in the PLAN block', () => {
    const block = adReviewPlanBlock(plan)
    expect(block).toContain('Hook line: Stop ruining your morning brew')
    expect(block).toContain('Shot 1, 0s–3s: hook; said: Stop ruining your morning brew.; on screen: Stop ruining your morning brew')
    expect(block).toContain('LESSON: Open on the product, not a face.')
    expect(block).toContain('BANS: No emoji in the on-screen text.')
    // A plan without lessons or bans reads as before.
    expect(adReviewPlanBlock({ ...plan, lessons: undefined, bans: undefined })).not.toContain('LESSON')
  })
})

describe('onPlanCheck', () => {
  it('is skipped with no plan, whatever the model said', () => {
    expect(onPlanCheck(hookMissed, false)).toEqual(ON_PLAN_NO_PLAN)
  })

  it('is skipped when the model skips or gives no answer', () => {
    expect(onPlanCheck({ verdict: 'skip', reason: 'No plan block.' }, true)).toEqual({ pass: true, status: 'skipped', reason: 'No plan block.' })
    expect(onPlanCheck(undefined, true)).toMatchObject({ pass: true, status: 'skipped' })
  })

  it('passes when nothing differs', () => {
    expect(onPlanCheck({ verdict: 'pass', reason: 'Hook said at 0:00; every shot on time.' }, true)).toEqual({
      pass: true,
      reason: 'Hook said at 0:00; every shot on time.',
    })
  })

  it('fails on a hook line not said, naming it first and its second', () => {
    expect(onPlanCheck(hookMissed, true)).toEqual({
      pass: false,
      reason: 'Hook line: The opening says "Morning, friends" instead of the hook line at 0:00-0:03; Shot: Shot 2, the demo, starts at 0:06 instead of 0:03 at 0:03-0:08.',
      at: '0:00-0:03',
      issues: [
        { at: '0:00-0:03', what: 'Hook line: The opening says "Morning, friends" instead of the hook line' },
        { at: '0:03-0:08', what: 'Shot: Shot 2, the demo, starts at 0:06 instead of 0:03' },
      ],
    })
  })

  it('fails on a broken ban', () => {
    const check = onPlanCheck({ verdict: 'fail', reason: 'An emoji.', issues: [{ kind: 'ban', at: '0:04', what: 'A coffee emoji is in the caption.' }] }, true)
    expect(check).toMatchObject({ pass: false, at: '0:04', reason: 'Ban: A coffee emoji is in the caption.' })
  })

  it('only warns on shots and lessons, even when the model calls it a fail', () => {
    const check = onPlanCheck({
      verdict: 'fail',
      reason: 'Off plan.',
      issues: [{ kind: 'lesson', at: '0:00', what: 'It opens on a face, not the product.' }],
    }, true)
    expect(check).toMatchObject({
      pass: true,
      status: 'warn',
      reason: 'Lesson: It opens on a face, not the product.',
      whyNotFail: 'Only shots or lessons differ from the plan: they warn, they do not fail.',
    })
  })

  it('warns, never fails, on a verdict with nothing to point to', () => {
    expect(onPlanCheck({ verdict: 'fail', reason: 'Something is off.' }, true)).toMatchObject({ pass: true, status: 'warn' })
  })

  it('warns on a hook miss when its switch is off', () => {
    expect(onPlanCheck(hookMissed, true, false)).toMatchObject({ pass: true, status: 'warn', whyNotFail: 'On-plan is set to warn, not fail.' })
  })
})

describe('reviewAdVideo with a plan', () => {
  it('fails the ad on a hook line not said, and gives the model the plan', async () => {
    const { result, callModel } = await review(hookMissed)
    const [, , userText] = callModel.mock.calls[0]
    expect(userText).toContain('LESSON: Open on the product, not a face.')
    expect(userText).toContain('BANS: No emoji in the on-screen text.')
    expect(result.overall).toBe('fail')
    expect(result.reason).toMatch(/^Failed on plan: Hook line: /)
    expect(failingChecks(result)).toEqual(['on_plan'])
  })

  it('with no plan, skips the check and says so in the check_ad reply', async () => {
    const { result } = await review(hookMissed, null)
    expect(result.checks.on_plan).toEqual(ON_PLAN_NO_PLAN)
    expect(result.overall).toBe('pass')
    expect(formatAdCheck(result, 1)).toContain(ON_PLAN_NO_PLAN.reason)
  })

  it('keeps the other answers when the on-plan answer is odd', async () => {
    const { result } = await review({ verdict: 'maybe' })
    expect(result.checks.on_plan).toMatchObject({ pass: true, status: 'skipped' })
    expect(result.checks.hook.pass).toBe(true)
  })
})

describe('the plan behind a video', () => {
  const kept = {
    brief: { hook: 'Stop ruining your morning brew' },
    plan: {
      beats: [
        { startSec: 0, endSec: 3, job: 'hook', line: 'Stop ruining it.', onScreen: 'Stop ruining your morning brew' },
        { startSec: 3, endSec: 9, job: 'demo' },
      ],
      captions: [{ startSec: 0, endSec: 3, text: 'Stop ruining your morning brew' }],
    },
  }

  it('reads a kept plan_ad plan: hook line, each beat with its time and line, and captions', () => {
    expect(reviewPlanFromSaved(kept as never)).toEqual({
      hookLine: 'Stop ruining your morning brew',
      shots: [
        { startSec: 0, endSec: 3, action: 'hook', onScreen: 'Stop ruining your morning brew', line: 'Stop ruining it.' },
        { startSec: 3, endSec: 9, action: 'demo', onScreen: null, line: null },
      ],
      captions: [{ startSec: 0, endSec: 3, text: 'Stop ruining your morning brew' }],
    })
    expect(reviewPlanFromSaved({ brief: {}, plan: { beats: [], captions: [] } } as never)).toBeNull()
  })

  it('fills a source ad\'s {hook}, {product}, {offer} and {cta} slots from the brief', () => {
    const saved = {
      brief: {
        hook: 'Meet the Stride',
        product: 'Stride knit sneaker',
        offer: 'Free returns',
        shots: [
          { startSec: 0, endSec: 2, action: 'Feet in the {product}.', onScreen: '{hook}' },
          { startSec: 2, endSec: 4, action: 'Walks off.', onScreen: '{offer}. {cta}' },
        ],
      },
    }
    expect(planForReview(saved)?.shots).toEqual([
      { startSec: 0, endSec: 2, action: 'Feet in the Stride knit sneaker.', onScreen: 'Meet the Stride' },
      // No cta in the brief: that slot stays as it was.
      { startSec: 2, endSec: 4, action: 'Walks off.', onScreen: 'Free returns. {cta}' },
    ])
  })

  it('words the bans that cover on-screen text, once each', () => {
    expect(banSentences([
      { field: 'caption', pattern: 'emoji' },
      { field: 'all', pattern: 'emoji' },
      { field: 'slides', pattern: 'hashtags' },
      { field: 'all', pattern: 'exclamation_marks' },
    ])).toEqual(['No emoji in the on-screen text.', 'No exclamation marks in the on-screen text.'])
  })

  it('adds lessons and bans only when there are some', () => {
    const bare = { hookLine: 'x', shots: [], captions: [] }
    expect(withLessons(bare, { lessons: [], bans: [] })).toEqual(bare)
    expect(withLessons(bare, { lessons: ['a'], bans: ['b'] })).toEqual({ ...bare, lessons: ['a'], bans: ['b'] })
  })

  it('reads no lessons with no brand, or when they cannot be read', async () => {
    expect(await lessonsInForce({} as SupabaseClient, null)).toEqual({ lessons: [], bans: [] })
    const broken = { from: () => { throw new Error('down') } } as unknown as SupabaseClient
    expect(await lessonsInForce(broken, 'ws')).toEqual({ lessons: [], bans: [] })
  })

  /** Generation rows (id → publisher and options), kept plans (id → publisher and body), test video plans. */
  function fakeClient(tables: {
    generations?: Record<string, { publisher_id: string; options: unknown }>
    plans?: Record<string, { publisher_id: string; plan: unknown }>
    testVideos?: Record<string, unknown>
  }) {
    const reads: string[] = []
    const client = {
      from: (table: string) => {
        const filters: Record<string, string> = {}
        const query = {
          select: () => query,
          eq: (column: string, value: string) => {
            filters[column] = value
            return query
          },
          maybeSingle: async () => {
            reads.push(`${table}:${filters.id ?? filters.video_generation_id}`)
            if (table === 'ai_video_generations') {
              const row = tables.generations?.[filters.id]
              return { data: row && row.publisher_id === filters.publisher_id ? { options: row.options } : null, error: null }
            }
            if (table === 'ad_plans') {
              const row = tables.plans?.[filters.id]
              return {
                data: row && row.publisher_id === filters.publisher_id ? { id: filters.id, client_workspace_id: null, plan: row.plan } : null,
                error: null,
              }
            }
            if (table === 'ad_test_videos') {
              const plan = tables.testVideos?.[filters.video_generation_id]
              return { data: plan ? { plan } : null, error: null }
            }
            return { data: null, error: null }
          },
        }
        return query
      },
    } as unknown as SupabaseClient
    return { client, reads }
  }

  it('reads the plan the video points at, for the same publisher only', async () => {
    const mine = fakeClient({
      generations: { [GEN]: { publisher_id: ME, options: { adPlanId: PLAN_ID } } },
      plans: { [PLAN_ID]: { publisher_id: ME, plan: kept } },
    })
    expect((await loadReviewPlan(mine.client, ME, GEN, null))?.hookLine).toBe('Stop ruining your morning brew')
    const theirs = fakeClient({
      generations: { [GEN]: { publisher_id: ME, options: { adPlanId: PLAN_ID } } },
      plans: { [PLAN_ID]: { publisher_id: OTHER, plan: kept } },
    })
    expect(await loadReviewPlan(theirs.client, ME, GEN, null)).toBeNull()
  })

  it('follows a captioned copy to its source video once', async () => {
    const { client, reads } = fakeClient({
      generations: {
        [GEN]: { publisher_id: ME, options: { adCaptions: { sourceGenerationId: SOURCE } } },
        [SOURCE]: { publisher_id: ME, options: { adPlanId: PLAN_ID } },
      },
      plans: { [PLAN_ID]: { publisher_id: ME, plan: kept } },
    })
    expect((await loadReviewPlan(client, ME, GEN, null))?.shots).toHaveLength(2)
    expect(reads).toEqual([`ai_video_generations:${GEN}`, `ai_video_generations:${SOURCE}`, `ad_plans:${PLAN_ID}`])
  })

  it('uses a staff test video\'s saved plan when no plan was kept, and nothing for a video that is not mine', async () => {
    const testPlan = { brief: { hook: 'The iced pour I wait for' }, plan: { captions: [] } }
    const mine = fakeClient({ generations: { [GEN]: { publisher_id: ME, options: {} } }, testVideos: { [GEN]: testPlan } })
    expect((await loadReviewPlan(mine.client, ME, GEN, null))?.hookLine).toBe('The iced pour I wait for')
    const theirs = fakeClient({ generations: { [GEN]: { publisher_id: OTHER, options: {} } }, testVideos: { [GEN]: testPlan } })
    expect(await loadReviewPlan(theirs.client, ME, GEN, null)).toBeNull()
  })

  it('gives no plan for a video with none, or after its timeout', async () => {
    const none = fakeClient({ generations: { [GEN]: { publisher_id: ME, options: {} } } })
    expect(await loadReviewPlan(none.client, ME, GEN, null)).toBeNull()
    const hanging = {
      from: () => {
        const query = { select: () => query, eq: () => query, maybeSingle: () => new Promise(() => undefined) }
        return query
      },
    } as unknown as SupabaseClient
    expect(await loadReviewPlan(hanging, ME, GEN, null, 20)).toBeNull()
  })
})
