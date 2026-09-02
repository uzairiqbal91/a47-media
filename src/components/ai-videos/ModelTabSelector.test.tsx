import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ModelTabSelector } from './ModelTabSelector'

describe('ModelTabSelector', () => {
  it('marks the Seedance 2.5 version as hot', () => {
    render(<ModelTabSelector selectedModel="seedance-2-5" onSelect={vi.fn()} />)

    expect(screen.getByText('HOT')).toBeInTheDocument()
  })

  it('shows provider marks in the selected family and family menu', () => {
    render(<ModelTabSelector selectedModel="seedance-2-5" onSelect={vi.fn()} />)

    const trigger = screen.getByRole('button', { name: 'Choose video model family' })
    expect(trigger.querySelector('img')).toHaveAttribute('src', '/provider-marks/byteplus.svg')

    fireEvent.click(trigger)
    const klingRow = screen.getByRole('option', { name: /Kling/i })
    expect(klingRow.querySelector('img')).toHaveAttribute('src', '/provider-marks/kling.svg')
  })
})
