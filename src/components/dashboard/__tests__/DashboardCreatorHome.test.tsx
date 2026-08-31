import userEvent from '@testing-library/user-event'
import { render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { consumeCreationPrefill } from '@/lib/dashboard/creation-prefill'
import { DashboardCreatorHome } from '../DashboardCreatorHome'

const push = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }))

describe('DashboardCreatorHome', () => {
  beforeEach(() => { push.mockClear(); sessionStorage.clear() })

  it('filters the curated gallery by tab and a case-insensitive search', async () => {
    const user = userEvent.setup()
    render(<DashboardCreatorHome />)
    await user.click(screen.getByRole('tab', { name: 'Trending' }))
    expect(screen.getByText('After-hours edition')).toBeInTheDocument()
    await user.type(screen.getByRole('searchbox', { name: 'Search inspiration' }), 'AFTER-HOURS')
    expect(screen.getByText('After-hours edition')).toBeInTheDocument()
    await user.clear(screen.getByRole('searchbox', { name: 'Search inspiration' }))
    await user.type(screen.getByRole('searchbox', { name: 'Search inspiration' }), 'no match')
    expect(screen.getByText('No inspiration matches that search.')).toBeInTheDocument()
  })

  it('lists the newest catalog entries on the New tab instead of older ranked entries', async () => {
    const user = userEvent.setup()
    render(<DashboardCreatorHome />)

    await user.click(screen.getByRole('tab', { name: 'New' }))

    expect(screen.getByText('Coastal dispatch')).toBeInTheDocument()
    expect(screen.getByText('After-hours edition')).toBeInTheDocument()
    expect(screen.getByText('Three olives')).toBeInTheDocument()
    expect(screen.queryByText('Field notes')).not.toBeInTheDocument()
  })

  it('saves a prompt-only video prefill before studio routing', async () => {
    const user = userEvent.setup()
    render(<DashboardCreatorHome />)
    await user.click(screen.getByRole('button', { name: 'Video' }))
    await user.type(screen.getByLabelText('What do you want to make?'), 'A night train through rain')
    await user.click(screen.getByRole('button', { name: 'Create video' }))
    expect(push).toHaveBeenCalledWith('/dashboard/ai-videos')
    expect(consumeCreationPrefill('video')).toEqual({ mode: 'video', prompt: 'A night train through rain' })
  })

  it('saves a voice script before routing to the voice studio', async () => {
    const user = userEvent.setup()
    render(<DashboardCreatorHome />)

    await user.click(screen.getByRole('button', { name: 'Voice' }))
    await user.type(screen.getByLabelText('What do you want to make?'), 'A calm morning news briefing')
    await user.click(screen.getByRole('button', { name: 'Create voice' }))

    expect(push).toHaveBeenCalledWith('/dashboard/ai-voice')
    expect(consumeCreationPrefill('voice')).toEqual({ mode: 'voice', script: 'A calm morning news briefing' })
  })

  it('opens a variation sheet and routes its selected video mode', async () => {
    const user = userEvent.setup()
    render(<DashboardCreatorHome />)
    await user.click(screen.getByRole('button', { name: 'Make something like Coastal dispatch' }))
    const sheet = screen.getByRole('dialog', { name: 'Make something like Coastal dispatch' })
    await user.click(within(sheet).getByRole('button', { name: 'video' }))
    await user.click(within(sheet).getByRole('button', { name: 'Create video' }))
    expect(push).toHaveBeenCalledWith('/dashboard/ai-videos')
    expect(consumeCreationPrefill('video')).toEqual({ mode: 'video', prompt: expect.any(String) })
  })

  it('uses the mockup-led mobile heading, dense gallery, and safe sticky composer', () => {
    render(<DashboardCreatorHome />)
    expect(screen.getByLabelText('Inspiration gallery')).toHaveClass('columns-2')
    expect(screen.getByLabelText('Quick creator')).toHaveClass('bottom-[calc(4.5rem+env(safe-area-inset-bottom))]', 'rounded-full')
    expect(screen.getByRole('button', { name: 'Choose creation type' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'What will you create?' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Find a starting point' })).not.toBeInTheDocument()
  })

  it('loads a visually useful For you feed instead of a single placeholder', () => {
    render(<DashboardCreatorHome />)

    expect(screen.getAllByRole('img').length).toBeGreaterThanOrEqual(8)
    expect(screen.getByLabelText('Inspiration gallery').querySelector('[aria-label^="Placeholder"]')).toBeNull()
  })
})
