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
    expect(screen.queryByRole('heading', { name: 'Quick access' })).not.toBeInTheDocument()
    expect(screen.queryByText(/Avatar|Story Studio|Reels/i)).not.toBeInTheDocument()
  })
})
