import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { ImageModelSelector } from './ImageModelSelector'

describe('ImageModelSelector', () => {
  it('offers Auto first and selects it as the recommended default', async () => {
    const user = userEvent.setup()
    const onSelect = vi.fn()
    render(<ImageModelSelector selectedModel="auto" onSelect={onSelect} />)

    expect(screen.getByRole('button', { name: 'Choose image model' })).toHaveTextContent('Auto')
    await user.click(screen.getByRole('button', { name: 'Choose image model' }))

    const options = screen.getAllByRole('option')
    expect(options[0]).toHaveTextContent('Auto')
    expect(options[0]).toHaveTextContent('Chooses the model and settings for you')
    expect(options).toHaveLength(6)
  })

  it('shows monochrome provider marks beside the selected model and menu options', () => {
    render(<ImageModelSelector selectedModel="seedream" onSelect={vi.fn()} />)

    const trigger = screen.getByRole('button', { name: 'Choose image model' })
    expect(trigger.querySelector('img')).toHaveAttribute('src', '/provider-marks/byteplus.svg')

    fireEvent.click(trigger)
    const gptRow = screen.getByRole('option', { name: 'GPT Image 2.5' })
    expect(gptRow.querySelector('img')).toHaveAttribute('src', '/provider-marks/openai.svg')
  })

  it('offers Nano Banana Flash as a Google image model', () => {
    render(<ImageModelSelector selectedModel="seedream" onSelect={vi.fn()} />)

    fireEvent.click(screen.getByRole('button', { name: 'Choose image model' }))

    const flashRow = screen.getByRole('option', { name: /Nano Banana Flash/i })
    expect(flashRow.querySelector('img')).toHaveAttribute('src', '/provider-marks/gemini.svg')
  })

  it('offers one GPT Image 2.5 entry and keeps its selected variant', () => {
    const onSelect = vi.fn()
    render(<ImageModelSelector selectedModel="gpt-image-2.5-sunburst" onSelect={onSelect} />)
    expect(screen.getByRole('button', { name: 'Choose image model' })).toHaveTextContent('GPT Image 2.5')
    fireEvent.click(screen.getByRole('button', { name: 'Choose image model' }))

    const row = screen.getByRole('option', { name: 'GPT Image 2.5' })
    expect(row.querySelector('img')).toHaveAttribute('src', '/provider-marks/openai.svg')
    expect(screen.queryByRole('option', { name: /Flare/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('option', { name: /Sunburst/i })).not.toBeInTheDocument()
    fireEvent.click(row)
    expect(onSelect).toHaveBeenCalledWith('gpt-image-2.5-sunburst')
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

  it('groups models under provider headers and drops the provider text chip', () => {
    render(<ImageModelSelector selectedModel="seedream" onSelect={vi.fn()} />)

    fireEvent.click(screen.getByRole('button', { name: 'Choose image model' }))

    expect(screen.getByRole('group', { name: 'BytePlus' })).toBeInTheDocument()
    expect(screen.getByRole('group', { name: 'OpenAI' })).toBeInTheDocument()
    expect(screen.getByRole('group', { name: 'Google' })).toBeInTheDocument()

    const options = screen.getAllByRole('option')
    expect(options.map(option => option.getAttribute('aria-label'))).toEqual([
      'Auto',
      'Seedream 5.0',
      'Seedream 5.0 Pro',
      'GPT Image 2.5',
      'Nano Banana Flash',
      'Nano Banana Pro',
    ])
    // ENG-1138 — GPT Image 2 is retired; GPT Image 2.5 is the one OpenAI entry.
    expect(screen.queryByRole('option', { name: 'GPT Image 2' })).not.toBeInTheDocument()
    expect(screen.getByRole('option', { name: 'GPT Image 2.5' })).not.toHaveTextContent('OpenAI')
    expect(screen.getByRole('button', { name: 'Choose image model' })).not.toHaveTextContent('BytePlus')
  })
})
