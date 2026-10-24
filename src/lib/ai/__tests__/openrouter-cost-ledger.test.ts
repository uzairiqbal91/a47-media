import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

import { recordOpenRouterCost } from '../openrouter-cost-ledger'

function fakeService(error: { code?: string; message: string } | null = null) {
  const insert = vi.fn(async () => ({ error }))
  const service = { from: vi.fn(() => ({ insert })) } as unknown as SupabaseClient
  return { service, insert }
}

const WS = '11111111-1111-1111-1111-111111111111'

describe('recordOpenRouterCost — ENG-1041 the watch cost reaches the client ledger', () => {
  it('writes the call under the client, keyed on OpenRouter\'s request id', async () => {
    const { service, insert } = fakeService()
    const out = await recordOpenRouterCost(service, {
      workspaceId: WS,
      actorUserId: 'owner-1',
      operation: 'reel_window_watch',
      completion: { costUsd: 0.0061, requestId: 'gen-abc' },
    })
    expect(out).toEqual({ recorded: true, costUsd: 0.0061 })
    expect(insert).toHaveBeenCalledWith({
      client_workspace_id: WS,
      actor_user_id: 'owner-1',
      provider: 'openrouter',
      operation: 'reel_window_watch',
      cost_usd: 0.0061,
      external_id: 'gen-abc',
      basis: 'reported',
    })
  })

  it('ENG-1141 — names the run and plan item the call served', async () => {
    const { service, insert } = fakeService()
    await recordOpenRouterCost(service, {
      workspaceId: WS,
      operation: 'reel_pick',
      completion: { costUsd: 0.01, requestId: 'gen-run' },
      runId: '33333333-3333-4333-8333-333333333333',
      planItemId: '44444444-4444-4444-8444-444444444444',
    })
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({ run_id: '33333333-3333-4333-8333-333333333333', plan_item_id: '44444444-4444-4444-8444-444444444444', basis: 'reported' }))
  })

  it('a call with no cost is reported as unrecorded — never written as $0', async () => {
    const { service, insert } = fakeService()
    const out = await recordOpenRouterCost(service, {
      workspaceId: WS,
      operation: 'reel_window_watch',
      completion: { costUsd: null, requestId: 'gen-abc' },
    })
    expect(out).toEqual({ recorded: false, reason: 'no_cost' })
    expect(insert).not.toHaveBeenCalled()
  })

  it('a call with no request id cannot be deduplicated, so it is not written', async () => {
    const { service, insert } = fakeService()
    const out = await recordOpenRouterCost(service, {
      workspaceId: WS,
      operation: 'reel_window_watch',
      completion: { costUsd: 0.004, requestId: null },
    })
    expect(out).toEqual({ recorded: false, reason: 'no_request_id' })
    expect(insert).not.toHaveBeenCalled()
  })

  it('a duplicate of an already-recorded request is fine; any other write error is reported', async () => {
    const dup = fakeService({ code: '23505', message: 'duplicate key' })
    expect(await recordOpenRouterCost(dup.service, { workspaceId: WS, operation: 'x', completion: { costUsd: 0.01, requestId: 'r' } }))
      .toEqual({ recorded: true, costUsd: 0.01 })
    const broken = fakeService({ code: '42501', message: 'denied' })
    expect(await recordOpenRouterCost(broken.service, { workspaceId: WS, operation: 'x', completion: { costUsd: 0.01, requestId: 'r' } }))
      .toEqual({ recorded: false, reason: 'write_failed' })
  })
})
