import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

const toastMocks = vi.hoisted(() => ({ info: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast: toastMocks }))

import { VideoGeneratorForm } from './VideoGeneratorForm'
import { submitAccepted } from '@/lib/dashboard/submit-result'
import { AI_VIDEO_MODELS, SEEDANCE_LAST_FRAME_NEEDS_FIRST_MESSAGE, type ModelId } from '@/lib/ai/ai-video-models'

describe('VideoGeneratorForm settings hierarchy', () => {
  it.each(
    (Object.entries(AI_VIDEO_MODELS) as Array<[ModelId, (typeof AI_VIDEO_MODELS)[ModelId]]>)
      .filter(([model, config]) => !('hidden' in config && config.hidden) && !model.startsWith('wan'))
      .map(([model]) => model),
  )('offers prompt enhancement for %s', model => {
    render(<VideoGeneratorForm onSubmit={vi.fn()} isSubmitting={false} availableSlots={2}
      prefillData={{ model, prompt: 'A camera moves through a forest', options: {} }}
    />)

    expect(screen.getByRole('button', { name: /Enhance/ })).toHaveAccessibleName(/up to \$0\.27/)
  })

  it.each(['wan3.0-t2v', 'wan3.0-i2v', 'wan3.0-r2v'] as const)('uses native Prompt Extend instead of Enhance for %s', model => {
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

  it('does not restore the old camera combobox beside the prompt', () => {
    render(
      <VideoGeneratorForm
        onSubmit={vi.fn().mockResolvedValue(submitAccepted())}
        isSubmitting={false}
        availableSlots={2}
      />,
    )

    expect(screen.queryByRole('combobox', { name: 'Insert a camera move' })).not.toBeInTheDocument()
    expect(screen.queryByText('Prompt guide ↗')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Static' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.queryByRole('button', { name: 'Slow push-in' })).not.toBeInTheDocument()
  })

  it('reveals CAMERA_VOCAB shots when Camera is set to Move', async () => {
    const user = userEvent.setup()
    render(
      <VideoGeneratorForm
        onSubmit={vi.fn().mockResolvedValue(submitAccepted())}
        isSubmitting={false}
        availableSlots={2}
      />,
    )

    await user.click(screen.getByRole('button', { name: 'Move' }))
    expect(screen.getByRole('button', { name: 'Slow push-in' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Orbit clockwise' })).toBeInTheDocument()
  })

  it('writes the chosen shot into the prompt, and replaces it instead of stacking', async () => {
    const user = userEvent.setup()
    render(
      <VideoGeneratorForm
        onSubmit={vi.fn().mockResolvedValue(submitAccepted())}
        isSubmitting={false}
        availableSlots={2}
      />,
    )

    const prompt = screen.getByRole('textbox', { name: 'Describe your video' })
    await user.type(prompt, 'A chef plates a dish.')

    await user.click(screen.getByRole('button', { name: 'Move' }))
    await user.click(screen.getByRole('button', { name: 'Slow push-in' }))
    expect(prompt).toHaveValue(
      'A chef plates a dish. Camera: a slow, almost imperceptible push in toward the subject.',
    )

    await user.click(screen.getByRole('button', { name: 'Orbit clockwise' }))
    expect(prompt).toHaveValue(
      'A chef plates a dish. Camera: orbit clockwise around the subject.',
    )
    expect((prompt as HTMLTextAreaElement).value.match(/Camera:/g)).toHaveLength(1)

    await user.click(screen.getByRole('button', { name: 'Static' }))
    expect(prompt).toHaveValue(
      'A chef plates a dish. Camera: static locked-off shot, no camera movement.',
    )
  })

  it('names uploaded first and last frames in the camera rewrite', async () => {
    const user = userEvent.setup()
    const onSubmit = vi.fn().mockResolvedValue(submitAccepted())
    render(
      <VideoGeneratorForm
        onSubmit={onSubmit}
        isSubmitting={false}
        availableSlots={2}
        prefillData={{
          model: 'seedance-2-5',
          prompt: 'A chef plates a dish.',
          options: {
            references: [
              { type: 'image', url: 'https://storage.test/first.png', role: 'first_frame' },
              { type: 'image', url: 'https://storage.test/last.png', role: 'last_frame' },
            ],
          },
        }}
      />,
    )

    const prompt = await screen.findByRole('textbox', { name: 'Describe the motion' })
    await user.click(screen.getByRole('button', { name: 'Move' }))
    await user.click(screen.getByRole('button', { name: 'Orbit clockwise' }))
    const mapped =
      'A chef plates a dish. Assets: @Image 1 as the first frame; @Image 2 as the last frame. Camera: orbit clockwise around the subject.'
    expect(prompt).toHaveValue(mapped)

    await user.click(screen.getByRole('button', { name: /Generate 1 video/ }))
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ prompt: mapped }))
  })

  it('keeps freehand Camera text on Generate when the Camera control was never touched', async () => {
    const user = userEvent.setup()
    const onSubmit = vi.fn().mockResolvedValue(submitAccepted())
    const freehand = 'A chef plates a dish. Camera: orbit clockwise around the subject.'
    render(
      <VideoGeneratorForm
        onSubmit={onSubmit}
        isSubmitting={false}
        availableSlots={2}
        prefillData={{ model: 'seedance-2-5', prompt: freehand, options: {} }}
      />,
    )

    expect(screen.getByRole('button', { name: 'Static' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('textbox', { name: 'Describe your video' })).toHaveValue(freehand)

    await user.click(screen.getByRole('button', { name: /Generate 1 video/ }))
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ prompt: freehand }))
    expect(onSubmit.mock.calls[0]?.[0]?.prompt).not.toMatch(/static locked-off/i)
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
    const resolution = screen.getByText('Resolution').parentElement!
    expect(within(resolution).getByRole('button', { name: '480p' })).toHaveAttribute('aria-pressed', 'true')
    expect(within(resolution).getByRole('button', { name: '720p' })).toHaveAttribute('aria-pressed', 'false')
    expect(within(resolution).getByRole('button', { name: '1080p' })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByRole('button', { name: 'Generate 1 video · $1.82' })).toBeDisabled()

    await user.click(within(resolution).getByRole('button', { name: '720p' }))
    expect(screen.getByRole('button', { name: 'Generate 1 video · $2.86' })).toBeDisabled()

    await user.click(within(resolution).getByRole('button', { name: '1080p' }))
    expect(screen.getByRole('button', { name: 'Generate 1 video · $9.24' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Choose video model' })).toHaveTextContent('Seedance 2.5')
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
    expect(screen.getByRole('button', { name: 'Generate 1 video · $1.03' })).toBeDisabled()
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

  it('lets Seedance 2.5 pick up to 30 seconds', async () => {
    render(
      <VideoGeneratorForm
        onSubmit={vi.fn().mockResolvedValue(submitAccepted())}
        isSubmitting={false}
        availableSlots={2}
        prefillData={{ model: 'seedance-2-5', prompt: 'A long tracking shot' }}
      />,
    )

    const duration = await screen.findByRole('slider', { name: 'Duration' })
    await waitFor(() => expect(duration).toHaveAttribute('max', '30'))
    expect(duration).toHaveAttribute('min', '4')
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
    expect(screen.getByText(/resized to 720p/)).toBeInTheDocument()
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

  it('submits an R2V video reference', async () => {
    const user = userEvent.setup()
    const onSubmit = vi.fn().mockResolvedValue(submitAccepted())
    render(<VideoGeneratorForm onSubmit={onSubmit} isSubmitting={false} availableSlots={2}
      prefillData={{ model: 'wan3.0-r2v', prompt: 'Video 1 talks', options: {
        media: [{ type: 'reference_video', url: 'https://storage.test/actor.mp4', name: 'actor.mp4', durationSec: 7 }],
      } }}
    />)

    await user.click(await screen.findByRole('button', { name: /Generate 1 video/ }))

    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({
      options: expect.objectContaining({
        media: [expect.objectContaining({ type: 'video', url: 'https://storage.test/actor.mp4' })],
      }),
    }))
  })

  it('caps Wan 3.0 R2V so the reference video and output total 30 seconds', async () => {
    toastMocks.info.mockClear()
    render(<VideoGeneratorForm onSubmit={vi.fn()} isSubmitting={false} availableSlots={2}
      prefillData={{ model: 'wan3.0-r2v', prompt: 'Video 1 talks', options: {
        duration: 30,
        media: [{ type: 'reference_video', url: 'https://storage.test/actor.mp4', name: 'actor.mp4', durationSec: 7 }],
      } }}
    />)

    const duration = await screen.findByRole('slider', { name: 'Duration' })
    expect(duration).toHaveAttribute('max', '23')
    expect(duration).toHaveValue('23')
  })

  it('lets Wan 3.0 R2V run to 30 seconds without a video reference', async () => {
    render(<VideoGeneratorForm onSubmit={vi.fn()} isSubmitting={false} availableSlots={2}
      prefillData={{ model: 'wan3.0-r2v', prompt: 'Image 1 walks', options: { duration: 30 } }}
    />)

    const duration = await screen.findByRole('slider', { name: 'Duration' })
    expect(duration).toHaveAttribute('max', '30')
    expect(duration).toHaveValue('30')
  })

  it('submits Wan I2V with an owned start image', async () => {
    const user = userEvent.setup()
    const onSubmit = vi.fn().mockResolvedValue(submitAccepted())
    render(<VideoGeneratorForm onSubmit={onSubmit} isSubmitting={false} availableSlots={2}
      prefillData={{ model: 'wan3.0-i2v', prompt: 'The speaker turns to camera', options: { imgUrl: 'https://storage.test/start.png' } }}
    />)

    await user.click(await screen.findByRole('button', { name: /Generate 1 video/ }))

    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({
      options: expect.objectContaining({ imgUrl: 'https://storage.test/start.png' }),
    }))
  })

  it('does not submit Wan I2V after its only visual anchor is removed', async () => {
    const user = userEvent.setup()
    const onSubmit = vi.fn().mockResolvedValue(submitAccepted())
    render(<VideoGeneratorForm onSubmit={onSubmit} isSubmitting={false} availableSlots={2}
      prefillData={{ model: 'happyhorse-1.1-i2v', prompt: 'The speaker turns to camera', options: {
        imgUrl: 'https://storage.test/start.png',
      } }}
    />)

    await user.click(await screen.findByRole('button', { name: 'Remove image 1' }))
    const generate = screen.getByRole('button', { name: /Generate 1 video/ })
    expect(generate).toBeDisabled()
    await user.click(generate)
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('clears typed Wan R2V media after an accepted submit', async () => {
    const user = userEvent.setup()
    render(<VideoGeneratorForm onSubmit={vi.fn().mockResolvedValue(submitAccepted())} isSubmitting={false} availableSlots={2}
      prefillData={{ model: 'wan3.0-r2v', prompt: 'Image 1 moves', options: {
        media: [{ type: 'reference_image', url: 'https://storage.test/cat.png', name: 'cat.png' }],
      } }}
    />)

    await user.click(await screen.findByRole('button', { name: /Generate 1 video/ }))

    await waitFor(() => expect(screen.queryByRole('img', { name: 'Image 1' })).not.toBeInTheDocument())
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

  it('sends Follow video when Motion Control was opened without a stored orientation', async () => {
    const user = userEvent.setup()
    const onSubmit = vi.fn().mockResolvedValue(submitAccepted())
    render(<VideoGeneratorForm onSubmit={onSubmit} isSubmitting={false} availableSlots={2}
      prefillData={{
        model: 'kling-3-0-motion',
        prompt: 'Drive this character',
        options: {
          quantity: 1,
          motionImageUrl: 'https://storage.test/appearance.png',
          motionVideoUrl: 'https://storage.test/motion.mp4',
        },
      }}
    />)

    await user.click(await screen.findByRole('button', { name: /Generate 1 video/ }))

    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({
      model: 'kling-3-0-motion',
      options: expect.objectContaining({ characterOrientation: 'video' }),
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

describe('VideoGeneratorForm Fish picture slot', () => {
  function renderNew(props: { model?: ModelId; prompt?: string; options?: Record<string, unknown> } = {}) {
    const onSubmit = vi.fn().mockResolvedValue(submitAccepted())
    render(
      <VideoGeneratorForm
        newDirection
        onSubmit={onSubmit}
        isSubmitting={false}
        availableSlots={2}
        prefillData={props.model ? { model: props.model, prompt: props.prompt ?? 'A quiet street', options: props.options ?? {} } : undefined}
      />,
    )
    return onSubmit
  }

  it('uses Frames and References on Seedance and hides the photo slot', () => {
    renderNew()

    expect(screen.getByText('Model')).toBeInTheDocument()
    const model = screen.getByRole('button', { name: 'Choose video model' })
    expect(model).toHaveTextContent('Seedance 2.5')
    expect(model).not.toHaveTextContent('BytePlus')
    expect(screen.getByRole('radio', { name: 'Frames' })).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByRole('radio', { name: 'References' })).toHaveAttribute('aria-checked', 'false')
    expect(screen.getByText('Start frame')).toBeInTheDocument()
    expect(screen.getByText('Last frame')).toBeInTheDocument()
    expect(screen.getByRole('switch', { name: 'Output sound' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Add a photo' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Text only' })).not.toBeInTheDocument()
    expect(screen.queryByRole('group', { name: 'Generation mode' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Edit video' })).not.toBeInTheDocument()
  })

  it('keeps a Seedance reference retry on the numbered grid', async () => {
    renderNew({
      model: 'seedance-2-0',
      options: {
        references: [{ type: 'image', url: 'https://storage.test/face.png', role: 'reference_image', fileName: 'face.png' }],
      },
    })

    expect(await screen.findByRole('radio', { name: 'References' })).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByText('1 of 12')).toBeInTheDocument()
    expect(screen.getByText('face.png')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Add a photo' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Reference generation' })).not.toBeInTheDocument()
    expect(screen.queryByText('Follows the uploaded frame')).not.toBeInTheDocument()
  })

  it('keeps a Seedance start-and-end retry on both frames', async () => {
    renderNew({
      model: 'seedance-2-5',
      options: {
        references: [
          { type: 'image', url: 'https://storage.test/first.png', role: 'first_frame', fileName: 'first.png' },
          { type: 'image', url: 'https://storage.test/last.png', role: 'last_frame', fileName: 'last.png' },
        ],
      },
    })

    expect(await screen.findByRole('img', { name: 'First frame' })).toBeInTheDocument()
    expect(screen.getByRole('img', { name: 'Last frame' })).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'Frames' })).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByText('Follows the first frame')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Add a photo' })).not.toBeInTheDocument()
  })

  it('sends one Seedance photo as the start frame', async () => {
    const user = userEvent.setup()
    const onSubmit = renderNew({
      model: 'seedance-2-5',
      options: {
        references: [{ type: 'image', url: 'https://storage.test/aurora-serum.jpg', role: 'first_frame', fileName: 'aurora-serum.jpg' }],
      },
    })

    expect(await screen.findByRole('img', { name: 'First frame' })).toBeInTheDocument()
    expect(screen.getByText('aurora-serum.jpg')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Text only' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /^Generate/ }))

    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({
      model: 'seedance-2-5',
      options: expect.objectContaining({
        references: [expect.objectContaining({ role: 'first_frame', url: 'https://storage.test/aurora-serum.jpg', fileName: 'aurora-serum.jpg' })],
      }),
    }))
  })

  it('omits references when Frames is empty and stops a last frame on its own (ENG-1331)', async () => {
    const user = userEvent.setup()
    const onSubmit = renderNew({ model: 'seedance-2-5', prompt: 'A quiet street' })
    expect(await screen.findByDisplayValue('A quiet street')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /^Generate/ }))
    expect(onSubmit.mock.calls[0]?.[0]?.options.references).toBeUndefined()

    cleanup()
    const lastOnly = renderNew({
      model: 'seedance-2-0',
      prompt: 'A quiet street',
      options: {
        ratio: '16:9',
        references: [{ type: 'image', url: 'https://storage.test/end.jpg', role: 'last_frame', fileName: 'end.jpg' }],
      },
    })
    expect(await screen.findByRole('img', { name: 'Last frame' })).toBeInTheDocument()
    expect(screen.queryByText('Follows the uploaded frame')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /^Generate/ }))
    // BytePlus failed every end-picture-only job (12 of 12), so the form stops it before charging.
    expect(toastMocks.error).toHaveBeenCalledWith(SEEDANCE_LAST_FRAME_NEEDS_FIRST_MESSAGE)
    expect(lastOnly).not.toHaveBeenCalled()
  })

  it('clears the other tab when Frames and References switch', async () => {
    const user = userEvent.setup()
    const onSubmit = renderNew({
      model: 'seedance-2-5',
      prompt: 'A quiet street',
      options: {
        references: [{ type: 'image', url: 'https://storage.test/first.png', role: 'first_frame', fileName: 'first.png' }],
      },
    })

    expect(await screen.findByRole('img', { name: 'First frame' })).toBeInTheDocument()
    await user.click(screen.getByRole('radio', { name: 'References' }))
    expect(screen.queryByRole('img', { name: 'First frame' })).not.toBeInTheDocument()
    expect(screen.getByText('0 of 50')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /^Generate/ }))
    expect(onSubmit.mock.calls[0]?.[0]?.options.references).toBeUndefined()
  })

  it('hides Text / Image / Reference on Wan and HappyHorse and animates one photo', async () => {
    const user = userEvent.setup()
    const onSubmit = renderNew({
      model: 'wan3.0-i2v',
      options: { imgUrl: 'https://storage.test/street.jpg' },
    })

    expect(await screen.findByRole('img', { name: 'street.jpg' })).toBeInTheDocument()
    expect(screen.queryByRole('group', { name: 'Generation mode' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Text' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /^Generate/ }))
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({
      model: 'wan3.0-i2v',
      options: expect.objectContaining({ imgUrl: 'https://storage.test/street.jpg' }),
    }))

    cleanup()
    renderNew({ model: 'happyhorse-1.1-t2v' })
    expect(await screen.findByRole('button', { name: 'Choose video model' })).toHaveTextContent('HappyHorse 1.1')
    expect(screen.getByRole('button', { name: 'Add a photo' })).toBeInTheDocument()
    expect(screen.queryByRole('group', { name: 'Generation mode' })).not.toBeInTheDocument()
  })

  it('returns Wan to a prompt video when the photo is removed', async () => {
    const user = userEvent.setup()
    const onSubmit = renderNew({
      model: 'wan3.0-i2v',
      options: { imgUrl: 'https://storage.test/street.jpg' },
    })

    await user.click(await screen.findByRole('button', { name: 'Remove photo' }))
    await user.click(screen.getByRole('button', { name: /^Generate/ }))

    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ model: 'wan3.0-t2v' }))
    expect(onSubmit.mock.calls[0]?.[0]?.options.imgUrl).toBeUndefined()
  })

  // ENG-1729: Fish's panel has no mode switch, so "Add a video" is the way into Wan 3.0 Reference.
  function stubReferenceClip(durationSec: number) {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => url === '/api/v1/ai-videos/upload-video'
      ? new Response(JSON.stringify({ signedUrl: 'https://storage.test/signed', publicUrl: 'https://storage.test/clip.mp4' }))
      : new Response('')))
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:clip', revokeObjectURL: () => {} }))
    const createElement = document.createElement.bind(document)
    vi.spyOn(document, 'createElement').mockImplementation((tagName, options) => {
      const element = createElement(tagName, options)
      if (tagName === 'video') {
        Object.defineProperties(element, {
          duration: { get: () => durationSec },
          src: { set: () => queueMicrotask(() => element.dispatchEvent(new Event('loadedmetadata'))) },
        })
      }
      return element
    })
  }

  it('adds a reference video to Wan 3.0 and keeps the photo as a reference image', async () => {
    stubReferenceClip(6)
    const user = userEvent.setup()
    const onSubmit = renderNew({
      model: 'wan3.0-i2v',
      options: { imgUrl: 'https://storage.test/street.jpg' },
    })

    expect(await screen.findByRole('button', { name: 'Add a video' })).toBeInTheDocument()
    await user.upload(screen.getByLabelText('Video file'), new File(['clip'], 'clip.mp4', { type: 'video/mp4' }))

    expect(await screen.findByRole('button', { name: /Remove video \(6\.0s\)/ })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /^Generate/ }))
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({
      model: 'wan3.0-r2v',
      options: expect.objectContaining({
        media: [
          { type: 'image', url: 'https://storage.test/street.jpg', name: 'ref_1.jpg' },
          { type: 'video', url: 'https://storage.test/clip.mp4', name: 'reference.mp4', durationSec: 6 },
        ],
      }),
    }))
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('returns Wan 3.0 to a prompt video when the only reference video is removed', async () => {
    stubReferenceClip(4)
    const user = userEvent.setup()
    const onSubmit = renderNew({ model: 'wan3.0-t2v' })

    await user.upload(await screen.findByLabelText('Video file'), new File(['clip'], 'clip.mp4', { type: 'video/mp4' }))
    await user.click(await screen.findByRole('button', { name: /Remove video/ }))

    expect(await screen.findByRole('button', { name: 'Add a photo' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /^Generate/ }))
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ model: 'wan3.0-t2v' }))
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('sends a Kling Turbo start photo and does not send one from the old form', async () => {
    const user = userEvent.setup()
    const onSubmit = renderNew({
      model: 'kling-3-0-turbo',
      options: { firstFrameUrl: 'https://storage.test/start.jpg' },
    })

    expect(await screen.findByRole('img', { name: 'start.jpg' })).toBeInTheDocument()
    expect(screen.queryByText(/Frame guides/)).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /^Generate/ }))
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({
      model: 'kling-3-0-turbo',
      options: expect.objectContaining({ firstFrameUrl: 'https://storage.test/start.jpg' }),
    }))
    expect(onSubmit.mock.calls[0]?.[0]?.options.lastFrameUrl).toBeUndefined()

    cleanup()
    const oldSubmit = vi.fn().mockResolvedValue(submitAccepted())
    render(
      <VideoGeneratorForm
        onSubmit={oldSubmit}
        isSubmitting={false}
        availableSlots={2}
        prefillData={{ model: 'kling-3-0-turbo', prompt: 'A quiet street', options: { firstFrameUrl: 'https://storage.test/start.jpg' } }}
      />,
    )
    expect(await screen.findByDisplayValue('A quiet street')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /Generate 1 video/ }))
    expect(oldSubmit.mock.calls[0]?.[0]?.options.firstFrameUrl).toBeUndefined()
  })

  it('leaves Kling Motion, Kling Omni, and an Omni edit on their own controls', async () => {
    const { unmount } = render(
      <VideoGeneratorForm newDirection onSubmit={vi.fn()} isSubmitting={false} availableSlots={2}
        prefillData={{ model: 'kling-3-0-motion', prompt: 'A quiet street', options: {} }}
      />,
    )
    expect(await screen.findByText(/Motion video/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Add a photo' })).not.toBeInTheDocument()
    unmount()

    render(
      <VideoGeneratorForm newDirection onSubmit={vi.fn()} isSubmitting={false} availableSlots={2}
        prefillData={{ model: 'kling-3-0-omni', prompt: 'A quiet street', options: {} }}
      />,
    )
    expect(await screen.findByText(/Reference images/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Add a photo' })).not.toBeInTheDocument()
  })

  it('keeps an Omni edit retry on the video, not the photo slot', async () => {
    renderNew({
      model: 'gemini-omni-flash',
      options: { editVideoUrl: 'https://storage.test/clip.mp4' },
    })

    expect(await screen.findByText(/Video to edit/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Add a photo' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Edit video' })).not.toBeInTheDocument()
  })
})
