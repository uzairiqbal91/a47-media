/**
 * ENG-845 — the approver sees the "Photo: outlet" line before posting, and it is counted.
 */
import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { UnifiedPostModal } from '../UnifiedPostModal'

vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({}) }))

function renderModal(photoCredits?: string[]) {
  return render(
    <UnifiedPostModal
      open
      onOpenChange={() => undefined}
      contentOutputId="out-1"
      platform="instagram"
      postType="carousel"
      defaultText="Gold is up."
      photoCredits={photoCredits}
    />,
  )
}

describe('UnifiedPostModal — photo credit preview (ENG-845)', () => {
  it('shows the credit lines that publishing adds, and reserves their characters', () => {
    renderModal(['Photo: hapakenya.com', 'Photo: pulse.ug'])
    const preview = screen.getByTestId('photo-credit-preview')
    expect(preview.textContent).toContain('Photo: hapakenya.com')
    expect(preview.textContent).toContain('Photo: pulse.ug')
    expect(preview.textContent).toContain('added at the end of your caption')
    // '\n\n' + two lines joined by '\n' = 2 + 20 + 1 + 15 = 38 characters out of 2200.
    expect(screen.getByText(/reserved for the photo credit/).textContent).toContain('11/2162')
  })

  it('no web-found photo → no preview and nothing reserved', () => {
    renderModal([])
    expect(screen.queryByTestId('photo-credit-preview')).toBeNull()
    expect(screen.queryByText(/reserved for the photo credit/)).toBeNull()
  })
})
