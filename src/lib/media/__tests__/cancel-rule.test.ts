import { describe, expect, it } from 'vitest'
import { decideCancelRefund } from '@/lib/media/cancel-rule'

describe('decideCancelRefund', () => {
  it('refunds only a job that never started', () => {
    expect(decideCancelRefund({ neverStarted: true, stuck: false, phase: 'unknown' })).toBe('refund')
    expect(decideCancelRefund({ neverStarted: false, stuck: true, phase: 'not_started' })).toBe('refund')
  })

  it('stops a stuck job that already started and does not refund it', () => {
    expect(decideCancelRefund({ neverStarted: false, stuck: true, phase: 'running' })).toBe('stop')
    expect(decideCancelRefund({ neverStarted: false, stuck: true, phase: 'unknown' })).toBe('stop')
  })

  it('leaves a fresh running job and does not touch a finished one', () => {
    expect(decideCancelRefund({ neverStarted: false, stuck: false, phase: 'running' })).toBe('leave')
    expect(decideCancelRefund({ neverStarted: true, stuck: true, phase: 'finished' })).toBe('finished')
  })
})
