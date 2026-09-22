import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { CameraMoveControl } from './CameraMoveControl'

describe('CameraMoveControl', () => {
  it('keeps shots hidden while Static is selected', () => {
    render(
      <CameraMoveControl mode="static" moveKey={null} onModeChange={vi.fn()} onMoveSelect={vi.fn()} />,
    )

    expect(screen.getByRole('button', { name: 'Static' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.queryByRole('button', { name: 'Slow push-in' })).not.toBeInTheDocument()
    expect(screen.getByText(/safest against motion artifacts/i)).toBeInTheDocument()
  })

  it('shows the vocab shots once Move is on', async () => {
    const onModeChange = vi.fn()
    const onMoveSelect = vi.fn()
    const user = userEvent.setup()
    render(
      <CameraMoveControl mode="move" moveKey={null} onModeChange={onModeChange} onMoveSelect={onMoveSelect} />,
    )

    expect(screen.getByRole('button', { name: 'Orbit clockwise' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Slow push-in' }))
    expect(onMoveSelect).toHaveBeenCalledWith('slow_push_in')
  })
})
