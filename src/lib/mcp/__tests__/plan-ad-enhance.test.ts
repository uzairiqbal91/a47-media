import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  rateLimit: vi.fn(),
  workspace: vi.fn(),
  brand: vi.fn(),
  mock: vi.fn(),
  rpc: vi.fn(),
  alert: vi.fn(),
  actor: vi.fn(),
  lessons: vi.fn(),
  examples: vi.fn(),
  quotes: [] as Array<Record<string, unknown>>,
  measuredCost: { costUsd: 0.02, calls: 1, complete: true },
}))
vi.mock('@/lib/ai/enhance-rate-limit', () => ({ enforceEnhanceRateLimit: mocks.rateLimit }))
vi.mock('@/lib/workspace/provision-personal-workspace', () => ({ findPersonalWorkspaceId: mocks.workspace }))
vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({ resolveWorkspaceActor: mocks.actor }))
vi.mock('@/lib/learning/lessons', async (original) => ({
  ...(await original<typeof import('@/lib/learning/lessons')>()),
  // ENG-2100 — Enhance reads the video-ad lessons (universal and the brand's ad lessons) through loadAdLessons.
  loadAdLessons: mocks.lessons,
}))
vi.mock('@/lib/ads/ad-review-brand', () => ({ loadAdReviewBrand: mocks.brand }))
vi.mock('@/lib/ads/ad-good-examples', async (original) => ({
  ...(await original<typeof import('@/lib/ads/ad-good-examples')>()),
  loadAdGoodExamples: mocks.examples,
}))
vi.mock('@/lib/ops/preview-vendor-safety', () => ({ previewVendorsMustMock: mocks.mock }))
vi.mock('@/lib/ops/report-refund-failure', () => ({ reportRefundFailure: mocks.alert }))
vi.mock('@/lib/supabase/server', () => ({
  createServiceClient: async () => ({
    rpc: mocks.rpc,
    from: () => {
      const filters: Array<{ col: string; val: unknown; op: 'eq' | 'gt' }> = []
      let patch: Record<string, unknown> | null = null
      const apply = () => {
        const rows = mocks.quotes.filter((row) => filters.every((filter) => (
          filter.op === 'gt' ? String(row[filter.col]) > String(filter.val) : row[filter.col] === filter.val
        )))
        if (patch) {
          if (rows.length !== 1) return { data: null, error: null }
          Object.assign(rows[0], patch)
          return { data: { ...rows[0] }, error: null }
        }
        return { data: rows[0] ? { ...rows[0] } : null, error: null }
      }
      const api = {
        insert(row: Record<string, unknown>) {
          mocks.quotes.push({ ...row })
          return Promise.resolve({ error: null })
        },
        select() { return api },
        update(next: Record<string, unknown>) { patch = next; return api },
        eq(col: string, val: unknown) { filters.push({ col, val, op: 'eq' }); return api },
        gt(col: string, val: unknown) { filters.push({ col, val, op: 'gt' }); return api },
        maybeSingle() { return Promise.resolve(apply()) },
        then(resolve: (value: { data: unknown; error: null }) => unknown, reject: (reason: unknown) => unknown) {
          return Promise.resolve(apply()).then(resolve, reject)
        },
      }
      return api
    },
  }),
}))
vi.mock('@/lib/ai/openrouter', () => ({ callOpenRouter: vi.fn(async () => { throw new Error('no network in tests') }) }))
vi.mock('@/lib/usage/cost-scope', async (original) => ({
  ...(await original<typeof import('@/lib/usage/cost-scope')>()),
  measureAiCost: async <T,>(fn: () => Promise<T>) => ({ value: await fn(), ...mocks.measuredCost }),
}))

import type { AdEnhanceCall } from '@/lib/ads/enhance-ad-prompt'
import { enhancePlanForPublisher, PLAN_AD_ENHANCE_QUOTE_CENTS, PLAN_AD_WORKSPACE_REFUSAL } from '@/lib/mcp/plan-ad-enhance'
import { VIDEO_ENHANCE_CREDIT_COST } from '@/lib/ai/text-models'
import { usageCents } from '@/lib/usage/prices'

const PLAN = {
  prompt: 'Vertical 9:16, exactly 6 seconds. Motion ad for X. 0-6s: Close-up. X spins. No subtitles or on-screen text. No claims, numbers, prices, ratings or reviews anywhere in the video.',
  durationSec: 6,
  startVideo: { generateAudio: false },
} as Parameters<typeof enhancePlanForPublisher>[1]
const GOOD = PLAN.prompt.replace('Close-up.', 'Slow orbit close-up, #ff0000 rim light.')
const QUOTE = PLAN_AD_ENHANCE_QUOTE_CENTS
const lesson = (id: string, text: string, targets: string[], hitCount = 1) =>
  ({ id, text, targets, bans: [], realPhotosOnly: false, failureSignature: '', hitCount })
const LESSONS: Record<string, Array<ReturnType<typeof lesson> & { universal?: true }>> = {
  'ws-brand': [
    lesson('l-zoom', 'Use a focus zoom on the problem area the narration names.', ['visual'], 3),
    lesson('l-copy', 'Write narration that sounds conversational.', ['copy'], 2),
    lesson('l-hands', 'Show every action the way the narration describes it.', ['visual', 'copy']),
  ],
  'ws-other': [lesson('l-other', 'Always shoot on a beach at sunset.', ['visual'], 9)],
  'ws-uni': [
    { ...lesson('u-light', 'Light the product from the side, never flat.', ['visual']), universal: true as const },
    lesson('l-own', 'Use a top-down shot of the cup.', ['visual']),
  ],
}
const example = (id: string, hook: string, comment: string) =>
  ({ id, videoId: `v-${id}`, template: 'motion', hook, comment, reviewedAt: '2026-11-28T00:00:00.000Z' })
const EXAMPLES: Record<string, ReturnType<typeof example>[]> = {
  'ws-brand': [example('r-a', 'Your morning, poured cold', 'The slow pour sells it')],
  'ws-other': [example('r-b', 'Sneakers that grip wet stone', 'Great sole close-up')],
}
const userPromptOf = (call: ReturnType<typeof vi.fn>) => String(call.mock.calls.at(-1)?.[1] ?? '')

const rpcNames = () => mocks.rpc.mock.calls.map(([name]) => name)

describe('enhancePlanForPublisher', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.rateLimit.mockResolvedValue(null)
    mocks.workspace.mockResolvedValue('ws-1')
    mocks.brand.mockResolvedValue({ name: 'X Co', hasSavedLook: true, colors: { background: '#ffffff', foreground: '#000000', accent: '#ff0000', surface: null }, fonts: { heading: null, body: null }, lookName: null, tone: null })
    mocks.mock.mockReturnValue(false)
    mocks.rpc.mockResolvedValue({ data: null, error: null })
    mocks.alert.mockResolvedValue(undefined)
    mocks.quotes.length = 0
    mocks.actor.mockResolvedValue({ ok: true, via: 'owner' })
    mocks.lessons.mockImplementation(async (_client: unknown, id: string) => ({ ok: true, lessons: LESSONS[id] ?? [] }))
    mocks.examples.mockImplementation(async (_client: unknown, id: string) => EXAMPLES[id] ?? [])
    Object.assign(mocks.measuredCost, { costUsd: 0.02, calls: 1, complete: true })
  })

  async function quoteFor(product = 'X') {
    const outcome = await enhancePlanForPublisher('user-1', PLAN, product, undefined)
    if (!outcome.ok) throw new Error('quote failed')
    const quoteId = /quoteId: ([0-9a-f-]{36})/.exec(outcome.enhanced.usage.note)?.[1]
    if (!quoteId) throw new Error(outcome.enhanced.usage.note)
    return quoteId
  }

  it('quotes the Enhance button’s own hold', () => {
    expect(QUOTE).toBe(VIDEO_ENHANCE_CREDIT_COST)
  })

  it('without confirmedUsageCents: returns the plan’s prompt and the quote, charges nothing, calls no model', async () => {
    const call = vi.fn(async () => GOOD)
    const outcome = await enhancePlanForPublisher('user-1', PLAN, 'X', undefined, { call })
    expect(outcome).toMatchObject({ ok: true, enhanced: { prompt: PLAN.prompt, source: 'plan', lost: [], usage: { quotedCents: QUOTE, chargedCents: 0 } } })
    if (outcome.ok) {
      expect(outcome.enhanced.usage.note).toContain(`confirmedUsageCents: ${QUOTE}`)
      expect(outcome.enhanced.usage.note).toContain('quoteId:')
    }
    expect(call).not.toHaveBeenCalled()
    expect(mocks.rpc).not.toHaveBeenCalled()
    expect(mocks.rateLimit).not.toHaveBeenCalled()
  })

  it('refuses a confirm that has no quoteId, with no charge', async () => {
    const outcome = await enhancePlanForPublisher('user-1', PLAN, 'X', QUOTE)
    expect(outcome.ok).toBe(false)
    if (!outcome.ok) expect(outcome.message).toContain('quoteId')
    expect(mocks.rpc).not.toHaveBeenCalled()
  })

  it('refuses a confirmedUsageCents that is not the quote, with no charge', async () => {
    const call = vi.fn(async () => GOOD)
    const outcome = await enhancePlanForPublisher('user-1', PLAN, 'X', QUOTE - 1, { call })
    expect(outcome.ok).toBe(false)
    if (!outcome.ok) expect(outcome.message).toContain(`confirmedUsageCents: ${QUOTE}`)
    expect(call).not.toHaveBeenCalled()
    expect(mocks.rpc).not.toHaveBeenCalled()
  })

  it('confirmed: holds the quote, loads the caller’s own brand, enhances once and settles to the exact cost', async () => {
    const call = vi.fn(async () => GOOD)
    const quoteId = await quoteFor(' X ')
    const outcome = await enhancePlanForPublisher('user-1', PLAN, ' X ', QUOTE, { call, quoteId })
    expect(mocks.rpc).toHaveBeenNthCalledWith(1, 'deduct_credits', expect.objectContaining({ p_publisher_id: 'user-1', p_amount: QUOTE }))
    const dedupeId = mocks.rpc.mock.calls[0][1].p_dedupe_id
    const exact = usageCents(0.02)
    expect(mocks.rpc).toHaveBeenNthCalledWith(2, 'refund_usage_difference', expect.objectContaining({ p_publisher_id: 'user-1', p_dedupe_id: dedupeId, p_amount: QUOTE - exact }))
    expect(rpcNames()).not.toContain('refund_credits')
    expect(mocks.workspace).toHaveBeenCalledWith(expect.anything(), 'user-1')
    expect(mocks.brand).toHaveBeenCalledWith(expect.anything(), 'ws-1')
    expect(call).toHaveBeenCalledTimes(1)
    expect(outcome).toMatchObject({ ok: true, enhanced: { prompt: GOOD, source: 'enhancer', lost: [], usage: { quotedCents: QUOTE, chargedCents: exact } } })
    if (outcome.ok) expect(outcome.enhanced.brandLook).toContain('The product is X:')
    mocks.rpc.mockClear()
    const replay = await enhancePlanForPublisher('user-1', PLAN, ' X ', QUOTE, { call, quoteId })
    expect(mocks.rpc).not.toHaveBeenCalled()
    expect(call).toHaveBeenCalledTimes(1)
    expect(replay).toEqual(outcome)
  })

  it('confirmed with an unpriced call: keeps the hold, never charges above it', async () => {
    Object.assign(mocks.measuredCost, { costUsd: 0, calls: 1, complete: false })
    const quoteId = await quoteFor()
    const outcome = await enhancePlanForPublisher('user-1', PLAN, 'X', QUOTE, { quoteId, call: vi.fn(async () => GOOD) })
    expect(rpcNames()).toEqual(['deduct_credits'])
    expect(outcome).toMatchObject({ ok: true, enhanced: { usage: { chargedCents: QUOTE } } })
  })

  it('confirmed, then the enhancer fails: refunds the whole hold under the same charge ref', async () => {
    const call = vi.fn(async () => { throw new Error('timeout') })
    const quoteId = await quoteFor()
    const outcome = await enhancePlanForPublisher('user-1', PLAN, 'X', QUOTE, { call, quoteId })
    const dedupeId = mocks.rpc.mock.calls[0][1].p_dedupe_id
    expect(rpcNames()).toEqual(['deduct_credits', 'refund_credits'])
    expect(mocks.rpc).toHaveBeenLastCalledWith('refund_credits', expect.objectContaining({ p_publisher_id: 'user-1', p_amount: QUOTE, p_usage_ref: `dd:${dedupeId}` }))
    expect(outcome).toMatchObject({ ok: true, enhanced: { prompt: PLAN.prompt, source: 'plan', usage: { chargedCents: 0 } } })
    if (outcome.ok) expect(outcome.enhanced.lost[0]).toContain('the enhancer failed')
  })

  it('confirmed, then a lock is lost: returns the plan’s prompt, says why, refunds the hold', async () => {
    const call = vi.fn(async () => PLAN.prompt.replace('0-6s:', '0-5s:'))
    const quoteId = await quoteFor()
    const outcome = await enhancePlanForPublisher('user-1', PLAN, 'X', QUOTE, { call, quoteId })
    expect(rpcNames()).toEqual(['deduct_credits', 'refund_credits'])
    expect(outcome).toMatchObject({ ok: true, enhanced: { prompt: PLAN.prompt, source: 'plan', usage: { chargedCents: 0 } } })
    if (outcome.ok) expect(outcome.enhanced.lost.join(' ')).toContain('timeline changed')
  })

  it('confirmed, then the rewrite adds a voiceover: returns the plan’s prompt and refunds the hold the same way', async () => {
    const call = vi.fn(async () => `${GOOD} A voiceover says: "It changed my life."`)
    const quoteId = await quoteFor()
    const outcome = await enhancePlanForPublisher('user-1', PLAN, 'X', QUOTE, { call, quoteId })
    const dedupeId = mocks.rpc.mock.calls[0][1].p_dedupe_id
    expect(rpcNames()).toEqual(['deduct_credits', 'refund_credits'])
    expect(mocks.rpc).toHaveBeenLastCalledWith('refund_credits', expect.objectContaining({ p_amount: QUOTE, p_usage_ref: `dd:${dedupeId}` }))
    expect(outcome).toMatchObject({ ok: true, enhanced: { prompt: PLAN.prompt, source: 'plan', usage: { chargedCents: 0 } } })
    if (outcome.ok) expect(outcome.enhanced.lost.join(' ')).toContain('adds speech')
  })

  it('a failed refund raises a staff alert and is not retried', async () => {
    mocks.rpc.mockResolvedValueOnce({ data: null, error: null }).mockResolvedValueOnce({ data: null, error: { message: 'boom' } })
    const quoteId = await quoteFor()
    await enhancePlanForPublisher('user-1', PLAN, 'X', QUOTE, { quoteId, call: vi.fn(async () => { throw new Error('timeout') }) })
    expect(rpcNames()).toEqual(['deduct_credits', 'refund_credits'])
    expect(mocks.alert).toHaveBeenCalledTimes(1)
  })

  it('a hold whose outcome is unknown is never refunded automatically: it alerts staff', async () => {
    mocks.rpc.mockRejectedValueOnce(new Error('network reset'))
    const call = vi.fn(async () => GOOD)
    const quoteId = await quoteFor()
    const outcome = await enhancePlanForPublisher('user-1', PLAN, 'X', QUOTE, { call, quoteId })
    expect(rpcNames()).toEqual(['deduct_credits'])
    expect(call).not.toHaveBeenCalled()
    mocks.rpc.mockClear()
    const replay = await enhancePlanForPublisher('user-1', PLAN, 'X', QUOTE, { call, quoteId })
    expect(mocks.rpc).not.toHaveBeenCalled()
    expect(replay.ok).toBe(false)
    if (!replay.ok) expect(replay.message).toContain('already running')
    expect(mocks.alert).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ context: expect.objectContaining({ rpc: 'deduct_credits' }) }))
    expect(outcome).toMatchObject({ ok: true, enhanced: { prompt: PLAN.prompt, source: 'plan', usage: { chargedCents: 0 } } })
  })

  it('not enough usage: no enhance, says so', async () => {
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { message: 'Insufficient credits' } })
    const call = vi.fn(async () => GOOD)
    const quoteId = await quoteFor()
    const outcome = await enhancePlanForPublisher('user-1', PLAN, 'X', QUOTE, { call, quoteId })
    expect(call).not.toHaveBeenCalled()
    expect(rpcNames()).toEqual(['deduct_credits'])
    expect(outcome).toMatchObject({ ok: true, enhanced: { source: 'plan', lost: ['not enough usage'], usage: { chargedCents: 0 } } })
  })

  it('enhances without a brand look when the caller has no workspace', async () => {
    mocks.workspace.mockResolvedValue(null)
    const quoteId = await quoteFor()
    const outcome = await enhancePlanForPublisher('user-1', PLAN, 'X', QUOTE, { quoteId, call: vi.fn(async () => GOOD) })
    expect(mocks.brand).not.toHaveBeenCalled()
    expect(outcome).toMatchObject({ ok: true, enhanced: { source: 'enhancer', brandLook: null } })
  })

  it('makes no call and no charge when rate limited or on a preview deployment', async () => {
    const call = vi.fn(async () => GOOD)
    const quoteId = await quoteFor()
    mocks.rateLimit.mockResolvedValueOnce({ status: 429 })
    expect(await enhancePlanForPublisher('user-1', PLAN, 'X', QUOTE, { call, quoteId })).toMatchObject({ ok: true, enhanced: { source: 'plan', prompt: PLAN.prompt, usage: { chargedCents: 0 } } })
    mocks.mock.mockReturnValueOnce(true)
    const preview = await enhancePlanForPublisher('user-1', PLAN, 'X', QUOTE, { call })
    expect(preview.ok && preview.enhanced.lost).toEqual(['enhancing is off on preview deployments'])
    expect(call).not.toHaveBeenCalled()
    expect(mocks.rpc).not.toHaveBeenCalled()
  })

  describe('a brand workspace and its lessons', () => {
    async function confirm(publisherId: string, call: ReturnType<typeof vi.fn>, workspaceId?: string) {
      const quoted = await enhancePlanForPublisher(publisherId, PLAN, 'X', undefined, { workspaceId })
      if (!quoted.ok) throw new Error(quoted.message)
      const quoteId = /quoteId: ([0-9a-f-]{36})/.exec(quoted.enhanced.usage.note)?.[1]
      if (!quoteId) throw new Error(quoted.enhanced.usage.note)
      return enhancePlanForPublisher(publisherId, PLAN, 'X', QUOTE, { call: call as AdEnhanceCall, quoteId, workspaceId })
    }

    it('gives the enhancer that brand’s visual lessons, most repeated first, and returns their ids', async () => {
      const call = vi.fn(async () => GOOD)
      const outcome = await confirm('user-1', call, 'ws-brand')
      expect(mocks.actor).toHaveBeenCalledWith('ws-brand', 'user-1', expect.anything())
      // ENG-2006 / ENG-2100 — the video-ad lessons only, never the brand's carousel or caption lessons.
      expect(mocks.lessons).toHaveBeenCalledWith(expect.anything(), 'ws-brand')
      expect(mocks.brand).toHaveBeenCalledWith(expect.anything(), 'ws-brand')
      const prompt = userPromptOf(call)
      expect(prompt).toContain('Client corrections')
      expect(prompt.indexOf('focus zoom')).toBeLessThan(prompt.indexOf('Show every action'))
      expect(prompt).not.toContain('conversational')
      expect(outcome).toMatchObject({ ok: true, enhanced: { source: 'enhancer', prompt: GOOD, lessonIds: ['l-zoom', 'l-hands'] } })
    })

    it('refuses a workspace the caller neither owns nor staffs, before any quote or charge', async () => {
      const call = vi.fn(async () => GOOD)
      for (const refused of [{ ok: false, reason: 'not_authorized' }, { ok: false, reason: 'workspace_not_found' }, { ok: false, reason: 'infra_error', error: 'down' }, { ok: true, via: 'allowlist' }]) {
        mocks.actor.mockResolvedValue(refused)
        for (const confirmed of [undefined, QUOTE]) {
          expect(await enhancePlanForPublisher('user-2', PLAN, 'X', confirmed, { call, workspaceId: 'ws-brand' })).toEqual({ ok: false, message: PLAN_AD_WORKSPACE_REFUSAL })
        }
      }
      expect(call).not.toHaveBeenCalled()
      expect(mocks.rpc).not.toHaveBeenCalled()
      expect(mocks.lessons).not.toHaveBeenCalled()
    })

    it('a thrown lesson read still enhances, without lessons, and settles the one hold', async () => {
      mocks.lessons.mockRejectedValueOnce(new Error('lessons down'))
      const call = vi.fn(async () => GOOD)
      const outcome = await confirm('user-1', call, 'ws-brand')
      expect(userPromptOf(call)).not.toContain('Client corrections')
      expect(rpcNames()).toEqual(['deduct_credits', 'refund_usage_difference'])
      expect(outcome).toMatchObject({ ok: true, enhanced: { source: 'enhancer', lessonIds: [] } })
    })

    it('ENG-2099: gives a staff caller’s enhancer that brand’s good examples after its lessons, never another brand’s, and returns their ids', async () => {
      mocks.actor.mockResolvedValue({ ok: true, via: 'staff' })
      const call = vi.fn(async () => GOOD)
      const outcome = await confirm('user-1', call, 'ws-brand')
      expect(mocks.examples).toHaveBeenCalledWith(expect.anything(), 'ws-brand')
      const prompt = userPromptOf(call)
      expect(prompt.indexOf('Good examples: what worked in this brand')).toBeGreaterThan(prompt.indexOf('Client corrections'))
      expect(prompt).toContain('- A motion ad. Reviewer: The slow pour sells it.')
      // The hook is another ad's words: never given to Enhance.
      expect(prompt).not.toContain('Your morning, poured cold')
      expect(prompt).not.toContain('Sneakers')
      expect(outcome).toMatchObject({ ok: true, enhanced: { source: 'enhancer', exampleIds: ['r-a'] } })
    })

    it('ENG-2099: reads no examples without a brand workspace or for an owner who is not staff, and a failed read enhances without them', async () => {
      const call = vi.fn(async () => GOOD)
      const own = await confirm('user-1', call)
      const owner = await confirm('user-1', call, 'ws-brand')
      expect(mocks.examples).not.toHaveBeenCalled()
      expect(own.ok && own.enhanced.exampleIds).toEqual([])
      expect(owner.ok && owner.enhanced.exampleIds).toEqual([])
      mocks.actor.mockResolvedValue({ ok: true, via: 'staff' })
      mocks.examples.mockRejectedValueOnce(new Error('down'))
      const call2 = vi.fn(async () => GOOD)
      const outcome = await confirm('user-1', call2, 'ws-brand')
      expect(userPromptOf(call2)).not.toContain('Good examples:')
      expect(outcome).toMatchObject({ ok: true, enhanced: { source: 'enhancer', lessonIds: ['l-zoom', 'l-hands'] } })
    })

    it('ENG-2100: universal corrections come before the brand’s own, and their ids are returned apart', async () => {
      const call = vi.fn(async () => GOOD)
      const outcome = await confirm('user-1', call, 'ws-uni')
      const prompt = userPromptOf(call)
      expect(prompt.indexOf('Corrections for every brand')).toBeGreaterThan(-1)
      expect(prompt.indexOf('Corrections for every brand')).toBeLessThan(prompt.indexOf('Client corrections'))
      expect(prompt.indexOf('Light the product from the side')).toBeLessThan(prompt.indexOf('top-down shot'))
      expect(outcome).toMatchObject({ ok: true, enhanced: { source: 'enhancer', lessonIds: ['l-own'], universalLessonIds: ['u-light'] } })
    })

    it('a failed lesson read still enhances, without lessons', async () => {
      mocks.lessons.mockResolvedValueOnce({ ok: false, error: 'down' })
      const call = vi.fn(async () => GOOD)
      const outcome = await confirm('user-1', call, 'ws-brand')
      expect(userPromptOf(call)).not.toContain('Client corrections')
      expect(outcome).toMatchObject({ ok: true, enhanced: { source: 'enhancer', lessonIds: [] } })
    })
  })
})
