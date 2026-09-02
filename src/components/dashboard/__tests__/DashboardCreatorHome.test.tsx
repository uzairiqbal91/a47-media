import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { DashboardCreatorHome } from '../DashboardCreatorHome'

describe('DashboardCreatorHome', () => {
  it.each([
    ['Image', '/dashboard/ai-images'],
    ['Video', '/dashboard/ai-videos'],
    ['Voice', '/dashboard/ai-voice'],
    ['Library', '/dashboard/library'],
  ])('opens %s in one activation', (label, href) => {
    render(<DashboardCreatorHome />)
    expect(screen.getByRole('link', { name: label })).toHaveAttribute('href', href)
  })

  it('shows supported creator choices without a duplicate quick-access section', () => {
    render(<DashboardCreatorHome />)
    expect(screen.getByRole('heading', { name: 'What would you like to create?' })).toBeInTheDocument()
    expect(screen.getByText('Start with the format your story needs, and A47 turns your newsroom idea into a finished media asset.')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Quick access' })).not.toBeInTheDocument()
    expect(screen.queryByText(/Avatar|Story Studio|Reels/i)).not.toBeInTheDocument()
  })

  it('keeps the original action-first homepage without a separate showcase or CTA', () => {
    render(<DashboardCreatorHome />)

    expect(screen.queryByLabelText('Generated work showcase')).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Start creating' })).not.toBeInTheDocument()
  })

  it('keeps tool cards plain until their full-card collage preview is hovered or focused', () => {
    const { container } = render(<DashboardCreatorHome />)

    for (const label of ['Image', 'Video', 'Voice', 'Library']) {
      const card = screen.getByRole('link', { name: label })
      const preview = card.querySelector('[data-hover-preview]')
      expect(preview).toHaveClass('opacity-0', 'group-hover:opacity-20', 'group-focus-visible:opacity-20')
    }
    expect(container.querySelectorAll('[data-hover-preview]')).toHaveLength(4)
    expect(screen.queryByText(/BytePlus|OpenAI|Gemini|Kling|DashScope|ILMU/i)).not.toBeInTheDocument()
  })
})
