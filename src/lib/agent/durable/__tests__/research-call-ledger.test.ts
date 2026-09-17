/**
 * ENG-573 — the thin wrapper around `public.claim_research_call`. The counting and the recording
 * live in the database function (one locked step; see the migration); what this module owns is
 * passing the budget from `research-rate-limit.ts` and turning the row into a `RateLimitResult`.
 */
import { describe, expect, it, vi } from 'vitest'
import { claimResearchCall, type ResearchCallLedgerClient } from '../research-call-ledger'
import { AgentEffectExecutorError } from '@/lib/agent/effects/executor'
import { RESEARCH_TOPIC_CALLS_PER_MINUTE, RESEARCH_TOPIC_WINDOW_MS } from '@/lib/ai/research-rate-limit'

const TASK = '10000000-0000-4000-8000-000000000001'
const EFFECT = '20000000-0000-4000-8000-000000000002'

function clientReturning(result: { data: unknown; error: { code?: string; message: string } | null }) {
  const rpc = vi.fn(async () => result)
  return { client: { rpc } as unknown as ResearchCallLedgerClient, rpc }
}

describe('claimResearchCall — the database function wrapper', () => {
  it('passes the budget from research-rate-limit.ts, never the function defaults', async () => {
    const { client, rpc } = clientReturning({ data: [{ allowed: true, prior_calls: 0, retry_after_sec: 0 }], error: null })

    await claimResearchCall(client, { taskId: TASK, toolCallId: 'toolu_1', effectId: EFFECT })

    expect(rpc).toHaveBeenCalledWith('claim_research_call', {
      p_task_id: TASK,
      p_tool_call_id: 'toolu_1',
      p_effect_id: EFFECT,
      p_max_calls: RESEARCH_TOPIC_CALLS_PER_MINUTE,
      p_window_seconds: RESEARCH_TOPIC_WINDOW_MS / 1000,
    })
  })

  it('an allowed decision is allowed with no wait', async () => {
    const { client } = clientReturning({ data: [{ allowed: true, prior_calls: 4, retry_after_sec: 0 }], error: null })
    await expect(claimResearchCall(client, { taskId: TASK, toolCallId: 'toolu_1', effectId: EFFECT }))
      .resolves.toEqual({ allowed: true, retryAfterSec: 0 })
  })

  it('a refused decision carries the wait the function computed — the function owns the floor', async () => {
    const { client } = clientReturning({ data: [{ allowed: false, prior_calls: 5, retry_after_sec: 37 }], error: null })
    await expect(claimResearchCall(client, { taskId: TASK, toolCallId: 'toolu_1', effectId: EFFECT }))
      .resolves.toEqual({ allowed: false, retryAfterSec: 37 })
  })

  async function thrownBy(error: { code?: string; message: string }): Promise<unknown> {
    const { client } = clientReturning({ data: null, error })
    return claimResearchCall(client, { taskId: TASK, toolCallId: 'toolu_1', effectId: EFFECT })
      .then(() => { throw new Error('expected a throw') }, (e: unknown) => e)
  }

  it('the database being AWAY is retryable — no code, a pool error, a dropped connection', async () => {
    for (const error of [
      { message: 'TypeError: fetch failed' },
      { code: 'PGRST001', message: 'could not connect to the database' },
      { code: '08006', message: 'connection failure' },
      { code: '57P01', message: 'terminating connection due to administrator command' },
      { code: '40P01', message: 'deadlock detected' },
    ]) {
      const thrown = await thrownBy(error)
      expect(thrown, error.message).toBeInstanceOf(AgentEffectExecutorError)
      expect((thrown as AgentEffectExecutorError).code).toBe('DATABASE_UNAVAILABLE')
      expect((thrown as Error).message).toContain('research budget could not be checked')
    }
  })

  it('the call being WRONG is terminal — a missing function, a missing grant, a code the function raised', async () => {
    for (const error of [
      { code: 'PGRST202', message: 'Could not find the function public.claim_research_call' },
      { code: '42883', message: 'function does not exist' },
      { code: '42501', message: 'permission denied for function claim_research_call' },
      { code: '22023', message: 'invalid research-call claim' },
      { code: 'P0002', message: 'task not found' },
    ]) {
      const thrown = await thrownBy(error)
      expect(thrown, error.message).not.toBeInstanceOf(AgentEffectExecutorError)
      expect((thrown as Error).message).toMatch(/^claim research call: /)
    }

    const empty = clientReturning({ data: [], error: null })
    await expect(claimResearchCall(empty.client, { taskId: TASK, toolCallId: 'toolu_1', effectId: EFFECT }))
      .rejects.toThrow(/no decision returned/)
  })
})
