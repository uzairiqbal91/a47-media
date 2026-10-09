// @vitest-environment node
/**
 * ENG-1182 review — a chat reel's refund happens AT MOST ONCE: marked first (only one caller wins,
 * never once its piece exists), and a refund whose outcome is unknown is never retried — the row
 * says so and the team is alerted.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({
  refund: vi.fn(async (..._a: unknown[]) => true),
  alert: vi.fn(async () => ({ outcome: 'created' })),
  marked: true,
  writes: [] as Array<Record<string, unknown>>,
  filters: [] as Array<[string, unknown]>,
}))
vi.mock('@/lib/usage/workspace-billing', () => ({ refundWorkspaceCharge: m.refund }))
vi.mock('@/lib/ops/report-ops-alert', () => ({ reportOpsAlert: m.alert }))

import { refundChatReel } from '../chat-reel-store'

function service() {
  return {
    from: () => {
      const chain: Record<string, unknown> = {}
      chain.update = (patch: Record<string, unknown>) => { m.writes.push(patch); return chain }
      chain.eq = (column: string, value: unknown) => { m.filters.push([column, value]); return chain }
      chain.is = (column: string, value: unknown) => { m.filters.push([column, value]); return chain }
      chain.select = () => chain
      chain.maybeSingle = async () => ({ data: m.marked ? { id: 'reel-1' } : null, error: null })
      chain.then = (resolve: (v: unknown) => unknown) => resolve({ data: null, error: null })
      return chain
    },
  } as never
}

const CHARGE = { status: 'ok', paidBy: 'client', a47Reason: null, chargedTo: 'pub-1', cents: 55, alreadyCharged: false, usageRef: 'dd:1' }

beforeEach(() => {
  vi.clearAllMocks()
  m.marked = true
  m.writes = []
  m.filters = []
})

describe('refundChatReel', () => {
  it('marks first — only while the charge is still owed and no piece exists — then refunds once', async () => {
    await refundChatReel(service(), { id: 'reel-1', chat_charge: CHARGE }, 'no clip fit')
    expect(m.writes[0]).toEqual({ chat_charge: { ...CHARGE, status: 'refunded' } })
    expect(m.filters).toEqual(expect.arrayContaining([['chat_charge->>status', 'ok'], ['content_output_id', null]]))
    expect(m.refund).toHaveBeenCalledTimes(1)
  })

  it('another caller already marked it (or its piece exists): no refund', async () => {
    m.marked = false
    await refundChatReel(service(), { id: 'reel-1', chat_charge: CHARGE }, 'stopped')
    expect(m.refund).not.toHaveBeenCalled()
  })

  it('a settled, refunded or unknown charge is never refunded', async () => {
    for (const status of ['settled', 'refunded', 'refund_unknown']) await refundChatReel(service(), { id: 'reel-1', chat_charge: { ...CHARGE, status } }, 'x')
    expect(m.refund).not.toHaveBeenCalled()
  })

  it('a refund whose outcome is unknown is not retried: marked refund_unknown, and the team alerted', async () => {
    m.refund.mockResolvedValueOnce(false)
    await refundChatReel(service(), { id: 'reel-1', chat_charge: CHARGE }, 'stopped')
    expect(m.writes.at(-1)).toEqual({ chat_charge: { ...CHARGE, status: 'refund_unknown' } })
    expect(m.alert).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: 'refund_failure', dedupeKey: 'chat-reel:reel-1' }))
  })
})
