import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { VideoGeneratorForm } from './VideoGeneratorForm'
import { submitAccepted } from '@/lib/dashboard/submit-result'

describe('VideoGeneratorForm settings hierarchy', () => {
  it('does not render camera movement or prompt guide controls beside the prompt', () => {
    render(
      <VideoGeneratorForm
        onSubmit={vi.fn().mockResolvedValue(submitAccepted())}
        isSubmitting={false}
        availableSlots={2}
      />,
    )

    expect(screen.queryByRole('combobox', { name: 'Insert a camera move' })).not.toBeInTheDocument()
    expect(screen.queryByText('Prompt guide ↗')).not.toBeInTheDocument()
  })

  it('keeps primary choices visible and advanced choices collapsed by default', async () => {
    const user = userEvent.setup()
    render(
      <VideoGeneratorForm
        onSubmit={vi.fn().mockResolvedValue(submitAccepted())}
        isSubmitting={false}
        availableSlots={2}
      />,
    )

    expect(screen.getByText('Aspect ratio')).toBeInTheDocument()
    expect(screen.getByText('Duration')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '16:9' })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.queryByText('Resolution')).not.toBeInTheDocument()
    expect(screen.queryByText('Quantity')).not.toBeInTheDocument()
    expect(screen.queryByText('Output sound')).not.toBeInTheDocument()

    const advanced = screen.getByRole('button', { name: 'Advanced settings' })
    expect(advanced).toHaveAttribute('aria-expanded', 'false')

    await user.click(advanced)

    expect(advanced).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText('Resolution')).toBeInTheDocument()
    expect(screen.getByText('Quantity')).toBeInTheDocument()
    expect(screen.getByText('Output sound')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '720p' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Generate 1 video · 5 credits' })).toBeDisabled()
  })

  it('hides quantity when the selected model only supports one video', async () => {
    const user = userEvent.setup()
    render(
      <VideoGeneratorForm
        onSubmit={vi.fn().mockResolvedValue(submitAccepted())}
        isSubmitting={false}
        availableSlots={2}
      />,
    )

    await user.click(screen.getByRole('button', { name: 'Choose video model' }))
    await user.click(screen.getByRole('option', { name: /Kling 3\.0Kling/ }))
    await user.click(screen.getByRole('button', { name: 'Advanced settings' }))

    expect(screen.queryByText('Quantity')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Generate 1 video · 5 credits' })).toBeDisabled()
  })

  it('gives the duration control an accessible name', () => {
    render(
      <VideoGeneratorForm
        onSubmit={vi.fn().mockResolvedValue(submitAccepted())}
        isSubmitting={false}
        availableSlots={2}
      />,
    )

    expect(screen.getByRole('slider', { name: 'Duration' })).toBeInTheDocument()
  })
})
