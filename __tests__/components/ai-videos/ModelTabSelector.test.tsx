import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ModelTabSelector } from '@/components/ai-videos/ModelTabSelector'
import { getVisibleProviderGroups } from '@/lib/ai/ai-video-models'

describe('ModelTabSelector', () => {
  it('lists visible products and emits the selected model', () => {
    const onSelect = vi.fn()
    render(<ModelTabSelector selectedModel="wan3.0-t2v" onSelect={onSelect} />)

    fireEvent.click(screen.getByRole('button', { name: 'Choose video model' }))

    const models = screen.getByRole('listbox', { name: 'Video models' })
    // One row per visible catalog product plus the Auto row, so adding a model (MiniMax H3, 8 Oct)
    // needs no edit here.
    const products = getVisibleProviderGroups().flatMap((group) => group.products)
    expect(within(models).getAllByRole('option')).toHaveLength(products.length + 1)
    expect(products.length).toBeGreaterThanOrEqual(14)
    const byteplus = within(models).getByRole('group', { name: 'BytePlus' })
    expect(within(byteplus).getAllByRole('option')[0]).toHaveAccessibleName(/Seedance 2\.5/i)
    fireEvent.click(within(models).getByRole('option', { name: /HappyHorse 1\.1/i }))

    expect(onSelect).toHaveBeenCalledWith('happyhorse-1.1-t2v')
  })

  it('does not list T2V/I2V/R2V as separate picker rows', () => {
    render(<ModelTabSelector selectedModel="wan3.0-t2v" onSelect={vi.fn()} />)

    fireEvent.click(screen.getByRole('button', { name: 'Choose video model' }))
    const models = screen.getByRole('listbox', { name: 'Video models' })
    expect(within(models).getByRole('option', { name: /Wan 3\.0.*text, image, or reference/i })).toBeInTheDocument()
    expect(within(models).queryByRole('option', { name: /Wan 3\.0 I2V/i })).not.toBeInTheDocument()
    expect(within(models).queryByRole('option', { name: /Wan 2\.7/i })).not.toBeInTheDocument()
  })

  it('offers Kling variants as individual model choices', () => {
    const onSelect = vi.fn()
    render(<ModelTabSelector selectedModel="kling-3-0" onSelect={onSelect} />)

    fireEvent.click(screen.getByRole('button', { name: 'Choose video model' }))
    fireEvent.click(screen.getByRole('option', { name: /Kling 3\.0 Turbo/i }))

    expect(onSelect).toHaveBeenCalledWith('kling-3-0-turbo')
  })

  it('keeps a hidden historical model displayable without exposing it as a new choice', () => {
    render(<ModelTabSelector selectedModel="seedance-1-5" onSelect={vi.fn()} />)

    expect(screen.getByText(/Historical model — this video model is no longer available/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Choose video model' })).toHaveTextContent('Seedance 1.5')

    fireEvent.click(screen.getByRole('button', { name: 'Choose video model' }))
    expect(screen.queryByRole('option', { name: /Seedance 1\.5/i })).not.toBeInTheDocument()
  })

  it('opens from the keyboard and exposes a viewport-bounded scroll container', () => {
    render(<ModelTabSelector selectedModel="wan3.0-t2v" onSelect={vi.fn()} />)

    fireEvent.keyDown(screen.getByRole('button', { name: 'Choose video model' }), { key: 'ArrowDown' })

    const models = screen.getByRole('listbox', { name: 'Video models' })
    expect(models).toHaveClass('overflow-y-auto')
    expect(models.className).toContain('max-h-')
  })

  it('marks the active product with the editorial accent', () => {
    render(<ModelTabSelector selectedModel="wan3.0-t2v" onSelect={vi.fn()} />)

    fireEvent.click(screen.getByRole('button', { name: 'Choose video model' }))

    const models = screen.getByRole('listbox', { name: 'Video models' })
    expect(within(models).getByRole('option', { name: /Wan 3\.0.*text, image, or reference/i }).querySelector('.bg-primary')).toBeInTheDocument()
    expect(within(models).getByRole('option', { name: /Kling 3\.0 Turbo/i }).querySelector('.bg-primary')).not.toBeInTheDocument()
  })

  it('does not emit when the active product is selected again', () => {
    const onSelect = vi.fn()
    render(<ModelTabSelector selectedModel="wan3.0-t2v" onSelect={onSelect} />)

    fireEvent.click(screen.getByRole('button', { name: 'Choose video model' }))
    fireEvent.click(screen.getByRole('option', { name: /Wan 3\.0.*text, image, or reference/i }))

    expect(onSelect).not.toHaveBeenCalled()
  })

  it('shows each product label and its registry caveat in the menu', () => {
    render(<ModelTabSelector selectedModel="kling-3-0-turbo" onSelect={vi.fn()} />)

    expect(screen.getByRole('button', { name: 'Choose video model' })).toHaveTextContent('Kling 3.0 Turbo')
    fireEvent.click(screen.getByRole('button', { name: 'Choose video model' }))
    expect(screen.getByRole('option', { name: /Kling 3\.0 Turbo.*faster generation/i })).toBeInTheDocument()
  })
})
