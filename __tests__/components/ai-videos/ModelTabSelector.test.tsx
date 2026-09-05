import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ModelTabSelector } from '@/components/ai-videos/ModelTabSelector'

describe('ModelTabSelector', () => {
  it('lists visible models individually and emits the selected model', () => {
    const onSelect = vi.fn()
    render(<ModelTabSelector selectedModel="wan2.7-t2v" onSelect={onSelect} />)

    fireEvent.click(screen.getByRole('button', { name: 'Choose video model' }))

    const models = screen.getByRole('listbox', { name: 'Video models' })
    expect(within(models).getAllByRole('option')).toHaveLength(15)
    fireEvent.click(within(models).getByRole('option', { name: /HappyHorse 1\.1 T2V/i }))

    expect(onSelect).toHaveBeenCalledWith('happyhorse-1.1-t2v')
  })

  it('offers concrete generation modes as individual model choices', () => {
    const onSelect = vi.fn()
    render(<ModelTabSelector selectedModel="wan2.7-t2v" onSelect={onSelect} />)

    fireEvent.click(screen.getByRole('button', { name: 'Choose video model' }))
    const models = screen.getByRole('listbox', { name: 'Video models' })
    fireEvent.click(within(models).getByRole('option', { name: /Wan 2\.7 I2V.*image to video/i }))

    expect(onSelect).toHaveBeenCalledWith('wan2.7-i2v')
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

    expect(screen.getByText(/Historical model/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Choose video model' })).toHaveTextContent('Seedance 1.5')

    fireEvent.click(screen.getByRole('button', { name: 'Choose video model' }))
    expect(screen.queryByRole('option', { name: /Seedance 1\.5/i })).not.toBeInTheDocument()
  })

  it('opens from the keyboard and exposes a viewport-bounded scroll container', () => {
    render(<ModelTabSelector selectedModel="wan2.7-t2v" onSelect={vi.fn()} />)

    fireEvent.keyDown(screen.getByRole('button', { name: 'Choose video model' }), { key: 'ArrowDown' })

    const models = screen.getByRole('listbox', { name: 'Video models' })
    expect(models).toHaveClass('overflow-y-auto')
    expect(models.className).toContain('max-h-')
  })

  it('marks only the active model with the editorial accent', () => {
    render(<ModelTabSelector selectedModel="wan2.7-t2v" onSelect={vi.fn()} />)

    fireEvent.click(screen.getByRole('button', { name: 'Choose video model' }))

    const models = screen.getByRole('listbox', { name: 'Video models' })
    expect(within(models).getByRole('option', { name: /Wan 2\.7 T2V/i }).querySelector('.bg-primary')).toBeInTheDocument()
    expect(within(models).getByRole('option', { name: /Kling 3\.0 Turbo/i }).querySelector('.bg-primary')).not.toBeInTheDocument()
  })

  it('does not emit when the active model is selected again', () => {
    const onSelect = vi.fn()
    render(<ModelTabSelector selectedModel="wan2.7-t2v" onSelect={onSelect} />)

    fireEvent.click(screen.getByRole('button', { name: 'Choose video model' }))
    fireEvent.click(screen.getByRole('option', { name: /Wan 2\.7 T2V/i }))

    expect(onSelect).not.toHaveBeenCalled()
  })

  it('shows each model label and its registry caveat in the menu', () => {
    render(<ModelTabSelector selectedModel="kling-3-0-turbo" onSelect={vi.fn()} />)

    expect(screen.getByRole('button', { name: 'Choose video model' })).toHaveTextContent('Kling 3.0 Turbo')
    fireEvent.click(screen.getByRole('button', { name: 'Choose video model' }))
    expect(screen.getByRole('option', { name: /Kling 3\.0 Turbo.*faster generation/i })).toBeInTheDocument()
  })
})
