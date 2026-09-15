import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ModelTabSelector } from './ModelTabSelector'

describe('ModelTabSelector', () => {
  it('shows the selected individual model and provider in the trigger', () => {
    render(<ModelTabSelector selectedModel="seedance-2-5" onSelect={vi.fn()} />)

    expect(screen.getByRole('button', { name: 'Choose video model' })).toHaveTextContent('Seedance 2.5')
    expect(screen.getByRole('button', { name: 'Choose video model' })).toHaveTextContent('BytePlus')
  })

  it('lists each visible model individually with provider and description', () => {
    render(<ModelTabSelector selectedModel="seedance-2-5" onSelect={vi.fn()} />)

    const trigger = screen.getByRole('button', { name: 'Choose video model' })
    expect(trigger.querySelector('img')).toHaveAttribute('src', '/provider-marks/byteplus.svg')

    fireEvent.click(trigger)
    const fastRow = screen.getByRole('option', { name: /Seedance 2\.0 Fast.*BytePlus.*faster generation/i })
    expect(fastRow).toBeInTheDocument()
    expect(screen.getByRole('option', { name: /Kling 3\.0 Omni/i })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: /Wan 3\.0 T2V/i })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: /Wan 2\.7/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('option', { name: /^Kling$/i })).not.toBeInTheDocument()
    expect(screen.getAllByRole('option')).toHaveLength(16)
    expect(fastRow.querySelector('img')).toHaveAttribute('src', '/provider-marks/byteplus.svg')
  })

  it('selects the individual model and closes the menu', () => {
    const onSelect = vi.fn()
    render(<ModelTabSelector selectedModel="seedance-2-5" onSelect={onSelect} />)

    fireEvent.click(screen.getByRole('button', { name: 'Choose video model' }))
    fireEvent.click(screen.getByRole('option', { name: /Wan 3\.0 I2V.*image to video/i }))

    expect(onSelect).toHaveBeenCalledWith('wan3.0-i2v')
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
  })

  it('offers Auto first and reports it as a router selection', () => {
    const onSelect = vi.fn()
    render(<ModelTabSelector selectedModel="seedance-2-5" onSelect={onSelect} />)

    fireEvent.click(screen.getByRole('button', { name: 'Choose video model' }))
    fireEvent.click(screen.getByRole('option', { name: /Auto.*chooses the model and settings/i }))

    expect(onSelect).toHaveBeenCalledWith('auto')
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
  })

  it('hides Auto when the router is unavailable', () => {
    render(<ModelTabSelector selectedModel="seedance-2-5" onSelect={vi.fn()} showAuto={false} />)

    fireEvent.click(screen.getByRole('button', { name: 'Choose video model' }))

    expect(screen.queryByRole('option', { name: /Auto.*chooses the model and settings/i })).not.toBeInTheDocument()
  })

  it('keeps the hot marker on Seedance 2.5', () => {
    render(<ModelTabSelector selectedModel="seedance-2-5" onSelect={vi.fn()} />)

    fireEvent.click(screen.getByRole('button', { name: 'Choose video model' }))
    expect(screen.getByRole('option', { name: /Seedance 2\.5.*HOT/i })).toBeInTheDocument()
  })

  it('shows the historical retry note for a hidden selected model', () => {
    render(<ModelTabSelector selectedModel="seedance-1-5" onSelect={vi.fn()} />)

    expect(screen.getByText('Historical model — available for this retry, but not for new generations.')).toBeInTheDocument()
  })

  it('shows provider marks in the selected model and model menu', () => {
    render(<ModelTabSelector selectedModel="seedance-2-5" onSelect={vi.fn()} />)

    const trigger = screen.getByRole('button', { name: 'Choose video model' })
    expect(trigger.querySelector('img')).toHaveAttribute('src', '/provider-marks/byteplus.svg')

    fireEvent.click(trigger)
    const klingRow = screen.getByRole('option', { name: /Kling 3\.0 Omni/i })
    expect(klingRow.querySelector('img')).toHaveAttribute('src', '/provider-marks/kling.svg')
  })
})
