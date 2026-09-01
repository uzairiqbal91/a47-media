import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

let pathname = '/dashboard/ai-videos'

vi.mock('next/navigation', () => ({
  usePathname: () => pathname,
}))

import { CreationModeNav } from '../CreationModeNav'

describe('CreationModeNav', () => {
  it('groups the three studios under Create and marks the current mode', () => {
    render(<CreationModeNav />)

    expect(screen.getByRole('heading', { level: 1, name: 'Create' })).toBeInTheDocument()
    expect(screen.getByRole('navigation', { name: 'Creation mode' })).not.toHaveTextContent('Create')
    expect(screen.getByRole('link', { name: 'Image' })).toHaveAttribute('href', '/dashboard/ai-images')
    expect(screen.getByRole('link', { name: 'Video' })).toHaveAttribute('href', '/dashboard/ai-videos')
    expect(screen.getByRole('link', { name: 'Voice' })).toHaveAttribute('href', '/dashboard/ai-voice')
    expect(screen.getByRole('link', { name: 'Video' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('link', { name: 'Image' })).not.toHaveAttribute('aria-current')
  })
})
