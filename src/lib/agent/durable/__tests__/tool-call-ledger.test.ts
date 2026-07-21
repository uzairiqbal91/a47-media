import { describe, expect, it, vi } from 'vitest'
import {
  IndeterminateToolCallError,
  executeClaimedToolCall,
  type ToolCallLedger,
  type ToolCallRecord,
} from '../tool-call-ledger'

type Result = { receipt: string }

function ledgerWith(initial: ToolCallRecord<Result> | null): {
  ledger: ToolCallLedger<Result>
  complete: ReturnType<typeof vi.fn>
} {
  let record = initial
  const complete = vi.fn(async (toolCallId: string, result: Result, externalId?: string) => {
    record = {
      taskId: 'task-1',
      toolCallId,
      toolName: 'fake_paid_action',
      status: 'done',
      result,
      externalId: externalId ?? null,
    }
  })

  return {
    complete,
    ledger: {
      read: vi.fn(async () => record),
      ensurePending: vi.fn(async (input) => {
        record ??= { ...input, status: 'pending', result: null, externalId: null }
        return record as ToolCallRecord<Result>
      }),
      claim: vi.fn(async () => {
        if (record?.status !== 'pending') return null
        record = { ...record, status: 'in_flight' }
        return record
      }),
      complete,
      fail: vi.fn(async () => undefined),
    },
  }
}

const call = {
  taskId: 'task-1',
  toolCallId: 'call-stable-1',
  toolName: 'fake_paid_action',
}

describe('executeClaimedToolCall', () => {
  it('returns a completed result without invoking the paid effect again', async () => {
    const { ledger } = ledgerWith({
      ...call,
      status: 'done',
      result: { receipt: 'existing' },
      externalId: 'provider-1',
    })
    const effect = vi.fn(async () => ({ result: { receipt: 'new' } }))

    await expect(executeClaimedToolCall(call, { ledger, effect })).resolves.toEqual({
      receipt: 'existing',
    })
    expect(effect).not.toHaveBeenCalled()
  })

  it('fails closed on an in-flight call instead of spending again', async () => {
    const { ledger } = ledgerWith({
      ...call,
      status: 'in_flight',
      result: null,
      externalId: 'provider-unknown',
    })
    const effect = vi.fn(async () => ({ result: { receipt: 'new' } }))

    await expect(executeClaimedToolCall(call, { ledger, effect })).rejects.toBeInstanceOf(
      IndeterminateToolCallError,
    )
    expect(effect).not.toHaveBeenCalled()
  })

  it('claims a new call and persists its result', async () => {
    const { ledger, complete } = ledgerWith(null)
    const effect = vi.fn(async () => ({
      result: { receipt: 'created' },
      externalId: 'provider-2',
    }))

    await expect(executeClaimedToolCall(call, { ledger, effect })).resolves.toEqual({
      receipt: 'created',
    })
    expect(effect).toHaveBeenCalledOnce()
    expect(complete).toHaveBeenCalledWith(
      'call-stable-1',
      { receipt: 'created' },
      'provider-2',
    )
  })
})
