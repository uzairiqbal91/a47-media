import { describe, expect, it, vi } from 'vitest'
import { decideSeedance25Reconciliation, reconcileSeedance25Completion } from '@/lib/ai/seedance-2-5-reconcile'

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

describe('Seedance 2.5 reconciliation decisions', () => {
  it('refunds only the over-reserved delta', () => {
    // ENG-1142: cents. 100,000 tokens at 720p = ceil(100,000 × $10.7/M × 1.079 × 225) = 260.
    expect(decideSeedance25Reconciliation(270, 100_000, 'without-reference-video')).toEqual({
      status: 'applied',
      finalCredits: 260,
      refundCredits: 10,
    })
  })

  it('records exact reservations without a wallet mutation', () => {
    expect(decideSeedance25Reconciliation(260, 100_000, 'without-reference-video')).toEqual({
      status: 'no-adjustment',
      finalCredits: 260,
    })
  })

  it('settles a 1080p final at the higher token rate', () => {
    expect(decideSeedance25Reconciliation(285, 100_000, 'without-reference-video', '1080p')).toEqual({
      status: 'no-adjustment',
      finalCredits: 285,
    })
  })

  it('absorbs an overage without increasing the user charge', () => {
    expect(decideSeedance25Reconciliation(200, 100_000, 'without-reference-video')).toEqual({
      status: 'absorbed-overage',
      finalCredits: 200,
    })
  })

  it('keeps missing usage auditable rather than pretending settlement succeeded', () => {
    expect(decideSeedance25Reconciliation(10, undefined, 'with-reference-video')).toEqual({
      status: 'missing-usage',
    })
  })
})

describe('Seedance 2.5 reconciliation persistence', () => {
  const row = {
    id: 'video-1',
    publisher_id: 'publisher-1',
    model: 'seedance-2-5',
    credit_cost: 270,
    billing_input_tier: 'without-reference-video',
  }

  it('applies one adjustment and persists terminal usage evidence', async () => {
    const { client, updates, rpc } = makeClient()
    await expect(reconcileSeedance25Completion(client, row, 100_000)).resolves.toBe('applied')
    expect(rpc).toHaveBeenCalledOnce()
    expect(rpc.mock.calls[0][1]).toMatchObject({ p_amount: 10, p_video_gen_id: 'video-1' })
    expect(updates.at(-1)).toMatchObject({
      provider_total_tokens: 100_000,
      usage_reconciliation_status: 'applied',
    })
  })

  it('marks an RPC failure retryable without claiming settlement', async () => {
    const { client, updates } = makeClient({ rpcError: 'temporary failure' })
    await expect(reconcileSeedance25Completion(client, row, 100_000)).resolves.toBe('retryable-error')
    expect(updates).toEqual([{ usage_reconciliation_status: 'retryable-error' }])
  })

  it('recovers after adjustment succeeded but marker persistence failed', async () => {
    const first = makeClient({ persistErrors: ['marker write failed'] })
    await expect(reconcileSeedance25Completion(first.client, row, 100_000)).resolves.toBe('retryable-error')
    expect(first.rpc).toHaveBeenCalledOnce()

    const retry = makeClient()
    await expect(reconcileSeedance25Completion(
      retry.client,
      { ...row, credit_cost: 260 },
      100_000,
    )).resolves.toBe('no-adjustment')
    expect(retry.rpc).not.toHaveBeenCalled()
    expect(retry.updates.at(-1)).toMatchObject({ usage_reconciliation_status: 'no-adjustment' })
  })

  it('does not touch fixed-price or Seedance 2.0 rows', async () => {
    const { client, updates, rpc } = makeClient()
    await expect(reconcileSeedance25Completion(client, { ...row, model: 'seedance-2-0' }, 100_000))
      .resolves.toBe('not-applicable')
    expect(rpc).not.toHaveBeenCalled()
    expect(updates).toEqual([])
  })
})
