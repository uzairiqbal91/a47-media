/**
 * ENG-404 U12 (R24; KD12) — the enqueue seam.
 *
 * The auto-trigger's caller is a Master Lens generation that has ALREADY succeeded and, for a
 * workspace that was not live, already promoted. If enqueuing could throw, an advisory review would
 * be able to turn a completed generation into a 500 and lose the operator the Lens they just waited
 * five minutes for. That is the whole reason this file exists separately from the workflow.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const mocks = vi.hoisted(() => ({ start: vi.fn() }))
vi.mock('workflow/api', () => ({ start: mocks.start }))

import { enqueueLensReview } from '@/lib/clients/enqueue-lens-review'
import { lensReviewWorkflow } from '@/workflows/lens-review'

const INPUT = {
  workspaceId: '11111111-1111-4111-8111-111111111111',
  lensId: '22222222-2222-4222-8222-222222222222',
  lensVersionId: '33333333-3333-4333-8333-333333333333',
  trigger: 'auto' as const,
}

beforeEach(() => vi.clearAllMocks())

describe('enqueueLensReview', () => {
  it('starts the review workflow with the version under review', async () => {
    mocks.start.mockResolvedValue({ runId: 'wf-1' })
    await expect(enqueueLensReview(INPUT)).resolves.toEqual({ started: true })
    expect(mocks.start).toHaveBeenCalledWith(lensReviewWorkflow, [INPUT])
  })

  it('swallows a start failure and reports it, rather than throwing into the caller', async () => {
    mocks.start.mockRejectedValue(new Error('workflow service unreachable'))
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    await expect(enqueueLensReview(INPUT)).resolves.toEqual({ started: false })
    expect(spy).toHaveBeenCalled()
  })

  it('a HANGING workflow service is a failure, not an infinite spinner', async () => {
    // Found by hand-testing on a preview: `start()` never settled, so the route never answered and
    // the operator watched a spinner with no message and no way to tell a slow review from a dead
    // one. An unbounded await on a remote service is an outage that presents as a UI bug.
    vi.useFakeTimers()
    mocks.start.mockImplementation(() => new Promise(() => {}))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const pending = enqueueLensReview(INPUT)
    await vi.advanceTimersByTimeAsync(11_000)
    await expect(pending).resolves.toEqual({ started: false })
    vi.useRealTimers()
  })

  it('reports failure rather than success when start rejects — the on-demand route branches on it', async () => {
    // The on-demand route turns `started: false` into a 503 the operator can retry. Returning
    // `started: true` on a failed start would show them "review running" for a review that is not.
    mocks.start.mockRejectedValue(new Error('boom'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const r = await enqueueLensReview({ ...INPUT, trigger: 'on_demand' })
    expect(r.started).toBe(false)
  })
})
