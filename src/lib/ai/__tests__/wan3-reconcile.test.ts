import { describe, expect, it, vi } from 'vitest'
import { calculateVideoCreditCost } from '@/lib/ai/ai-video-models'
import { decideWan3Reconciliation, reconcileWan3Completion } from '@/lib/ai/wan3-reconcile'

function makeClient(options: { rpcError?: string; persistErrors?: Array<string | null> } = {}) {
  const updates: Record<string, unknown>[] = []
  const rpc = vi.fn(async (_functionName: string, _params: Record<string, unknown>) => ({
    data: null,
    error: options.rpcError ? { message: options.rpcError } : null,
  }))
  let persistIndex = 0
  const from = vi.fn(() => ({
    update(payload: Record<string, unknown>) {
      updates.push(payload)
      return {
        async eq() {
          const message = options.persistErrors?.[persistIndex++]
          return { error: message ? { message } : null }
        },
      }
    },
  }))
  return { client: { from, rpc } as never, updates, rpc }
}

const HOLD_720P = calculateVideoCreditCost('wan3.0-r2v', 5, '720P', 15)
const HOLD_1080P = calculateVideoCreditCost('wan3.0-r2v', 5, '1080P', 15)
const SETTLE_720P = calculateVideoCreditCost('wan3.0-r2v', 5, '720P', 1)
const SETTLE_1080P = calculateVideoCreditCost('wan3.0-r2v', 5, '1080P', 1)

describe('WAN 3.0 hold and settle pins', () => {
  it('holds the 15-second reference-video allowance, not browser metadata', () => {
    // ENG-1142: cents — (5 s out + 15 s held clip) × 15.12¢ / 30.24¢ × 2.25 (Wan 3.0 Prime, ENG-1729).
    expect(HOLD_720P).toBe(681)
    expect(HOLD_1080P).toBe(1361)
  })

  it('settles 1s input + 5s output below the hold', () => {
    expect(SETTLE_720P).toBe(205)
    expect(SETTLE_1080P).toBe(409)
  })
})

describe('decideWan3Reconciliation', () => {
  it('refunds only the over-reserved delta after rounding usage to whole seconds', () => {
    expect(decideWan3Reconciliation(HOLD_720P, 1.4, 5.4, '720P')).toEqual({
      status: 'applied',
      finalCredits: SETTLE_720P,
      refundCredits: HOLD_720P - SETTLE_720P,
    })
  })

  it('rounds 1.5s input + 5.5s output before the whole-credit function', () => {
    const finalCredits = calculateVideoCreditCost('wan3.0-r2v', 6, '720P', 2)
    expect(decideWan3Reconciliation(HOLD_720P, 1.5, 5.5, '720P')).toEqual({
      status: 'applied',
      finalCredits,
      refundCredits: HOLD_720P - finalCredits,
    })
  })

  it('records an exact reservation without a wallet mutation', () => {
    expect(decideWan3Reconciliation(SETTLE_720P, 1, 5, '720P')).toEqual({
      status: 'no-adjustment',
      finalCredits: SETTLE_720P,
    })
  })

  it('absorbs an overage without increasing the user charge', () => {
    expect(decideWan3Reconciliation(5, 1, 5, '720P')).toEqual({
      status: 'absorbed-overage',
      finalCredits: 5,
    })
  })

  it('keeps a dropped usage object auditable rather than silently keeping the hold', () => {
    expect(decideWan3Reconciliation(HOLD_720P, undefined, 5, '720P')).toEqual({
      status: 'missing-usage',
    })
    expect(decideWan3Reconciliation(HOLD_720P, 1, Number.NaN, '720P')).toEqual({
      status: 'missing-usage',
    })
  })
})

describe('reconcileWan3Completion persistence', () => {
  const row = {
    id: 'video-1',
    publisher_id: 'publisher-1',
    model: 'wan3.0-r2v',
    credit_cost: HOLD_720P,
    options: {
      resolution: '720P',
      media: [{ type: 'reference_video', url: 'https://example.test/ref.mp4' }],
    },
    usage_reconciliation_status: 'pending',
  }

  it('applies one adjustment and persists terminal usage evidence', async () => {
    const { client, updates, rpc } = makeClient()
    await expect(reconcileWan3Completion(client, row, 1, 5)).resolves.toBe('applied')
    expect(rpc).toHaveBeenCalledOnce()
    expect(rpc.mock.calls[0][0]).toBe('adjust_ai_video_credits')
    expect(rpc.mock.calls[0][1]).toMatchObject({
      p_amount: HOLD_720P - SETTLE_720P,
      p_video_gen_id: 'video-1',
    })
    expect(updates.at(-1)).toMatchObject({
      usage_reconciliation_status: 'applied',
    })
    expect(updates.at(-1)).toHaveProperty('usage_reconciled_at')
  })

  it('marks missing usage without spending the refund path', async () => {
    const { client, updates, rpc } = makeClient()
    await expect(reconcileWan3Completion(client, row, undefined, 5)).resolves.toBe('missing-usage')
    expect(rpc).not.toHaveBeenCalled()
    expect(updates).toEqual([{ usage_reconciliation_status: 'missing-usage' }])
  })

  it('marks an RPC failure retryable without claiming settlement', async () => {
    const { client, updates } = makeClient({ rpcError: 'temporary failure' })
    await expect(reconcileWan3Completion(client, row, 1, 5)).resolves.toBe('retryable-error')
    expect(updates).toEqual([{ usage_reconciliation_status: 'retryable-error' }])
  })

  it('recovers after adjustment succeeded but marker persistence failed', async () => {
    const first = makeClient({ persistErrors: ['marker write failed'] })
    await expect(reconcileWan3Completion(first.client, row, 1, 5)).resolves.toBe('retryable-error')
    expect(first.rpc).toHaveBeenCalledOnce()

    const retry = makeClient()
    await expect(reconcileWan3Completion(
      retry.client,
      { ...row, credit_cost: SETTLE_720P },
      1,
      5,
    )).resolves.toBe('no-adjustment')
    expect(retry.rpc).not.toHaveBeenCalled()
    expect(retry.updates.at(-1)).toMatchObject({ usage_reconciliation_status: 'no-adjustment' })
  })

  it('does not touch t2v/i2v or image-only r2v rows when usage is absent', async () => {
    const { client, updates, rpc } = makeClient()
    await expect(reconcileWan3Completion(client, { ...row, model: 'wan3.0-t2v' }, 1, 5))
      .resolves.toBe('not-applicable')
    await expect(reconcileWan3Completion(
      client,
      {
        ...row,
        options: { resolution: '720P', media: [{ type: 'reference_image', url: 'https://example.test/ref.png' }] },
        usage_reconciliation_status: null,
      },
      undefined,
      undefined,
    )).resolves.toBe('not-applicable')
    expect(rpc).not.toHaveBeenCalled()
    expect(updates).toEqual([])
  })
})
