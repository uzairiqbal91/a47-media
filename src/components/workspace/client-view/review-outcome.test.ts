import { describe, expect, it } from 'vitest'
import { reviewOutcome } from './review-outcome'

describe('reviewOutcome', () => {
  it('approve success names the slot when there is one', () => {
    expect(reviewOutcome('approve', 200, { contentOutput: {} }, 'Tue 13 Oct, 9:00')).toEqual({
      ok: true,
      kind: 'approved',
      message: 'Approved. It posts Tue 13 Oct, 9:00.',
    })
    expect(reviewOutcome('approve', 200, {}).message).toBe('Approved. Your editor-in-chief will schedule it.')
  })

  it('reject success says the editor-in-chief is reworking it', () => {
    const outcome = reviewOutcome('reject', 200, {})
    expect(outcome.ok).toBe(true)
    expect(outcome.kind).toBe('changes_sent')
    expect(outcome.message).toMatch(/reworking it/)
  })

  it.each([
    ['reject', 400, { error: 'rejection_reason is required when rejecting' }, 'comment_required', /A few words is enough/],
    ['approve', 401, { error: 'Unauthorized' }, 'signed_out', /signed out/],
    [
      'approve',
      403,
      { error: 'This is a regulated workspace — content must be approved or rejected by an independent human approver through the compliance gate, not this review action.' },
      'regulated',
      /compliance review/,
    ],
    [
      'approve',
      403,
      { error: 'Forbidden', message: 'Your access is review-only: you can view, approve and reject content, but not create, edit, render, connect accounts, spend credits or publish.' },
      'paid_render',
      /A47 approves it for you/,
    ],
    ['approve', 403, { error: 'Forbidden', message: 'You can only approve or reject work on your own workspace' }, 'no_access', /don't have access/],
    ['approve', 403, { error: 'Workspace not found or access denied' }, 'no_access', /don't have access/],
    ['approve', 404, { error: 'Content output not found' }, 'not_found', /couldn't find this post/],
    ['approve', 409, { error: 'x', code: 'pictures_pending' }, 'pictures_pending', /pictures for this post are still being made/],
    ['approve', 422, { error: 'x', code: 'carousel_qa_required' }, 'slides_checking', /still being checked/],
    ['approve', 422, { error: 'x', code: 'carousel_qa_blocked', reasons: [] }, 'slides_blocked', /fix something on the slides/],
    ['approve', 503, { error: 'access_check_unavailable' }, 'try_again', /Try again in a moment/],
    ['approve', 500, { error: 'Failed to update review status' }, 'failed', /Nothing was changed/],
    ['approve', 0, null, 'offline', /Check your connection/],
  ] as const)('%s %i maps to %s', (action, status, body, kind, copy) => {
    const outcome = reviewOutcome(action, status, body)
    expect(outcome.ok).toBe(false)
    expect(outcome.kind).toBe(kind)
    expect(outcome.message).toMatch(copy)
  })

  it('never shows the route’s team-facing wording, and never uses an em dash', () => {
    const cases: Array<[number, unknown]> = [
      [403, { error: 'This is a regulated workspace — content must be approved through the compliance gate' }],
      [422, { error: 'Render and verify every carousel slide before approval.', code: 'carousel_qa_required' }],
      [409, { error: 'Approve opens when the pictures are in', code: 'pictures_pending' }],
    ]
    for (const [status, body] of cases) {
      const { message } = reviewOutcome('approve', status, body)
      expect(message).not.toMatch(/gate|render and verify|—/i)
      expect(message).not.toMatch(/agent/i)
    }
  })
})
