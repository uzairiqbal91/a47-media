import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { ImageModelSelector } from './ImageModelSelector'

describe('ImageModelSelector', () => {
  it('uses the rounded mobile dropdown treatment', async () => {
    const user = userEvent.setup()
    render(<ImageModelSelector selectedModel="seedream" onSelect={vi.fn()} />)

    const trigger = screen.getByRole('button', { name: 'Choose image model' })
    expect(trigger).toHaveClass('rounded-xl')

    await user.click(trigger)

    expect(screen.getByRole('listbox', { name: 'Image models' })).toHaveClass('rounded-2xl')
  })
})
