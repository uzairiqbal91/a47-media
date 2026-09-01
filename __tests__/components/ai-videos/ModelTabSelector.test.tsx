import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ModelTabSelector } from '@/components/ai-videos/ModelTabSelector'
import { AI_VIDEO_MODELS } from '@/lib/ai/ai-video-models'

describe('ModelTabSelector', () => {
  it('shows family choices and emits the first visible model in a selected family', () => {
    const onSelect = vi.fn()
    render(<ModelTabSelector selectedModel="wan2.7-t2v" onSelect={onSelect} />)

    fireEvent.click(screen.getByRole('button', { name: 'Choose video model family' }))

    const families = screen.getByRole('listbox', { name: 'Video model families' })
    expect(within(families).getAllByRole('option')).toHaveLength(5)
    fireEvent.click(within(families).getByRole('option', { name: /HappyHorse/ }))

    expect(onSelect).toHaveBeenCalledWith('happyhorse-1.1-t2v')
  })

  it('shows mode controls only when the selected version has multiple concrete modes', () => {
    const onSelect = vi.fn()
    const { rerender } = render(<ModelTabSelector selectedModel="wan2.7-t2v" onSelect={onSelect} />)

    const modes = screen.getByLabelText('Video generation mode')
    expect(within(modes).getAllByRole('button')).toHaveLength(3)
    fireEvent.click(within(modes).getByRole('button', { name: 'Image to video' }))
    expect(onSelect).toHaveBeenCalledWith('wan2.7-i2v')

    rerender(<ModelTabSelector selectedModel="seedance-2-0" onSelect={onSelect} />)
    expect(screen.queryByLabelText('Video generation mode')).not.toBeInTheDocument()
  })

  it('switches Kling variants while preserving the current mode when supported', () => {
    const onSelect = vi.fn()
    render(<ModelTabSelector selectedModel="kling-3-0-motion" onSelect={onSelect} />)

    const versions = screen.getByLabelText('Video model version')
    fireEvent.click(within(versions).getByRole('button', { name: '3.0 Turbo' }))

    expect(onSelect).toHaveBeenCalledWith('kling-3-0-turbo')
  })

  it('keeps a hidden historical model displayable without exposing it as a new choice', () => {
    const onSelect = vi.fn()
    render(<ModelTabSelector selectedModel="seedance-1-5" onSelect={onSelect} />)

    expect(screen.getByText(/Historical model/)).toBeInTheDocument()
    expect(screen.getByText(/Seedance · 1.5/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Choose video model family' }))
    expect(screen.queryByRole('option', { name: /1.5/ })).not.toBeInTheDocument()
  })

  it('opens from the keyboard and exposes a viewport-bounded scroll container', () => {
    render(<ModelTabSelector selectedModel="wan2.7-t2v" onSelect={vi.fn()} />)

    fireEvent.keyDown(screen.getByRole('button', { name: 'Choose video model family' }), { key: 'ArrowDown' })

    const families = screen.getByRole('listbox', { name: 'Video model families' })
    expect(families).toHaveClass('overflow-y-auto')
    expect(families.className).toContain('max-h-')
  })

  it('marks the active family with the single editorial accent and no per-family hue', () => {
    render(<ModelTabSelector selectedModel="wan2.7-t2v" onSelect={vi.fn()} />)

    fireEvent.click(screen.getByRole('button', { name: 'Choose video model family' }))

    const families = screen.getByRole('listbox', { name: 'Video model families' })
    // Rust (`primary`) is the only saturated accent the design tokens and component contract allows, and it marks state
    // (which family is active), never identity (which family a row is).
    expect(within(families).getByRole('option', { name: /Wan/ }).querySelector('.bg-primary')).toBeInTheDocument()
    expect(within(families).getByRole('option', { name: /Kling/ }).querySelector('.bg-primary')).not.toBeInTheDocument()
    for (const saturatedHue of ['.bg-blue-500', '.bg-violet-500', '.bg-green-500']) {
      expect(families.querySelector(saturatedHue)).toBeNull()
    }
  })

  it('does not emit when the active family or mode is selected again', () => {
    const onSelect = vi.fn()
    render(<ModelTabSelector selectedModel="wan2.7-i2v" onSelect={onSelect} />)

    fireEvent.click(screen.getByRole('button', { name: 'Choose video model family' }))
    fireEvent.click(within(screen.getByRole('listbox', { name: 'Video model families' })).getByRole('option', { name: /Wan/ }))
    fireEvent.click(within(screen.getByLabelText('Video generation mode')).getByRole('button', { name: 'Image to video' }))

    expect(onSelect).not.toHaveBeenCalled()
  })

  it('does not emit when the active version is selected again', () => {
    const onSelect = vi.fn()
    render(<ModelTabSelector selectedModel="kling-3-0" onSelect={onSelect} />)

    fireEvent.click(within(screen.getByLabelText('Video model version')).getByRole('button', { name: '3.0' }))

    expect(onSelect).not.toHaveBeenCalled()
  })

  it('lets a historical selection escape to the family current model by re-picking the family', () => {
    const onSelect = vi.fn()
    render(<ModelTabSelector selectedModel="seedance-1-5" onSelect={onSelect} />)

    // A hidden model suppresses the Version and Mode controls (its version is not offered), so
    // re-picking the family is the operator's ONLY route back to a current model. Treating it as
    // a no-op — as an active *visible* family correctly is — strands the retry on a deprecated
    // model that still bills.
    fireEvent.click(screen.getByRole('button', { name: 'Choose video model family' }))
    fireEvent.click(within(screen.getByRole('listbox', { name: 'Video model families' })).getByRole('option', { name: /Seedance/ }))

    expect(onSelect).toHaveBeenCalledWith('seedance-2-0')
  })

  it('switches between visible Seedance variants', () => {
    const onSelect = vi.fn()
    render(<ModelTabSelector selectedModel="seedance-2-0" onSelect={onSelect} />)

    // Spelled out rather than derived from the registry: the component reads the same registry,
    // so a derived expectation would still pass if a paid variant silently vanished from the
    // picker. Adding or retiring a Seedance variant is meant to fail here and be re-stated.
    const versions = screen.getByLabelText('Video model version')
    expect(within(versions).getAllByRole('button').map(b => b.textContent))
      .toEqual(['2.0', '2.0 Fast', '2.0 Mini', '2.5'])
    fireEvent.click(within(versions).getByRole('button', { name: '2.0 Mini' }))

    expect(onSelect).toHaveBeenCalledWith('seedance-2-0-mini')
  })

  it('still shows the selected model label and its registry caveats', () => {
    const { rerender } = render(<ModelTabSelector selectedModel="kling-3-0-turbo" onSelect={vi.fn()} />)

    // Grouping by family removed the per-model rows that were the app's only `description`
    // surface — without this the caveat that decides between Kling variants is nowhere in the UI.
    expect(screen.getByText(new RegExp(AI_VIDEO_MODELS['kling-3-0-turbo'].description.slice(0, 24), 'i'))).toBeInTheDocument()

    rerender(<ModelTabSelector selectedModel="gemini-omni-flash" onSelect={vi.fn()} />)
    expect(screen.getByText(new RegExp(AI_VIDEO_MODELS['gemini-omni-flash'].description.slice(0, 24), 'i'))).toBeInTheDocument()
  })
})
