import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

let pathname = '/dashboard/ai-videos'

vi.mock('next/navigation', () => ({
  usePathname: () => pathname,
}))

import { CreationModeNav } from '../CreationModeNav'

describe('CreationModeNav', () => {
  it('groups the studios under Create and marks the current mode', () => {
    render(<CreationModeNav />)

    const heading = screen.getByRole('heading', { level: 1, name: 'Create' })
    const navigation = screen.getByRole('navigation', { name: 'Creation mode' })
    expect(heading).toBeInTheDocument()
    expect(navigation).not.toHaveTextContent('Create')
    expect(heading.parentElement).toBe(navigation.parentElement)
    expect(screen.getByRole('link', { name: 'Image' })).toHaveAttribute('href', '/dashboard/ai-images')
    expect(screen.getByRole('link', { name: 'Video' })).toHaveAttribute('href', '/dashboard/ai-videos')
    expect(screen.getByRole('link', { name: 'Power' })).toHaveAttribute('href', '/dashboard/power-studio')
    expect(screen.getByRole('link', { name: 'Audio' })).toHaveAttribute('href', '/dashboard/ai-audio')
    expect(screen.getByRole('link', { name: 'Video' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('link', { name: 'Image' })).not.toHaveAttribute('aria-current')
  })

  it('shows the current mode as a soft pill without horizontal rules', () => {
    render(<CreationModeNav />)

    const header = screen.getByRole('heading', { name: 'Create' }).parentElement
    const activeMode = screen.getByRole('link', { name: 'Video' })
    const inactiveMode = screen.getByRole('link', { name: 'Image' })

    expect(header).not.toHaveClass('border-b')
    expect(activeMode).toHaveClass('rounded-full', 'bg-primary/10', 'text-primary')
    expect(activeMode).not.toHaveClass('border-b-2')
    expect(inactiveMode).not.toHaveClass('border-b-2')
  })
})
