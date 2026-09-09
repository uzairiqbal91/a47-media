import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ImageModelSelector } from './ImageModelSelector'

describe('ImageModelSelector', () => {
  it('shows monochrome provider marks beside the selected model and menu options', () => {
    render(<ImageModelSelector selectedModel="seedream" onSelect={vi.fn()} />)

    const trigger = screen.getByRole('button', { name: 'Choose image model' })
    expect(trigger.querySelector('img')).toHaveAttribute('src', '/provider-marks/byteplus.svg')

    fireEvent.click(trigger)
    const gptRow = screen.getByRole('option', { name: /GPT Image 2/i })
    expect(gptRow.querySelector('img')).toHaveAttribute('src', '/provider-marks/openai.svg')
  })

  it('offers Nano Banana Flash as a Google image model', () => {
    render(<ImageModelSelector selectedModel="seedream" onSelect={vi.fn()} />)

    fireEvent.click(screen.getByRole('button', { name: 'Choose image model' }))

    const flashRow = screen.getByRole('option', { name: /Nano Banana Flash/i })
    expect(flashRow.querySelector('img')).toHaveAttribute('src', '/provider-marks/gemini.svg')
  })

  it('lists Nano Banana Flash immediately before Nano Banana Pro', () => {
    render(<ImageModelSelector selectedModel="seedream" onSelect={vi.fn()} />)

    fireEvent.click(screen.getByRole('button', { name: 'Choose image model' }))

    expect(screen.getAllByRole('option').map(option => option.textContent)).toEqual(expect.arrayContaining([
      expect.stringContaining('Nano Banana Flash'),
      expect.stringContaining('Nano Banana Pro'),
    ]))
    const labels = screen.getAllByRole('option').map(option => option.textContent ?? '')
    expect(labels.findIndex(label => label.includes('Nano Banana Flash'))).toBe(
      labels.findIndex(label => label.includes('Nano Banana Pro')) - 1,
    )
  })

  it('uses the rounded mobile dropdown treatment', () => {
    render(<ImageModelSelector selectedModel="seedream" onSelect={vi.fn()} />)

    const trigger = screen.getByRole('button', { name: 'Choose image model' })
    expect(trigger).toHaveClass('rounded-xl')

    fireEvent.click(trigger)

    expect(screen.getByRole('listbox', { name: 'Image models' })).toHaveClass('rounded-2xl')
  })
})
