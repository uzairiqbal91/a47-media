import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'

const { refundHeldShowcaseAction, refresh } = vi.hoisted(() => ({
  refundHeldShowcaseAction: vi.fn(),
  refresh: vi.fn(),
}))
vi.mock('@/app/dashboard/showcase-review/actions', () => ({ refundHeldShowcaseAction }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }))

import { ShowcaseHeldRefundButton } from '../ShowcaseHeldRefundButton'

describe('ShowcaseHeldRefundButton (ENG-1792)', () => {
  beforeEach(() => {
    refundHeldShowcaseAction.mockReset()
    refresh.mockReset()
  })

  it('refunds the hold it was drawn for, then refreshes', async () => {
    refundHeldShowcaseAction.mockResolvedValueOnce({ ok: true })
    render(<ShowcaseHeldRefundButton id="post-1" heldAt="2026-10-29T18:04:33.304Z" />)

    fireEvent.click(screen.getByRole('button', { name: 'BytePlus made nothing — refund' }))

    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1))
    const formData = refundHeldShowcaseAction.mock.calls[0][0] as FormData
    expect(formData.get('id')).toBe('post-1')
    expect(formData.get('heldAt')).toBe('2026-10-29T18:04:33.304Z')
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('says so when the refund fails unexpectedly, without refreshing', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    refundHeldShowcaseAction.mockRejectedValueOnce(new Error('boom'))
    render(<ShowcaseHeldRefundButton id="post-1" heldAt="2026-10-29T18:04:33.304Z" />)

    fireEvent.click(screen.getByRole('button', { name: 'BytePlus made nothing — refund' }))

    expect((await screen.findByRole('alert')).textContent).toBe('The refund could not be checked. Refresh and try again.')
    expect(refresh).not.toHaveBeenCalled()
  })

  it('shows why a refund was refused', async () => {
    refundHeldShowcaseAction.mockResolvedValueOnce({
      ok: false,
      error: 'This post is no longer waiting on BytePlus. Refresh to see what happened.',
    })
    render(<ShowcaseHeldRefundButton id="post-1" heldAt="2026-10-29T18:04:33.304Z" />)

    fireEvent.click(screen.getByRole('button', { name: 'BytePlus made nothing — refund' }))

    expect((await screen.findByRole('alert')).textContent).toBe('This post is no longer waiting on BytePlus. Refresh to see what happened.')
    expect(refresh).not.toHaveBeenCalled()
  })
})
