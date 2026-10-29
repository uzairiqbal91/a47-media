import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'

const { decideShowcasePost, refresh } = vi.hoisted(() => ({
  decideShowcasePost: vi.fn(),
  refresh: vi.fn(),
}))
vi.mock('@/app/dashboard/showcase-review/actions', () => ({ decideShowcasePost }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }))

import { ShowcaseDecisionButtons } from '../ShowcaseDecisionButtons'

describe('ShowcaseDecisionButtons', () => {
  beforeEach(() => {
    decideShowcasePost.mockReset().mockResolvedValue({ ok: true })
    refresh.mockReset()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  describe('a post rendering its 1080p (ENG-1521)', () => {
    it('keeps the rendering indicator and offers Reject', () => {
      render(<ShowcaseDecisionButtons id="post-1" status="finalizing" runnable />)

      expect(screen.getByText('Rendering 1080p HD…').closest('button')?.disabled).toBe(true)
      expect(screen.getByRole('button', { name: 'Reject' })).toBeTruthy()
    })

    it('warns that rejecting does not refund, and does nothing when cancelled', () => {
      const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
      render(<ShowcaseDecisionButtons id="post-1" status="finalizing" runnable />)

      fireEvent.click(screen.getByRole('button', { name: 'Reject' }))

      expect(confirm).toHaveBeenCalledWith(expect.stringContaining('This 1080p may already be paid for. Rejecting does not refund.'))
      expect(decideShowcasePost).not.toHaveBeenCalled()
    })

    it('rejects the post once confirmed', async () => {
      vi.spyOn(window, 'confirm').mockReturnValue(true)
      render(<ShowcaseDecisionButtons id="post-1" status="finalizing" runnable />)

      fireEvent.click(screen.getByRole('button', { name: 'Reject' }))

      await waitFor(() => expect(decideShowcasePost).toHaveBeenCalledTimes(1))
      const formData = decideShowcasePost.mock.calls[0][0] as FormData
      expect(formData.get('id')).toBe('post-1')
      expect(formData.get('decision')).toBe('rejected')
      await waitFor(() => expect(refresh).toHaveBeenCalled())
    })
  })

  it('shows why a decision was refused, and leaves the page as it is (ENG-1792)', async () => {
    decideShowcasePost.mockResolvedValueOnce({ ok: false, error: 'Still checking whether BytePlus made this video. Try again in 7 min.' })
    render(<ShowcaseDecisionButtons id="post-3" status="preview" runnable />)

    fireEvent.click(screen.getByRole('button', { name: 'Reject' }))

    expect((await screen.findByRole('alert')).textContent).toBe('Still checking whether BytePlus made this video. Try again in 7 min.')
    expect(refresh).not.toHaveBeenCalled()
  })

  it('rejects a held post without the 1080p warning', async () => {
    const confirm = vi.spyOn(window, 'confirm')
    render(<ShowcaseDecisionButtons id="post-2" status="held" runnable />)

    fireEvent.click(screen.getByRole('button', { name: 'Reject' }))

    await waitFor(() => expect(decideShowcasePost).toHaveBeenCalledTimes(1))
    expect((decideShowcasePost.mock.calls[0][0] as FormData).get('decision')).toBe('rejected')
    expect(confirm).not.toHaveBeenCalled()
  })
})
