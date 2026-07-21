import { describe, expect, it, vi } from 'vitest'
import { PostgresToolCallLedger } from '../postgres-tool-call-ledger'

describe('PostgresToolCallLedger', () => {
  it('claims only a pending row with a real state transition', async () => {
    const query = vi.fn(async () => ({
      rows: [{
        task_id: 'task-1',
        tool_call_id: 'call-1',
        tool_name: 'fake_paid_action',
        status: 'in_flight',
        result: null,
        external_id: null,
        error: null,
      }],
    }))
    const ledger = new PostgresToolCallLedger<{ receipt: string }>({ query })

    await expect(ledger.claim('call-1')).resolves.toMatchObject({
      toolCallId: 'call-1',
      status: 'in_flight',
    })
    expect(query).toHaveBeenCalledWith(
      expect.stringMatching(/SET status = 'in_flight'[\s\S]*status = 'pending'/),
      ['call-1'],
    )
  })

  it('writes a completed result and provider id together', async () => {
    const query = vi.fn(async () => ({ rows: [] }))
    const ledger = new PostgresToolCallLedger<{ receipt: string }>({ query })

    await ledger.complete('call-1', { receipt: 'ok' }, 'provider-1')

    expect(query).toHaveBeenCalledWith(
      expect.stringMatching(/status = 'done'/),
      ['call-1', JSON.stringify({ receipt: 'ok' }), 'provider-1'],
    )
  })
})
