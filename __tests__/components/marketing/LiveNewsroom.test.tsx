import { describe, it, expect, beforeEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import { LiveNewsroom } from '@/components/marketing/LiveNewsroom'
import { A47_NEWS_URL } from '@/components/marketing/editorial/constants'

describe('LiveNewsroom', () => {
  beforeEach(() => cleanup())

  it('always renders a static screenshot, never a live iframe', () => {
    render(<LiveNewsroom />)
    // The embed was dropped because cross-origin framing was unreliable.
    expect(document.querySelector('iframe')).toBeNull()
    expect(screen.getByAltText(/live A47 News newsroom/i)).toBeInTheDocument()
  })

  it('shows an explicit "Visit the Live Newsroom" button to a47news.ai', () => {
    render(<LiveNewsroom />)
    const button = screen.getByRole('link', { name: /^Visit the Live Newsroom$/i })
    expect(button).toHaveAttribute('href', A47_NEWS_URL)
    expect(button).toHaveAttribute('target', '_blank')
  })
})
