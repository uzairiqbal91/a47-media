import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { AudioModeSwitcher } from '../AudioModeSwitcher'

describe('AudioModeSwitcher', () => {
  it('offers exactly two radio choices in a light, full-width menu', async () => {
    const onChange = vi.fn()
    render(<AudioModeSwitcher mode="sound-scene" onChange={onChange} />)
    const trigger = screen.getByRole('button', { name: /sound scene/i })
    expect(trigger).toHaveClass('w-full', 'bg-white', 'rounded-xl')
    await userEvent.click(trigger)
    expect(screen.getAllByRole('menuitemradio')).toHaveLength(2)
    expect(screen.getByRole('menuitemradio', { name: 'Sound Scene' })).toHaveAttribute('aria-checked', 'true')
    await userEvent.click(screen.getByRole('menuitemradio', { name: 'Voiceover' }))
    expect(onChange).toHaveBeenCalledWith('voiceover')
    await waitFor(() => expect(trigger).toHaveFocus())
  })

  it('supports arrow selection, Enter, and Escape with focus restored', async () => {
    const onChange = vi.fn()
    render(<AudioModeSwitcher mode="sound-scene" onChange={onChange} />)
    const trigger = screen.getByRole('button', { name: /sound scene/i })
    trigger.focus()
    await userEvent.keyboard('{ArrowDown}')
    await waitFor(() => expect(screen.getByRole('menuitemradio', { name: 'Sound Scene' })).toHaveFocus())
    await userEvent.keyboard('{ArrowDown}{Enter}')
    expect(onChange).toHaveBeenCalledWith('voiceover')
    await waitFor(() => expect(trigger).toHaveFocus())
    await userEvent.keyboard('{ArrowDown}{Escape}')
    await waitFor(() => expect(trigger).toHaveFocus())
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  })
})
