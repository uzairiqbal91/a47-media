import userEvent from '@testing-library/user-event'
import { render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { consumeCreationPrefill } from '@/lib/dashboard/creation-prefill'
import { DashboardCreatorHome } from '../DashboardCreatorHome'

const push = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }))

describe('DashboardCreatorHome', () => {
  beforeEach(() => { push.mockClear(); sessionStorage.clear() })

  it('uses Home as the stable page title while keeping Inspiration as the gallery label', () => {
    render(<DashboardCreatorHome />)
    expect(screen.getByRole('heading', { level: 1, name: 'Home' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Inspiration' })).not.toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Inspiration' })).toBeInTheDocument()
    expect(screen.getByLabelText('Inspiration gallery')).toBeInTheDocument()
    expect(screen.getByText('Coastal dispatch')).toBeInTheDocument()
    expect(screen.getByText('Three olives')).toBeInTheDocument()
    expect(screen.getByText('Field notes')).toBeInTheDocument()
    expect(screen.queryByRole('tablist', { name: 'Inspiration filters' })).not.toBeInTheDocument()
    expect(screen.queryByRole('searchbox', { name: 'Search inspiration' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Make something like Midnight casefile' })).not.toBeInTheDocument()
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

  it('saves a sound scene brief before routing to Audio Studio', async () => {
    const user = userEvent.setup()
    render(<DashboardCreatorHome soundSceneEnabled />)

    await user.click(screen.getByRole('button', { name: 'Audio' }))
    await user.type(screen.getByLabelText('What do you want to make?'), 'A calm morning news briefing')
    await user.click(screen.getByRole('button', { name: 'Create audio' }))

    expect(push).toHaveBeenCalledWith('/dashboard/ai-audio')
    expect(consumeCreationPrefill('sound-scene')).toEqual({ mode: 'sound-scene', prompt: 'A calm morning news briefing' })
  })

  it('routes an inspiration variation with its prompt and visual reference', async () => {
    const user = userEvent.setup()
    render(<DashboardCreatorHome />)
    await user.click(screen.getByRole('button', { name: 'Make something like Coastal dispatch' }))
    const dialog = screen.getByRole('dialog', { name: 'Coastal dispatch' })
    await user.click(within(dialog).getByRole('button', { name: 'video' }))
    await user.click(within(dialog).getByRole('button', { name: 'Create video' }))
    expect(push).toHaveBeenCalledWith('/dashboard/ai-videos')
    expect(consumeCreationPrefill('video')).toEqual({
      mode: 'video',
      prompt: expect.any(String),
      referenceUrl: '/inspiration/images/sea-turtle.webp',
    })
  })

  it('routes a timed audio inspiration with its structured prefill', async () => {
    const user = userEvent.setup()
    render(<DashboardCreatorHome soundSceneEnabled soundSceneTimingEnabled />)

    await user.click(screen.getByRole('button', { name: 'Make something like Midnight casefile' }))
    const dialog = screen.getByRole('dialog', { name: 'Midnight casefile' })
    await user.click(within(dialog).getByRole('button', { name: 'Create audio' }))

    expect(push).toHaveBeenCalledWith('/dashboard/ai-audio?mode=sound-scene')
    expect(consumeCreationPrefill('sound-scene')).toMatchObject({
      mode: 'sound-scene',
      durationSeconds: 45,
      promptParts: expect.arrayContaining([
        { type: 'reference', referenceKey: 'stock-voice:ilmu-male-1' },
        { type: 'timing', startMilliseconds: 2_000, endMilliseconds: 12_000 },
      ]),
      references: [{ referenceKey: 'stock-voice:ilmu-male-1', clipStartSeconds: 0, clipDurationSeconds: 3 }],
      referenceLabels: { 'stock-voice:ilmu-male-1': 'Malaysian Male' },
    })
  })

  it('scatters audio inspirations evenly through the gallery', () => {
    render(<DashboardCreatorHome soundSceneEnabled soundSceneTimingEnabled />)

    const cards = screen.getAllByRole('button', { name: /^Make something like / })
    const audioTitles = new Set([
      'Midnight casefile',
      'Stormline live',
      'Canopy at dawn',
      'After-hours mic',
      'Quiet hours',
      'The final minute',
    ])
    const audioPositions = cards.flatMap((card, index) => {
      const title = card.getAttribute('aria-label')?.replace('Make something like ', '')
      return title && audioTitles.has(title) ? [index] : []
    })

    expect(cards[0]).toHaveAccessibleName('Make something like Monumental passage')
    expect(audioPositions).toEqual([5, 11, 17, 23, 29, 35])
  })

  it('uses the standard mobile page title, dense gallery, and safe sticky composer', () => {
    render(<DashboardCreatorHome />)
    expect(screen.getByLabelText('Inspiration gallery')).toHaveClass('columns-2')
    expect(screen.getByLabelText('Quick creator')).toHaveClass(
      'bottom-[calc(4.5rem+env(safe-area-inset-bottom))]',
      'lg:left-[calc(var(--dashboard-sidebar-width,12rem)+1.25rem)]',
      'rounded-full',
    )
    expect(screen.getByRole('button', { name: 'Choose creation type' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1, name: 'Home' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'What will you create?' })).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Find a starting point' })).not.toBeInTheDocument()
  })

  it('loads a visually useful For you feed instead of a single placeholder', () => {
    render(<DashboardCreatorHome />)

    expect(screen.getAllByRole('img').length).toBeGreaterThanOrEqual(8)
    expect(screen.getByLabelText('Inspiration gallery').querySelector('[aria-label^="Placeholder"]')).toBeNull()
  })
})
