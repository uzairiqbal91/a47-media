import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

const toastMocks = vi.hoisted(() => ({ info: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast: toastMocks }))

import { VideoGeneratorForm } from './VideoGeneratorForm'
import { submitAccepted } from '@/lib/dashboard/submit-result'
import { AI_VIDEO_MODELS, type ModelId } from '@/lib/ai/ai-video-models'

describe('VideoGeneratorForm settings hierarchy', () => {
  it.each(
    (Object.entries(AI_VIDEO_MODELS) as Array<[ModelId, (typeof AI_VIDEO_MODELS)[ModelId]]>)
      .filter(([model, config]) => !('hidden' in config && config.hidden) && !model.startsWith('wan'))
      .map(([model]) => model),
  )('offers prompt enhancement for %s', model => {
    render(<VideoGeneratorForm onSubmit={vi.fn()} isSubmitting={false} availableSlots={2}
      prefillData={{ model, prompt: 'A camera moves through a forest', options: {} }}
    />)

    expect(screen.getByRole('button', { name: /Enhance/ })).toBeInTheDocument()
  })

  it.each(['wan2.7-t2v', 'wan2.7-i2v', 'wan2.7-r2v'] as const)('uses native Prompt Extend instead of Enhance for %s', model => {
    render(<VideoGeneratorForm onSubmit={vi.fn()} isSubmitting={false} availableSlots={2}
      prefillData={{ model, prompt: 'A camera moves through a forest', options: {} }}
    />)

    expect(screen.queryByRole('button', { name: /Enhance/ })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Advanced settings' })).toBeInTheDocument()
  })

  it('rejects a Wan 2.7 start image above the 4 MB upload ceiling before network upload', async () => {
    render(<VideoGeneratorForm onSubmit={vi.fn()} isSubmitting={false} availableSlots={2}
      prefillData={{ model: 'wan2.7-i2v', prompt: 'Animate the portrait', options: {} }}
    />)
    const uploadInput = screen.getAllByLabelText('Upload Start image').find(element => element instanceof HTMLInputElement)
    expect(uploadInput).toBeInstanceOf(HTMLInputElement)

    fireEvent.change(uploadInput!, { target: { files: [new File([new Uint8Array(5 * 1024 * 1024)], 'portrait.png', { type: 'image/png' })] } })

    await waitFor(() => expect(toastMocks.error).toHaveBeenCalledWith('Image is too large. Maximum file size is 4 MB.'))
  })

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
    await user.click(screen.getByRole('option', { name: /Kling 3\.0(?! Turbo| Omni).*first\+last/ }))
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

  it('submits an R2V video with its voice reference', async () => {
    const user = userEvent.setup()
    const onSubmit = vi.fn().mockResolvedValue(submitAccepted())
    render(<VideoGeneratorForm onSubmit={onSubmit} isSubmitting={false} availableSlots={2}
      prefillData={{ model: 'wan2.7-r2v', prompt: 'Video 1 talks', options: {
        media: [{ type: 'reference_video', url: 'https://storage.test/actor.mp4', name: 'actor.mp4', durationSec: 7, reference_voice: 'https://storage.test/actor.wav' }],
      } }}
    />)

    await user.click(await screen.findByRole('button', { name: /Generate 1 video/ }))

    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({
      options: expect.objectContaining({
        media: [expect.objectContaining({ type: 'reference_video', reference_voice: 'https://storage.test/actor.wav' })],
      }),
    }))
  })

  it('caps R2V at ten seconds when it has a video reference', async () => {
    toastMocks.info.mockClear()
    render(<VideoGeneratorForm onSubmit={vi.fn()} isSubmitting={false} availableSlots={2}
      prefillData={{ model: 'wan2.7-r2v', prompt: 'Video 1 talks', options: {
        duration: 15,
        media: [{ type: 'reference_video', url: 'https://storage.test/actor.mp4', name: 'actor.mp4', durationSec: 7 }],
      } }}
    />)

    const duration = await screen.findByRole('slider', { name: 'Duration' })
    expect(duration).toHaveAttribute('max', '10')
    expect(duration).toHaveValue('10')
    expect(toastMocks.info).toHaveBeenCalledWith('Reference video added: duration was reduced to 10 seconds.')
  })

  it('submits a typed Wan I2V start-frame mode with driving audio', async () => {
    const user = userEvent.setup()
    const onSubmit = vi.fn().mockResolvedValue(submitAccepted())
    const media = [
      { type: 'first_frame', url: 'https://storage.test/start.png', name: 'start.png' },
      { type: 'driving_audio', url: 'https://storage.test/line.mp3', name: 'line.mp3', durationSec: 4 },
    ]
    render(<VideoGeneratorForm onSubmit={onSubmit} isSubmitting={false} availableSlots={2}
      prefillData={{ model: 'wan2.7-i2v', prompt: 'The speaker turns to camera', options: { media } }}
    />)

    await user.click(await screen.findByRole('button', { name: /Generate 1 video/ }))

    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({
      options: expect.objectContaining({ media }),
    }))
    expect(screen.queryByText('Custom soundtrack')).not.toBeInTheDocument()
  })

  it('does not submit Wan I2V after its only visual anchor is removed', async () => {
    const user = userEvent.setup()
    const onSubmit = vi.fn().mockResolvedValue(submitAccepted())
    render(<VideoGeneratorForm onSubmit={onSubmit} isSubmitting={false} availableSlots={2}
      prefillData={{ model: 'wan2.7-i2v', prompt: 'The speaker turns to camera', options: {
        media: [
          { type: 'first_frame', url: 'https://storage.test/start.png', name: 'start.png' },
          { type: 'driving_audio', url: 'https://storage.test/line.mp3', name: 'line.mp3', durationSec: 4 },
        ],
      } }}
    />)

    await user.click(await screen.findByRole('button', { name: 'Remove Start image' }))
    const generate = screen.getByRole('button', { name: /Generate 1 video/ })
    expect(generate).toBeDisabled()
    await user.click(generate)
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('clears typed Wan R2V media after an accepted submit', async () => {
    const user = userEvent.setup()
    render(<VideoGeneratorForm onSubmit={vi.fn().mockResolvedValue(submitAccepted())} isSubmitting={false} availableSlots={2}
      prefillData={{ model: 'wan2.7-r2v', prompt: 'Image 1 moves', options: {
        media: [{ type: 'reference_image', url: 'https://storage.test/cat.png', name: 'cat.png' }],
      } }}
    />)

    await user.click(await screen.findByRole('button', { name: /Generate 1 video/ }))

    await waitFor(() => expect(screen.getByText('References (0/5)')).toBeInTheDocument())
  })

  it('uses the Wan R2V prompt example', async () => {
    render(<VideoGeneratorForm onSubmit={vi.fn()} isSubmitting={false} availableSlots={2}
      prefillData={{ model: 'wan2.7-r2v', prompt: '', options: {
        media: [{ type: 'reference_image', url: 'https://storage.test/cat.png', name: 'cat.png' }],
      } }}
    />)

    expect(await screen.findByPlaceholderText('Image 1, the orange cat, walks through a rainy neon street. Slow tracking shot.')).toBeInTheDocument()
  })

  it('keeps hidden Wan 3.0 R2V on its legacy reference branch', async () => {
    const user = userEvent.setup()
    const onSubmit = vi.fn().mockResolvedValue(submitAccepted())
    render(<VideoGeneratorForm onSubmit={onSubmit} isSubmitting={false} availableSlots={2}
      prefillData={{ model: 'wan3.0-r2v', prompt: 'A legacy reference scene', options: {
        media: [{ type: 'image', url: 'https://storage.test/legacy.png', name: 'legacy.png' }],
      } }}
    />)

    expect(await screen.findByRole('img', { name: 'Image 1' })).toHaveAttribute('src', 'https://storage.test/legacy.png')
    expect(screen.queryByRole('region', { name: 'Wan reference to video inputs' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /Generate 1 video/ }))

    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({
      options: expect.objectContaining({
        media: [{ type: 'image', url: 'https://storage.test/legacy.png', name: 'ref_1.jpg' }],
      }),
    }))
  })

  it('shows HappyHorse 1.1 R2V’s current nine-image and 20 MB limits', async () => {
    const media = Array.from({ length: 9 }, (_, index) => ({
      type: 'image',
      url: `https://storage.test/reference-${index + 1}.png`,
      name: `reference-${index + 1}.png`,
    }))
    render(<VideoGeneratorForm onSubmit={vi.fn()} isSubmitting={false} availableSlots={2}
      prefillData={{ model: 'happyhorse-1.1-r2v', prompt: 'The references meet', options: { media } }}
    />)

    expect(await screen.findByText(/Upload 1–9 reference images/)).toBeInTheDocument()
    expect(screen.getByText(/Max 20 MB per image/)).toBeInTheDocument()
    expect(screen.getByText(/\(9\/9\)/)).toBeInTheDocument()
    expect(screen.queryByText('Click or drag images here')).not.toBeInTheDocument()
  })
})
