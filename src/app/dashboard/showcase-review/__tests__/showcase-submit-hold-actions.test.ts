import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  row: null as Record<string, unknown> | null,
  updates: [] as Array<Record<string, unknown>>,
  updateFilters: [] as Array<Record<string, unknown>>,
  /** Rows the reset matches; 0 = the hold moved on before Run Again wrote. */
  resetMatches: 1,
  rpcs: [] as Array<{ fn: string; args: Record<string, unknown> }>,
  deductError: null as { message: string } | null,
  advanceShowcaseRecreations: vi.fn(),
  refundHeldShowcaseSubmit: vi.fn(),
  revalidatePath: vi.fn(),
}))

function service() {
  return {
    rpc: vi.fn(async (fn: string, args: Record<string, unknown>) => {
      mocks.rpcs.push({ fn, args })
      return { error: fn === 'deduct_credits' ? mocks.deductError : null }
    }),
    from() {
      const filters: Record<string, unknown> = {}
      let updating = false
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const api: any = {
        select: () => api,
        eq: (col: string, value: unknown) => { filters[col] = value; return api },
        is: (col: string, value: unknown) => { filters[col] = value; return api },
        update(patch: Record<string, unknown>) {
          updating = true
          mocks.updates.push(patch)
          mocks.updateFilters.push(filters)
          return api
        },
        single: async () => ({ data: mocks.row, error: null }),
        maybeSingle: async () => ({ data: mocks.row, error: null }),
        then(resolve: (value: unknown) => unknown) {
          const rows = updating ? Array.from({ length: mocks.resetMatches }, () => ({ id: 'row-1' })) : []
          return Promise.resolve({ data: rows, error: null }).then(resolve)
        },
      }
      return api
    },
  }
}

vi.mock('next/cache', () => ({ revalidatePath: mocks.revalidatePath }))
vi.mock('next/navigation', () => ({ redirect: vi.fn() }))
vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({
    auth: { getUser: async () => ({ data: { user: { id: 'staff-1', email: 'ken@a47.ae' } } }) },
    rpc: async () => ({ data: true }),
  })),
  createServiceClient: vi.fn(async () => service()),
}))
vi.mock('@/lib/dashboard/showcase-recreation', async () => {
  const actual = await vi.importActual<typeof import('@/lib/dashboard/showcase-recreation')>('@/lib/dashboard/showcase-recreation')
  return {
    advanceShowcaseRecreations: mocks.advanceShowcaseRecreations,
    refundHeldShowcaseSubmit: mocks.refundHeldShowcaseSubmit,
    heldSubmitWaitMinutes: actual.heldSubmitWaitMinutes,
    showcaseHoldVendor: actual.showcaseHoldVendor,
  }
})

import { decideShowcasePost, refundHeldShowcaseAction, retryShowcaseGenerationAction, takeDownShowcasePost, unpublishToQueueAction } from '../actions'

const hold = { at: '2026-10-28T07:00:00.000Z', phase: 'generating', reason: 'timeout' }

function form(fields: Record<string, string>) {
  const formData = new FormData()
  for (const [key, value] of Object.entries(fields)) formData.set(key, value)
  return formData
}

describe('a held showcase submit (ENG-1385)', () => {
  beforeEach(() => {
    mocks.updates = []
    mocks.updateFilters = []
    mocks.rpcs = []
    mocks.resetMatches = 1
    mocks.deductError = null
    mocks.advanceShowcaseRecreations.mockReset()
    mocks.refundHeldShowcaseSubmit.mockReset()
    mocks.revalidatePath.mockReset()
  })

  it('Run Again clears the hold, so the new run is sent once', async () => {
    mocks.row = {
      id: 'row-1',
      model_key: 'seedance-2-5',
      reviewed_by: 'staff-1',
      draft_task_id: null,
      settings: { aspectRatio: '9:16', prefillDuration: 9, submitUnknown: hold },
    }
    await expect(retryShowcaseGenerationAction(form({ id: 'row-1' }))).resolves.toEqual({ ok: true })
    const reset = mocks.updates.at(-1)
    expect(reset).toEqual(expect.objectContaining({ status: 'generating', byteplus_task_id: null }))
    expect(reset?.settings).toEqual(expect.objectContaining({ aspectRatio: '9:16' }))
    expect(reset?.settings).not.toHaveProperty('submitUnknown')
    expect(mocks.advanceShowcaseRecreations).toHaveBeenCalledTimes(1)
  })

  it('a 1080p retry does not clear a live hold or send the post again', async () => {
    mocks.row = { settings: { aspectRatio: '16:9', submitUnknown: { ...hold, phase: 'finalizing' } } }
    await expect(decideShowcasePost(form({ id: 'row-1', decision: 'retry-final' }))).resolves.toEqual({ ok: false, error: expect.stringMatching(/still held/) })
    expect(mocks.updates).toEqual([])
    expect(mocks.advanceShowcaseRecreations).not.toHaveBeenCalled()
    expect(mocks.rpcs).toEqual([])
  })

  it('a 1080p retry during the lookup wait charges nothing and sends nothing', async () => {
    mocks.row = {
      settings: {
        aspectRatio: '16:9',
        submitUnknown: { ...hold, phase: 'finalizing', at: new Date(Date.now() - 3 * 60_000).toISOString() },
      },
    }
    await expect(decideShowcasePost(form({ id: 'row-1', decision: 'retry-final' }))).resolves.toEqual({ ok: false, error: expect.stringMatching(/Try again in 7 min/) })
    expect(mocks.updates).toEqual([])
    expect(mocks.rpcs).toEqual([])
  })

  it('a 1080p retry leaves settings alone when it cannot read them', async () => {
    mocks.row = null
    await decideShowcasePost(form({ id: 'row-1', decision: 'retry-final' }))
    expect(mocks.updates.at(-1)).not.toHaveProperty('settings')
  })

  describe('Run Again and the held charge (ENG-1780)', () => {
    const heldPost = (at: string) => ({
      id: 'row-1',
      model_key: 'seedance-2-5',
      reviewed_by: 'staff-1',
      draft_task_id: null,
      settings: { aspectRatio: '9:16', prefillDuration: 9, creditCost: 120, usageChargeRef: 'dd:old', submitUnknown: { ...hold, at } },
    })

    it('waits while BytePlus may still list the task, and charges nothing', async () => {
      mocks.row = heldPost(new Date(Date.now() - 3 * 60_000).toISOString())
      await expect(retryShowcaseGenerationAction(form({ id: 'row-1' }))).resolves.toEqual({ ok: false, error: expect.stringMatching(/Try again in 7 min/) })
      expect(mocks.rpcs).toEqual([])
      expect(mocks.updates).toEqual([])
    })

    it('keeps the old charge, and replaces only the hold it read', async () => {
      mocks.row = heldPost(hold.at)
      await retryShowcaseGenerationAction(form({ id: 'row-1' }))
      expect(mocks.rpcs.map(call => call.fn)).toEqual(['deduct_credits'])
      expect(mocks.updateFilters.at(-1)).toEqual(expect.objectContaining({
        id: 'row-1',
        byteplus_task_id: null,
        'settings->submitUnknown->>at': hold.at,
      }))
    })

    it('gives the new charge back when the worker settled the hold first', async () => {
      mocks.row = heldPost(hold.at)
      mocks.resetMatches = 0
      await expect(retryShowcaseGenerationAction(form({ id: 'row-1' }))).resolves.toEqual({ ok: false, error: expect.stringMatching(/changed while you were re-running/) })
      const deduct = mocks.rpcs.find(call => call.fn === 'deduct_credits')
      const refund = mocks.rpcs.find(call => call.fn === 'refund_credits')
      expect(refund?.args).toEqual(expect.objectContaining({
        p_amount: deduct?.args.p_amount,
        p_usage_ref: `dd:${deduct?.args.p_dedupe_id}`,
      }))
      expect(mocks.rpcs.some(call => call.args.p_usage_ref === 'dd:old')).toBe(false)
    })

    it('says when there are not enough credits, and resets nothing', async () => {
      mocks.row = heldPost(hold.at)
      mocks.deductError = { message: 'Insufficient credits' }
      await expect(retryShowcaseGenerationAction(form({ id: 'row-1' }))).resolves.toEqual({
        ok: false,
        error: expect.stringMatching(/Insufficient credits\. You need \d+ credits/),
      })
      expect(mocks.updates).toEqual([])
      expect(mocks.advanceShowcaseRecreations).not.toHaveBeenCalled()
    })

    it.each([
      ['refunded', null],
      ['too-early', /Still checking/],
      ['not-held', /no longer waiting/],
    ])('"BytePlus made nothing" reports %s', async (outcome, error) => {
      mocks.refundHeldShowcaseSubmit.mockResolvedValueOnce(outcome)
      const run = refundHeldShowcaseAction(form({ id: 'row-1', heldAt: hold.at }))
      // ENG-1792: a refusal is returned, so a production build doesn't hide its message.
      await expect(run).resolves.toEqual(error ? { ok: false, error: expect.stringMatching(error) } : { ok: true })
      expect(mocks.refundHeldShowcaseSubmit).toHaveBeenCalledWith(expect.anything(), 'row-1', hold.at)
    })
  })
})

describe('a47media.com/showcase follows the Suite showcase (ENG-1783)', () => {
  beforeEach(() => {
    mocks.updates = []
    mocks.updateFilters = []
    mocks.rpcs = []
    mocks.resetMatches = 1
    mocks.deductError = null
    mocks.row = null
    mocks.revalidatePath.mockReset()
    mocks.advanceShowcaseRecreations.mockReset()
  })

  it.each([
    ['unpublishing to the queue', () => unpublishToQueueAction(form({ id: 'row-1' }))],
    ['taking a post down', () => takeDownShowcasePost(form({ id: 'row-1' }))],
    ['a decision', () => decideShowcasePost(form({ id: 'row-1', decision: 'retry-final' }))],
  ])('refreshes /showcase after %s', async (_label, run) => {
    await run()
    expect(mocks.revalidatePath).toHaveBeenCalledWith('/showcase')
  })

  it('refreshes /showcase when Run Again takes an approved post out of published', async () => {
    mocks.row = { id: 'row-1', model_key: 'seedance-2-5', reviewed_by: 'staff-1', draft_task_id: null, settings: { aspectRatio: '9:16', prefillDuration: 9 } }
    await expect(retryShowcaseGenerationAction(form({ id: 'row-1' }))).resolves.toEqual({ ok: true })
    expect(mocks.revalidatePath).toHaveBeenCalledWith('/showcase')
  })

  it('leaves /showcase alone when Run Again is refused', async () => {
    mocks.row = {
      id: 'row-1',
      model_key: 'seedance-2-5',
      reviewed_by: 'staff-1',
      draft_task_id: null,
      settings: { submitUnknown: { ...hold, at: new Date().toISOString() } },
    }
    await expect(retryShowcaseGenerationAction(form({ id: 'row-1' }))).resolves.toEqual(expect.objectContaining({ ok: false }))
    expect(mocks.revalidatePath).not.toHaveBeenCalled()
  })
})
