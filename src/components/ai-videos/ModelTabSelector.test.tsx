import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ModelTabSelector } from './ModelTabSelector'

describe('ModelTabSelector', () => {
  it('shows the selected product and provider in the trigger', () => {
    render(<ModelTabSelector selectedModel="seedance-2-5" onSelect={vi.fn()} />)

    expect(screen.getByRole('button', { name: 'Choose video model' })).toHaveTextContent('Seedance 2.5')
    expect(screen.getByRole('button', { name: 'Choose video model' })).toHaveTextContent('BytePlus')
  })

  it('groups products by provider and lists collapsed Wan once', () => {
    render(<ModelTabSelector selectedModel="seedance-2-5" onSelect={vi.fn()} />)

    const trigger = screen.getByRole('button', { name: 'Choose video model' })
    expect(trigger.querySelector('img')).toHaveAttribute('src', '/provider-marks/byteplus.svg')

    fireEvent.click(trigger)
    const menu = screen.getByRole('listbox', { name: 'Video models' })
    expect(within(menu).getByRole('group', { name: 'BytePlus' })).toBeInTheDocument()
    expect(within(menu).getByRole('group', { name: 'Google' })).toBeInTheDocument()
    expect(within(menu).getByRole('group', { name: 'DashScope' })).toBeInTheDocument()
    expect(within(menu).getByRole('group', { name: 'Kling' })).toBeInTheDocument()
    const byteplus = within(menu).getByRole('group', { name: 'BytePlus' })
    const byteplusOptions = within(byteplus).getAllByRole('option')
    expect(byteplusOptions[0]).toHaveAccessibleName(/Seedance 2\.5/i)
    expect(byteplusOptions[1]).toHaveAccessibleName(/Seedance 2\.5 Flash/i)
    expect(byteplusOptions[2]).toHaveAccessibleName(/Seedance 2\.0/i)
    expect(screen.queryByRole('option', { name: /Seedance 2\.0 Fast/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('option', { name: /Seedance 2\.0 Mini/i })).not.toBeInTheDocument()
    expect(screen.getByRole('option', { name: /Wan 3\.0.*text, image, or reference/i })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: /Wan 3\.0 I2V/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('option', { name: /Wan 2\.7/i })).not.toBeInTheDocument()
    expect(screen.getAllByRole('option')).toHaveLength(18)
    expect(within(menu).getByRole('group', { name: 'MiniMax' })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: /MiniMax H3 Max/i })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: /MiniMax H3 Reference/i })).toBeInTheDocument()
  })

  it('selects the product default and closes the menu', () => {
    const onSelect = vi.fn()
    render(<ModelTabSelector selectedModel="seedance-2-5" onSelect={onSelect} />)

    fireEvent.click(screen.getByRole('button', { name: 'Choose video model' }))
    fireEvent.click(screen.getByRole('option', { name: /Wan 3\.0.*text, image, or reference/i }))

    expect(onSelect).toHaveBeenCalledWith('wan3.0-t2v')
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
  })

  it('carries Image mode when switching Wan version', () => {
    const onSelect = vi.fn()
    render(<ModelTabSelector selectedModel="wan2.7-i2v" onSelect={onSelect} />)

    fireEvent.click(screen.getByRole('button', { name: 'Choose video model' }))
    fireEvent.click(screen.getByRole('option', { name: /Wan 3\.0.*text, image, or reference/i }))

    expect(onSelect).toHaveBeenCalledWith('wan3.0-i2v')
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

    expect(screen.getByText(/Historical model — this video model is no longer available/i)).toBeInTheDocument()
  })

  it('shows provider marks without repeating the provider chip on each row', () => {
    render(<ModelTabSelector selectedModel="seedance-2-5" onSelect={vi.fn()} />)

    const trigger = screen.getByRole('button', { name: 'Choose video model' })
    expect(trigger.querySelector('img')).toHaveAttribute('src', '/provider-marks/byteplus.svg')

    fireEvent.click(trigger)
    const menu = screen.getByRole('listbox', { name: 'Video models' })
    const klingRow = screen.getByRole('option', { name: /Kling 3\.0 Omni/i })
    expect(klingRow.querySelector('img')).toHaveAttribute('src', '/provider-marks/kling.svg')
    expect(klingRow).not.toHaveTextContent(/^Kling 3\.0 OmniKling/)

    const genjutsu = within(menu).getByRole('group', { name: 'Genjutsu' })
    expect(genjutsu.querySelector('img')).toHaveAttribute('src', '/provider-marks/higgsfield.svg')
    expect(within(genjutsu).getAllByRole('option', { name: /Motion transfer/i })[0].querySelector('img')).toHaveAttribute('src', '/provider-marks/higgsfield.svg')
  })

  it('hides the vendor on the closed row when the new panel asks', () => {
    render(<ModelTabSelector selectedModel="seedance-2-5" onSelect={vi.fn()} hideProvider />)

    const trigger = screen.getByRole('button', { name: 'Choose video model' })
    expect(trigger).toHaveTextContent('Seedance 2.5')
    expect(trigger).not.toHaveTextContent('BytePlus')
    expect(trigger.querySelector('img')).not.toBeInTheDocument()
  })
})
