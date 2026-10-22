import { describe, expect, it, vi } from 'vitest'
import { recordAiUsage } from '@/lib/ai/usage-meter'
import { exactCostRefundCents, measureAiCost } from '@/lib/usage/cost-scope'
import { settleExactCost } from '@/lib/usage/settle-exact-cost'

vi.mock('@/lib/ops/report-refund-failure', () => ({ reportRefundFailure: vi.fn(async () => {}) }))

function call(costUsd: number | null, status: 'ok' | 'error' = 'ok') {
  recordAiUsage({ label: 'test', requestedModel: 'm', status, durationMs: 1, costUsd })
}

describe('measureAiCost', () => {
  it('adds the cost of every call made inside the scope', async () => {
    const measured = await measureAiCost(async () => {
      call(0.01)
      await Promise.resolve()
      call(0.02)
      return 'done'
    })
    expect(measured.value).toBe('done')
    expect(measured.costUsd).toBeCloseTo(0.03)
    expect(measured.calls).toBe(2)
    expect(measured.complete).toBe(true)
  })

  it('keeps concurrent scopes apart', async () => {
    const [a, b] = await Promise.all([
      measureAiCost(async () => { await new Promise(r => setTimeout(r, 5)); call(0.05) }),
      measureAiCost(async () => { call(0.01) }),
    ])
    expect(a.costUsd).toBeCloseTo(0.05)
    expect(b.costUsd).toBeCloseTo(0.01)
  })

  it('adds an inner scope to the outer one', async () => {
    let inner = 0
    const outer = await measureAiCost(async () => {
      call(0.01)
      inner = (await measureAiCost(async () => { call(0.02) })).costUsd
    })
    expect(inner).toBeCloseTo(0.02)
    expect(outer.costUsd).toBeCloseTo(0.03)
  })

  it('marks the total incomplete when a successful call reported no cost', async () => {
    const measured = await measureAiCost(async () => { call(null) })
    expect(measured.complete).toBe(false)
    const failed = await measureAiCost(async () => { call(null, 'error') })
    expect(failed.complete).toBe(true)
  })

  it('treats a scope with no metered call as unknown, so the hold is kept (never free)', async () => {
    const measured = await measureAiCost(async () => 'no calls')
    expect(measured.complete).toBe(false)
  })
})

describe('exactCostRefundCents', () => {
  it('returns hold − exact, never negative, and nothing when the cost is unknown', () => {
    expect(exactCostRefundCents(27, 14, true)).toBe(13)
    expect(exactCostRefundCents(27, 40, true)).toBe(0)
    expect(exactCostRefundCents(27, 14, false)).toBe(0)
  })
})

describe('settleExactCost', () => {
  it('gives back hold − ceil(cost × 225) once through refund_usage_difference', async () => {
    const rpc = vi.fn(async () => ({ data: 100, error: null }))
    const settled = await settleExactCost({ rpc } as never, {
      publisherId: 'p', dedupeKey: 'image-1', holdCents: 27, costUsd: 0.058, complete: true, description: 'Flare image',
    })
    // 0.058 × 225 = 13.05 → 14 cents
    expect(settled).toEqual({ chargedCents: 14, refundedCents: 13 })
    expect(rpc).toHaveBeenCalledWith('refund_usage_difference', expect.objectContaining({
      p_publisher_id: 'p', p_dedupe_id: 'image-1', p_amount: 13,
    }))
  })

  it('keeps the hold when the call was unpriced or cost the whole hold', async () => {
    const rpc = vi.fn()
    expect(await settleExactCost({ rpc } as never, {
      publisherId: 'p', dedupeKey: 'x', holdCents: 27, costUsd: 0.01, complete: false, description: 'd',
    })).toEqual({ chargedCents: 27, refundedCents: 0 })
    expect(await settleExactCost({ rpc } as never, {
      publisherId: 'p', dedupeKey: 'y', holdCents: 27, costUsd: 0.5, complete: true, description: 'd',
    })).toEqual({ chargedCents: 27, refundedCents: 0 })
    expect(rpc).not.toHaveBeenCalled()
  })

  it('reports a failed settle and keeps the hold', async () => {
    const rpc = vi.fn(async () => ({ data: null, error: { message: 'boom' } }))
    const settled = await settleExactCost({ rpc } as never, {
      publisherId: 'p', dedupeKey: 'z', holdCents: 27, costUsd: 0.01, complete: true, description: 'd',
    })
    expect(settled).toEqual({ chargedCents: 27, refundedCents: 0, failed: true })
  })
})
