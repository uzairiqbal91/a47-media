/**
 * Cancel refund rule. This is the only place that decides.
 *
 * refund: the job never started. The row is still waiting, or the provider
 * confirmed it was queued and then removed it. Return the usage once.
 * stop: it already started, including when it is stuck. Stop it and do not
 * refund. A failed job is refunded by the existing failure path, not here.
 * leave: it already started and has not gone on too long. Let it finish.
 * finished: the provider already ended it.
 *
 * Being stuck is not a reason to refund. A stuck job that never started
 * still refunds, because it never started.
 */
export type CancelPhase = 'not_started' | 'running' | 'finished' | 'unknown'

export type CancelRefund = 'refund' | 'stop' | 'leave' | 'finished'

export function decideCancelRefund(input: {
  neverStarted: boolean
  stuck: boolean
  phase: CancelPhase
}): CancelRefund {
  if (input.phase === 'finished') return 'finished'
  if (input.neverStarted || input.phase === 'not_started') return 'refund'
  if (input.stuck) return 'stop'
  return 'leave'
}
