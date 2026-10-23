import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { withCostAttribution } from '@/lib/ai/cost-attribution-context'
import { recordAiUsage } from '@/lib/ai/usage-meter'

import { ledgerLinkColumns, recordVendorCost, vendorCostRow } from '../record-vendor-cost'
import { runCostAttribution } from '../attribution'

/**
 * ENG-1141 — one ledger row per vendor call, never in the way of the call: fire-and-forget, never
 * throws, idempotent on the provider's own id, and a reported figure replaces a list-price estimate.
 */
const SUPABASE_URL = 'https://example.supabase.co'
// Every id column is `uuid` (ENG-1609: a malformed id is dropped rather than losing the row).
const WS = '11111111-1111-4111-8111-111111111111'
const USER = '22222222-2222-4222-8222-222222222222'
const RUN = '33333333-3333-4333-8333-333333333333'
const ITEM = '44444444-4444-4444-8444-444444444444'
const TASK = '55555555-5555-4555-8555-555555555555'

let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 201 })
  vi.stubGlobal('fetch', fetchMock)
  process.env.AI_USAGE_METER = 'on'
  process.env.NEXT_PUBLIC_SUPABASE_URL = SUPABASE_URL
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-key'
})

afterEach(() => {
  vi.unstubAllGlobals()
  delete process.env.AI_USAGE_METER
  delete process.env.NEXT_PUBLIC_SUPABASE_URL
  delete process.env.SUPABASE_SERVICE_ROLE_KEY
})

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('vendorCostRow', () => {
  it('writes the attribution, the usage and where the figure came from', () => {
    expect(vendorCostRow({
      provider: 'byteplus',
      operation: 'video_generation',
      costUsd: 0.12345678,
      basis: 'reported',
      externalId: 'gen-1',
      units: { tokens: 1000 },
      attribution: { workspaceId: WS, publisherId: USER, runId: RUN, planItemId: ITEM, taskId: TASK },
    })).toEqual({
      client_workspace_id: WS,
      actor_user_id: USER,
      provider: 'byteplus',
      operation: 'video_generation',
      cost_usd: 0.123457,
      external_id: 'gen-1',
      task_id: TASK,
      run_id: RUN,
      plan_item_id: ITEM,
      units: { tokens: 1000 },
      basis: 'reported',
    })
  })

  it('refuses a figure that is not a cost', () => {
    expect(vendorCostRow({ provider: 'x', operation: 'y', costUsd: Number.NaN, basis: 'rate_table' })).toBeNull()
    expect(vendorCostRow({ provider: 'x', operation: 'y', costUsd: -1, basis: 'rate_table' })).toBeNull()
  })
})

describe('recordVendorCost', () => {
  it('is off under Vitest unless switched on, but still tells the run its cost', async () => {
    delete process.env.AI_USAGE_METER
    const onCost = vi.fn()
    recordVendorCost({ provider: 'tavily', operation: 'research_search', costUsd: 0.016, basis: 'rate_table', attribution: { onCost } })
    await flush()
    expect(fetchMock).not.toHaveBeenCalled()
    expect(onCost).toHaveBeenCalledWith(0.016)
  })

  it('posts one row to the ledger with the service role', async () => {
    recordVendorCost({ provider: 'tavily', operation: 'research_search', costUsd: 0.016, basis: 'rate_table', attribution: { runId: RUN } })
    await flush()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe(`${SUPABASE_URL}/rest/v1/workspace_cost_ledger`)
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body as string)).toMatchObject({ provider: 'tavily', cost_usd: 0.016, run_id: RUN, basis: 'rate_table' })
  })

  it('treats a duplicate provider id as already recorded — no error, no second row', async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, status: 409, text: async () => '{"code":"23505"}' })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    recordVendorCost({ provider: 'fal', operation: 'video_generation', costUsd: 1, basis: 'rate_table', externalId: 'gen-1' })
    await flush()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(warn).not.toHaveBeenCalled()
    warn.mockRestore()
  })

  it('reports a 409 that is not a duplicate (a missing workspace or user) as a rejected row', async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, status: 409, text: async () => '{"code":"23503"}' })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    recordVendorCost({ provider: 'byteplus', operation: 'video_generation', costUsd: 0.5, basis: 'reported', externalId: 'gen-2' })
    await flush()
    await flush()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('insert rejected: 409'), expect.anything())
    warn.mockRestore()
  })

  it('lets a reported figure replace a list-price estimate of the same call', async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, status: 409, text: async () => '{"code":"23505"}' }).mockResolvedValueOnce({ ok: true, status: 204 })
    recordVendorCost({ provider: 'byteplus', operation: 'video_generation', costUsd: 0.5, basis: 'reported', externalId: 'gen-1', units: { tokens: 9 } })
    await flush()
    await flush()
    expect(fetchMock).toHaveBeenCalledTimes(2)
    const [url, init] = fetchMock.mock.calls[1] as [string, RequestInit]
    expect(init.method).toBe('PATCH')
    expect(url).toBe(`${SUPABASE_URL}/rest/v1/workspace_cost_ledger?provider=eq.byteplus&external_id=eq.gen-1&basis=eq.rate_table`)
    expect(JSON.parse(init.body as string)).toEqual({ cost_usd: 0.5, units: { tokens: 9 }, basis: 'reported' })
  })

  it('never throws and never surfaces a failed insert', async () => {
    fetchMock.mockRejectedValueOnce(new Error('network down'))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(() => recordVendorCost({ provider: 'x', operation: 'y', costUsd: 1, basis: 'rate_table' })).not.toThrow()
    await flush()
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('insert failed'))
    warn.mockRestore()
  })
})

describe('attribution reaches the model meter', () => {
  it('writes publisher, run and plan item on the ai_call_usage row and reports the cost once', async () => {
    const onCost = vi.fn()
    recordAiUsage({
      label: 'chat:API',
      requestedModel: 'm',
      status: 'ok',
      durationMs: 1,
      costUsd: 0.02,
      ...runCostAttribution(RUN, { client_workspace_id: WS, publisher_id: USER, metadata: { agent_task_id: TASK } }),
      planItemId: ITEM,
      onCost,
    })
    await flush()
    const row = JSON.parse((fetchMock.mock.calls[0] as [string, RequestInit])[1].body as string)
    expect(row).toMatchObject({ workspace_id: WS, task_id: TASK, publisher_id: USER, run_id: RUN, plan_item_id: ITEM })
    expect(row).not.toHaveProperty('onCost')
    expect(onCost).toHaveBeenCalledTimes(1)
    expect(onCost).toHaveBeenCalledWith(0.02)
  })

  it('does not report a failed attempt or a call with no cost', () => {
    const onCost = vi.fn()
    recordAiUsage({ label: 'chat:API', requestedModel: 'm', status: 'error', durationMs: 1, costUsd: 0.02, onCost })
    recordAiUsage({ label: 'image', requestedModel: 'seedream', status: 'ok', durationMs: 1, onCost })
    expect(onCost).not.toHaveBeenCalled()
  })
})

describe('runCostAttribution', () => {
  it('reads the agent task the run was stamped with', () => {
    expect(runCostAttribution('run-1', { client_workspace_id: 'ws', metadata: { agent_task_id: 'task-1' } })).toEqual({
      runId: 'run-1', workspaceId: 'ws', publisherId: null, taskId: 'task-1',
    })
    expect(runCostAttribution('run-2', null)).toEqual({ runId: 'run-2', workspaceId: null, publisherId: null, taskId: null })
  })
})

describe('ledgerLinkColumns (ENG-1609 — direct reel ledger inserts)', () => {
  const OTHER_WS = '66666666-6666-4666-8666-666666666666'

  it('fills the task a chat reel step did not name from the ambient scope', async () => {
    const columns = await withCostAttribution({ workspaceId: WS, taskId: TASK }, async () =>
      ledgerLinkColumns({ workspaceId: WS, planItemId: null }))
    expect(columns).toEqual({ task_id: TASK })
  })

  it("keeps the caller's own ids and leaves missing ones out", async () => {
    const columns = await withCostAttribution({ workspaceId: WS, taskId: TASK, runId: RUN }, async () =>
      ledgerLinkColumns({ workspaceId: WS, planItemId: ITEM, runId: null }))
    expect(columns).toEqual({ run_id: RUN, task_id: TASK, plan_item_id: ITEM })
    expect(ledgerLinkColumns({ workspaceId: WS })).toEqual({})
  })

  it('a row with no workspace borrows nothing from a scope', async () => {
    const columns = await withCostAttribution({ workspaceId: WS, taskId: TASK }, async () =>
      ledgerLinkColumns({ workspaceId: null }))
    expect(columns).toEqual({})
  })

  it("never borrows another workspace's task", async () => {
    const columns = await withCostAttribution({ workspaceId: OTHER_WS, taskId: TASK }, async () =>
      ledgerLinkColumns({ workspaceId: WS }))
    expect(columns).toEqual({})
  })
})
