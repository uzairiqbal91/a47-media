import { describe, expect, it } from 'vitest'
import { decideSeedance25Reconciliation } from '@/lib/ai/seedance-2-5-reconcile'

describe('Seedance 2.5 reconciliation decisions', () => {
  it('refunds only the over-reserved delta', () => {
    expect(decideSeedance25Reconciliation(10, 100_000, 'without-reference-video')).toEqual({
      status: 'applied',
      finalCredits: 9,
      refundCredits: 1,
    })
  })

  it('records exact reservations without a wallet mutation', () => {
    expect(decideSeedance25Reconciliation(9, 100_000, 'without-reference-video')).toEqual({
      status: 'no-adjustment',
      finalCredits: 9,
    })
  })

  it('absorbs an overage without increasing the user charge', () => {
    expect(decideSeedance25Reconciliation(5, 100_000, 'without-reference-video')).toEqual({
      status: 'absorbed-overage',
      finalCredits: 5,
    })
  })

  it('keeps missing usage auditable rather than pretending settlement succeeded', () => {
    expect(decideSeedance25Reconciliation(10, undefined, 'with-reference-video')).toEqual({
      status: 'missing-usage',
    })
  })
})
