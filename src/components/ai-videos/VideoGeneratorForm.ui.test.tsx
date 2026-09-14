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

  it('keeps Manual text, first/last frame, and reference modes in the form', async () => {
    const user = userEvent.setup()
    render(<VideoGeneratorForm onSubmit={vi.fn()} isSubmitting={false} availableSlots={2} />)

    expect(screen.getByRole('button', { name: 'Text only' })).toBeInTheDocument()
    expect(screen.queryByLabelText('Upload references')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Text only' }))
    await user.click(screen.getByRole('button', { name: /First & last frame/ }))
    expect(screen.getByLabelText('Upload first frame')).toHaveAttribute('accept', 'image/jpeg,image/png,image/webp')
    expect(screen.getByLabelText('Upload last frame')).toBeInTheDocument()
    expect(screen.getByText('Guide start and end frames. Prompt is optional.')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'First & last frame' }))
    await user.click(screen.getByRole('button', { name: /Reference generation/ }))
    expect(screen.getByLabelText('Upload references')).toBeInTheDocument()
    expect(screen.getByText(/480p–720p/)).toBeInTheDocument()
    expect(screen.queryByLabelText('Upload first frame')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Auto$/ })).not.toBeInTheDocument()
  })

  it('preserves first/last frame retry previews and clears them on mode change', async () => {
    const user = userEvent.setup()
    render(<VideoGeneratorForm onSubmit={vi.fn()} isSubmitting={false} availableSlots={2}
      prefillData={{ model: 'seedance-2-0', prompt: 'A calm scene', options: {
        references: [
          { type: 'image', url: 'https://storage.test/first.png', role: 'first_frame' },
          { type: 'image', url: 'https://storage.test/last.png', role: 'last_frame' },
        ],
      } }}
    />)
    expect(await screen.findByRole('img', { name: 'First frame' })).toHaveAttribute('src', 'https://storage.test/first.png')
    expect(screen.getByRole('img', { name: 'Last frame' })).toHaveAttribute('src', 'https://storage.test/last.png')
    await user.click(screen.getByRole('button', { name: 'Remove first frame' }))
    expect(screen.queryByRole('img', { name: 'First frame' })).not.toBeInTheDocument()
    expect(screen.getByRole('img', { name: 'Last frame' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'First & last frame' }))
    await user.click(screen.getByRole('button', { name: /Reference generation/ }))
    expect(screen.queryByRole('img', { name: 'Last frame' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Remove/ })).not.toBeInTheDocument()
  })
})
