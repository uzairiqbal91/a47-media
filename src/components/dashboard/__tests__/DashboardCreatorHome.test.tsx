import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { DashboardCreatorHome } from '../DashboardCreatorHome'

describe('DashboardCreatorHome', () => {
  it('expands one creator launcher at a time', async () => {
    const user = userEvent.setup()
    render(<DashboardCreatorHome />)

    const image = screen.getByRole('button', { name: 'Image' })
    const video = screen.getByRole('button', { name: 'Video' })
    expect(image).toHaveAttribute('aria-expanded', 'false')

    await user.click(image)
    expect(image).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('link', { name: 'Create an image' })).toHaveAttribute(
      'href',
      '/dashboard/ai-images'
    )

    await user.click(video)
    expect(image).toHaveAttribute('aria-expanded', 'false')
    expect(video).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('link', { name: 'Create a video' })).toHaveAttribute(
      'href',
      '/dashboard/ai-videos'
    )
  })

  it.each([
    ['Voice', 'Create a voiceover', '/dashboard/ai-voice'],
    ['Library', 'Open the library', '/dashboard/library'],
  ])('opens the %s launcher', async (label, actionLabel, href) => {
    const user = userEvent.setup()
    render(<DashboardCreatorHome />)

    await user.click(screen.getByRole('button', { name: label }))
    expect(screen.getByRole('link', { name: actionLabel })).toHaveAttribute('href', href)
  })

  it('shows the static creator choices and continue-working links', () => {
    render(<DashboardCreatorHome />)

    expect(screen.getByRole('heading', { name: 'What would you like to create?' })).toBeInTheDocument()
    expect(
      screen.getByText('Start with the format your story needs, and A47 turns your newsroom idea into a finished media asset.')
    ).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Quick access' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Image studio' })).toHaveAttribute(
      'href',
      '/dashboard/ai-images'
    )
    expect(screen.getByRole('link', { name: 'Video studio' })).toHaveAttribute(
      'href',
      '/dashboard/ai-videos'
    )
    expect(screen.getByRole('link', { name: 'Voice studio' })).toHaveAttribute(
      'href',
      '/dashboard/ai-voice'
    )
    expect(screen.getByRole('link', { name: 'Media library' })).toHaveAttribute(
      'href',
      '/dashboard/library'
    )
    expect(screen.queryByText(/Avatar/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/Story Studio/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/Reels/i)).not.toBeInTheDocument()
  })

  it('uses editorial states and accessible targets for creator controls', async () => {
    const user = userEvent.setup()
    render(<DashboardCreatorHome />)

    const imageLauncher = screen.getByRole('button', { name: 'Image' })
    const imageIcon = imageLauncher.querySelector('svg')
    expect(imageIcon).toHaveClass('text-muted-foreground')
    expect(screen.getByText('Image')).toHaveClass('font-sans')

    await user.click(imageLauncher)
    expect(imageLauncher.querySelector('svg')).toHaveClass('text-primary')

    expect(screen.getByRole('link', { name: 'Create an image' })).toHaveClass('min-h-11')
    expect(screen.getByRole('link', { name: 'Image studio' })).toHaveClass('min-h-11')
  })
})
