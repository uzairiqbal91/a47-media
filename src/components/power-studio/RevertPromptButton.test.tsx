import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import React from 'react'
import { RevertPromptButton } from './RevertPromptButton'

describe('RevertPromptButton', () => {
  it('renders nothing when promptHistory is empty or undefined', () => {
    const { container: c1 } = render(<RevertPromptButton onRevert={vi.fn()} />)
    expect(c1).toBeEmptyDOMElement()

    const { container: c2 } = render(<RevertPromptButton promptHistory={[]} onRevert={vi.fn()} />)
    expect(c2).toBeEmptyDOMElement()
  })

  it('renders revert button with tooltip preview when history exists', () => {
    const onRevert = vi.fn()
    render(
      <RevertPromptButton
        promptHistory={['A basic cat sitting', 'A cinematic fluffy cat outdoors']}
        onRevert={onRevert}
      />,
    )

    const button = screen.getByRole('button', { name: 'Revert prompt' })
    expect(button).toBeInTheDocument()
    expect(button).toHaveAttribute('title', expect.stringContaining('A cinematic fluffy cat outdoors'))
    expect(button).toHaveTextContent(/Revert \(2\)/)

    fireEvent.click(button)
    expect(onRevert).toHaveBeenCalledTimes(1)
  })
})
