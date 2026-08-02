/**
 * Provider-scoped drain tests (ENG-205 U6 / KTD1).
 *
 * Pins: Kling's 5-slot ceiling is independent of BytePlus's, FIFO admission, the CAS claim,
 * the over-limit re-queue (charge held, no refund), moderation fail+refund, and Kling's
 * exclusion from the moderation-fallback chain (R16).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const { submitKlingJob, submitSeedanceJob, submitSeedance2Job, submitWanJob, refundVideoCredits, attemptModerationFallback } = vi.hoisted(() => ({
  submitKlingJob: vi.fn<(...args: unknown[]) => Promise<string>>(),
  submitSeedanceJob: vi.fn(),
  submitSeedance2Job: vi.fn(),
  submitWanJob: vi.fn(),
  refundVideoCredits: vi.fn<(...args: unknown[]) => Promise<boolean>>(async () => true),
  attemptModerationFallback: vi.fn(async () => false),
}))

vi.mock('@/lib/ai/kling-video-provider', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/ai/kling-video-provider')>()
  return { ...real, submitKlingJob }
})
vi.mock('@/lib/ai/ai-video-providers', () => ({ submitSeedanceJob, submitSeedance2Job }))
vi.mock('@/lib/ai/dashscope-video-provider', () => ({
  submitWanJob,
  buildWanInput: vi.fn(() => ({})),
  buildWanOptions: vi.fn(() => ({})),
}))
vi.mock('@/lib/credits/refund-video-credits', () => ({ refundVideoCredits }))
vi.mock('@/lib/ai/moderation-fallback', () => ({ attemptModerationFallback }))
vi.mock('@/lib/ai/byteplus-accounts', () => ({
  getAccountCounts: vi.fn(async () => new Map([[0, 0]])),
  pickLeastLoadedAccount: vi.fn(() => 0),
  getKeyForAccount: vi.fn(() => 'bp-key'),
  getMaxGlobalConcurrent: vi.fn(() => 200),
}))

import { drainPendingJobs } from '@/lib/ai/drain-pending-jobs'
import { KlingApiError, KLING_OVER_LIMIT_MESSAGE } from '@/lib/ai/kling-video-provider'

interface Scenario {
  /** Rows returned for the active-by-provider count (one entry per active row). */
  active?: Array<{ provider: string }>
  /** Pending queue rows, oldest first. */
  pending?: Array<Record<string, unknown>>
  /** Row ids whose CAS claim should LOSE (another drain already claimed them). */
  casLosers?: string[]
}

function makeClient(scenario: Scenario) {
  const updates: Array<{ payload: Record<string, unknown>; eqs: Record<string, unknown> }> = []

  function builder(table: string) {
    const state = {
      verb: 'select' as 'select' | 'update',
      selectArg: '' as string,
      payload: null as Record<string, unknown> | null,
      eqs: {} as Record<string, unknown>,
      ins: {} as Record<string, unknown>,
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const b: any = {}
    const resolve = () => {
      if (state.verb === 'select') {
        if (state.selectArg === 'provider') return { data: scenario.active ?? [], error: null }
        if (state.eqs.status === 'pending') return { data: scenario.pending ?? [], error: null }
        return { data: [], error: null }
      }
      // update
      updates.push({ payload: state.payload!, eqs: { ...state.eqs } })
      if (state.eqs.status === 'pending' && (scenario.casLosers ?? []).includes(state.eqs.id as string)) {
        return { data: null, error: null } // CAS lost
      }
      return { data: { id: state.eqs.id }, error: null }
    }
    b.select = (arg?: string) => { state.selectArg = arg ?? ''; return b }
    b.update = (p: Record<string, unknown>) => { state.verb = 'update'; state.payload = p; return b }
    b.eq = (c: string, v: unknown) => { state.eqs[c] = v; return b }
    b.is = (c: string, v: unknown) => { state.eqs[c] = v; return b }
    b.in = (c: string, v: unknown) => { state.ins[c] = v; return b }
    b.not = () => b
    b.order = () => b
    b.limit = () => b
    b.maybeSingle = async () => resolve()
    b.then = (onF: (v: unknown) => unknown) => Promise.resolve(resolve()).then(onF)
    void table
    return b
  }

  const client = { from: (table: string) => builder(table) } as unknown as SupabaseClient
  return { client, updates }
}

const klingRow = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  publisher_id: 'user-1',
  prompt: 'a quiet street',
  negative_prompt: null,
  model: 'kling-3-0',
  provider: 'kling',
  options: { duration: 5, resolution: '720p', ratio: '16:9', generateAudio: false, callbackUrl: 'https://ours.test/api/webhook/kling-video?token=t' },
  credit_cost: 5,
  fallback_stage: 0,
  ...over,
})

const klingActive = (n: number) => Array.from({ length: n }, () => ({ provider: 'kling' }))
const byteplusActive = (n: number) => Array.from({ length: n }, () => ({ provider: 'byteplus' }))

beforeEach(() => {
  submitKlingJob.mockReset().mockResolvedValue('kling-task-1')
  submitSeedanceJob.mockReset()
  submitSeedance2Job.mockReset()
  submitWanJob.mockReset()
  refundVideoCredits.mockClear()
  attemptModerationFallback.mockClear()
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('drainPendingJobs — provider-scoped admission (KTD1)', () => {
  it('does not submit a Kling row when Kling is at its cap, even with BytePlus idle', async () => {
    const { client } = makeClient({ active: klingActive(5), pending: [klingRow('k1')] })
    const result = await drainPendingJobs(client)
    expect(submitKlingJob).not.toHaveBeenCalled()
    expect(result.submitted).toBe(0)
    expect(refundVideoCredits).not.toHaveBeenCalled() // charge held, row untouched
  })

  it('submits a Kling row when Kling is idle even with BytePlus saturated — ceilings are independent', async () => {
    const { client, updates } = makeClient({ active: byteplusActive(200), pending: [klingRow('k1')] })
    const result = await drainPendingJobs(client)
    expect(submitKlingJob).toHaveBeenCalledTimes(1)
    expect(result.submitted).toBe(1)
    // CAS claim then task-id write
    expect(updates[0].payload).toMatchObject({ status: 'processing' })
    expect(updates[1].payload).toMatchObject({ external_task_id: 'kling-task-1' })
  })

  it('admits oldest-first and stops at the remaining Kling slots (FIFO, R9)', async () => {
    const { client } = makeClient({
      active: klingActive(4), // 1 slot remaining
      pending: [klingRow('k1'), klingRow('k2')],
    })
    const result = await drainPendingJobs(client)
    expect(submitKlingJob).toHaveBeenCalledTimes(1)
    // The submitted one is the oldest (k1): externalTaskId rides the row id
    expect(submitKlingJob.mock.calls[0][2]).toMatchObject({ externalTaskId: 'k1' })
    expect(result.submitted).toBe(1)
    expect(result.skipped).toBe(1)
  })

  it('honours the KLING_MAX_CONCURRENT_JOBS override', async () => {
    vi.stubEnv('KLING_MAX_CONCURRENT_JOBS', '20')
    const { client } = makeClient({ active: klingActive(5), pending: [klingRow('k1')] })
    const result = await drainPendingJobs(client)
    expect(submitKlingJob).toHaveBeenCalledTimes(1)
    expect(result.submitted).toBe(1)
  })

  it('skips a row whose CAS claim loses — no double submission', async () => {
    const { client } = makeClient({ active: [], pending: [klingRow('k1')], casLosers: ['k1'] })
    const result = await drainPendingJobs(client)
    expect(submitKlingJob).not.toHaveBeenCalled()
    expect(result.skipped).toBe(1)
  })
})

describe('drainPendingJobs — Kling failure handling', () => {
  it('re-queues on the async over-limit failure with the charge held — never a refund (KTD2)', async () => {
    submitKlingJob.mockRejectedValueOnce(
      new KlingApiError(`Kling submit failed: ${KLING_OVER_LIMIT_MESSAGE}`)
    )
    const { client, updates } = makeClient({ active: [], pending: [klingRow('k1')] })
    const result = await drainPendingJobs(client)
    // Claimed (processing) then reverted (pending)
    expect(updates[0].payload).toMatchObject({ status: 'processing' })
    expect(updates[1].payload).toMatchObject({ status: 'pending' })
    expect(refundVideoCredits).not.toHaveBeenCalled()
    expect(result.failed).toBe(0)
    expect(result.skipped).toBe(1)
  })

  it('fails and refunds in full on a moderation block (R13)', async () => {
    submitKlingJob.mockRejectedValueOnce(
      new KlingApiError('content security policy', { httpStatus: 400, serviceCode: 1301 })
    )
    const { client, updates } = makeClient({ active: [], pending: [klingRow('k1')] })
    const result = await drainPendingJobs(client)
    const failWrite = updates.find(u => u.payload.status === 'failed')
    expect(failWrite?.payload.error_message).toContain('content policy')
    expect(refundVideoCredits).toHaveBeenCalledTimes(1)
    expect(refundVideoCredits.mock.calls[0][3]).toBe(5) // full credit_cost
    expect(result.failed).toBe(1)
  })

  it('never routes a Kling row through the moderation-fallback chain (R16)', async () => {
    submitKlingJob.mockRejectedValueOnce(
      new KlingApiError('content security policy', { httpStatus: 400, serviceCode: 1301 })
    )
    const { client } = makeClient({ active: [], pending: [klingRow('k1')] })
    await drainPendingJobs(client)
    expect(attemptModerationFallback).not.toHaveBeenCalled()
  })

  it('fails and refunds on a config-class error (bad key, invalid params)', async () => {
    submitKlingJob.mockRejectedValueOnce(
      new KlingApiError('Authorization is invalid', { httpStatus: 401, serviceCode: 1002 })
    )
    const { client } = makeClient({ active: [], pending: [klingRow('k1')] })
    const result = await drainPendingJobs(client)
    expect(refundVideoCredits).toHaveBeenCalledTimes(1)
    expect(result.failed).toBe(1)
  })

  it('submits with the stored options — silent audio stays off on the wire', async () => {
    const { client } = makeClient({ active: [], pending: [klingRow('k1')] })
    await drainPendingJobs(client)
    const [modelId, prompt, opts] = submitKlingJob.mock.calls[0]
    expect(modelId).toBe('kling-3.0') // wire id, not the registry key
    expect(prompt).toBe('a quiet street')
    expect(opts).toMatchObject({ generateAudio: false, resolution: '720p', aspectRatio: '16:9', duration: 5 })
  })

  it('does not count Kling submissions against the DashScope pacing budget', async () => {
    // 4 Kling rows then a DashScope row: with the old `result.submitted` check, 3+ prior
    // submissions of ANY provider starved DashScope for the whole cycle.
    submitKlingJob.mockResolvedValue('kt')
    submitWanJob.mockResolvedValue('wt')
    const { client } = makeClient({
      active: [],
      pending: [
        klingRow('k1'), klingRow('k2'), klingRow('k3'), klingRow('k4'),
        { id: 'd1', publisher_id: 'user-1', prompt: 'p', negative_prompt: null, model: 'wan2.7-t2v', provider: 'dashscope', options: {}, credit_cost: 5, fallback_stage: 0 },
      ],
    })
    const result = await drainPendingJobs(client)
    expect(submitWanJob).toHaveBeenCalledTimes(1)
    expect(result.submitted).toBe(5)
  })
})
