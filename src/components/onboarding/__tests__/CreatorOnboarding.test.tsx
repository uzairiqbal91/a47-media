import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PLAN_WEEKLY_LIMIT_CENTS } from '@/lib/usage/prices'

const { push, replace } = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }))

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace }),
}))

import { CreatorOnboarding } from '../CreatorOnboarding'

beforeEach(() => {
  vi.clearAllMocks()
  sessionStorage.clear()
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true }))
})

describe('CreatorOnboarding', () => {
  it('opens default Audio mode with the scene brief', async () => {
    const user = userEvent.setup()
    render(<CreatorOnboarding soundSceneEnabled />)
    await user.click(screen.getByRole('button', { name: 'Audio' }))
    await user.click(screen.getByRole('button', { name: 'Continue' }))
    await user.type(screen.getByRole('textbox', { name: 'Describe your sound scene' }), 'Rain over the city')
    await user.click(screen.getByRole('button', { name: 'Start creating' }))
    expect(replace).toHaveBeenCalledWith('/dashboard/ai-audio')
    expect(JSON.parse(sessionStorage.getItem('a47.creator-creation-prefill')!)).toMatchObject({ draft: { mode: 'sound-scene', prompt: 'Rain over the city' } })
  })
  it('uses responsive visual mode cards without changing their button semantics', () => {
    render(<CreatorOnboarding />)

    const modeButtons = ['Image', 'Video', 'Audio'].map((name) =>
      screen.getByRole('button', { name }),
    )
    expect(modeButtons[0].parentElement).toHaveClass('md:grid-cols-3')
    expect(modeButtons.every((button) => button.querySelector('img'))).toBe(true)
    expect(modeButtons[0]).toHaveClass('md:flex-col')
  })

  it('uses the canonical credit icon rather than a text glyph', () => {
    const { container } = render(<CreatorOnboarding />)

    const credits = screen.getByText(`$${PLAN_WEEKLY_LIMIT_CENTS.free / 100} free every week`)
    expect(credits.querySelector('svg')).not.toBeNull()
    expect(container.textContent).not.toContain('ϟ')
  })

  it('moves from mode selection to image draft fields', async () => {
    const user = userEvent.setup()
    render(<CreatorOnboarding />)

    expect(screen.getByText('Step 1 of 2')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Image' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Video' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Audio' })).toBeInTheDocument()
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Image' }))
    await user.click(screen.getByRole('button', { name: 'Continue' }))

    expect(screen.getByText('Step 2 of 2')).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Describe your image' })).toBeInTheDocument()
    expect(screen.queryByRole('textbox', { name: 'Reference image URL (optional)' })).not.toBeInTheDocument()
    expect(screen.getByText(`$${PLAN_WEEKLY_LIMIT_CENTS.free / 100} free every week`)).toBeInTheDocument()
  })

  it('skips without a preferred mode and returns to Home', async () => {
    const user = userEvent.setup()
    render(<CreatorOnboarding />)

    await user.click(screen.getByRole('button', { name: 'Skip for now' }))

    expect(fetch).toHaveBeenCalledWith('/api/onboarding/complete', expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ mode: null }),
    }))
    expect(replace).toHaveBeenCalledWith('/dashboard')
  })

  it('stores an image draft, completes onboarding, and opens the image studio', async () => {
    const user = userEvent.setup()
    render(<CreatorOnboarding />)

    await user.click(screen.getByRole('button', { name: 'Image' }))
    await user.click(screen.getByRole('button', { name: 'Continue' }))
    await user.type(screen.getByRole('textbox', { name: 'Describe your image' }), 'A jungle gateway')
    await user.click(screen.getByRole('button', { name: 'Start creating' }))

    expect(fetch).toHaveBeenCalledWith('/api/onboarding/complete', expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ mode: 'image' }),
    }))
    expect(JSON.parse(sessionStorage.getItem('a47.creator-creation-prefill')!)).toMatchObject({
      draft: {
        mode: 'image',
        prompt: 'A jungle gateway',
      },
    })
    expect(replace).toHaveBeenCalledWith('/dashboard/ai-images')
  })
})
