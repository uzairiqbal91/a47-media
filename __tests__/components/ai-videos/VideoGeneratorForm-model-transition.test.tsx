import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { VideoGeneratorForm } from '@/components/ai-videos/VideoGeneratorForm'
// ENG-303 KTD12 — the submit handler answers with a result carrying its refusal
// reason, not a bare boolean. The form still clears only on an acceptance.
import { submitAccepted, submitRefused } from '@/lib/dashboard/submit-result'

// The prompt label is model-dependent ("Describe the motion" on I2V, "Describe your video"
// on T2V), so address the field by its stable id rather than a label that moves.
const promptField = () => document.getElementById('prompt') as HTMLTextAreaElement

function openAdvancedSettings() {
  const trigger = screen.getByRole('button', { name: 'Advanced settings' })
  if (trigger.getAttribute('aria-expanded') !== 'true') fireEvent.click(trigger)
}

function selectModel(name: RegExp) {
  fireEvent.click(screen.getByRole('button', { name: 'Choose video model' }))
  fireEvent.click(within(screen.getByRole('listbox', { name: 'Video models' })).getByRole('option', { name }))
}

function selectGenerationMode(name: 'Text' | 'Image' | 'Reference') {
  fireEvent.click(within(screen.getByRole('group', { name: 'Generation mode' })).getByRole('button', { name }))
}

describe('VideoGeneratorForm model transitions', () => {
  it('clears an incompatible I2V upload when switching to T2V', async () => {
    render(
      <VideoGeneratorForm
        onSubmit={vi.fn()}
        isSubmitting={false}
        availableSlots={1}
        prefillData={{
          model: 'wan3.0-i2v',
          prompt: 'Animate this newsroom portrait',
          options: {
            imgUrl: 'https://example.test/source.png',
            duration: 5,
            resolution: '720P',
            quantity: 1,
          },
        }}
      />,
    )

    expect(await screen.findByRole('img', { name: 'Image 1' })).toHaveAttribute('src', 'https://example.test/source.png')
    openAdvancedSettings()

    selectGenerationMode('Text')

    await waitFor(() => expect(screen.queryByRole('img', { name: 'Image 1' })).not.toBeInTheDocument())
    expect(screen.queryByText('Source image')).not.toBeInTheDocument()
  })

  it('preserves an upload when the active mode is selected again', async () => {
    render(
      <VideoGeneratorForm
        onSubmit={vi.fn()}
        isSubmitting={false}
        availableSlots={1}
        prefillData={{
          model: 'wan2.7-i2v',
          prompt: 'Animate this newsroom portrait',
          options: { imgUrl: 'https://example.test/source.png', duration: 5, resolution: '720P', quantity: 1 },
        }}
      />,
    )

    const image = await screen.findByRole('img', { name: 'Start image' })
    openAdvancedSettings()
    fireEvent.click(screen.getByRole('button', { name: 'Choose video model' }))
    expect(screen.queryByRole('option', { name: /Wan 2\.7/i })).not.toBeInTheDocument()
    fireEvent.keyDown(screen.getByRole('button', { name: 'Choose video model' }), { key: 'Escape' })

    expect(image).toBeInTheDocument()
    expect(screen.getByRole('img', { name: 'Start image' })).toHaveAttribute('src', 'https://example.test/source.png')
  })

  it('keeps configured options when switching mode inside one family', async () => {
    // Switching T2V → I2V inside Wan 3.0 must keep the configured duration/resolution,
    // not silently reset to registry defaults (10s/1080P → 5s/720P).
    render(
      <VideoGeneratorForm
        onSubmit={vi.fn()}
        isSubmitting={false}
        availableSlots={1}
        prefillData={{
          model: 'wan3.0-t2v',
          prompt: 'A newsroom at dawn',
          options: { duration: 10, resolution: '1080P', quantity: 2, ratio: '9:16' },
        }}
      />,
    )

    openAdvancedSettings()
    expect(screen.getByRole('slider')).toHaveValue('10')

    selectGenerationMode('Image')

    await waitFor(() => expect(screen.getByText(/Source image/)).toBeInTheDocument())
    expect(screen.getByRole('slider')).toHaveValue('10')
    expect(screen.getByRole('button', { name: '1080P' })).toHaveClass('border-primary')
  })

  it('drops a carried option the destination model cannot accept', async () => {
    // Carrying must never smuggle an illegal value: wan3.0-r2v caps duration at 10s where t2v
    // allows 15, and declares no quantity option at all.
    render(
      <VideoGeneratorForm
        onSubmit={vi.fn()}
        isSubmitting={false}
        availableSlots={1}
        prefillData={{
          model: 'wan3.0-t2v',
          prompt: 'A newsroom at dawn',
          options: { duration: 15, resolution: '1080P', quantity: 1, ratio: '16:9' },
        }}
      />,
    )

    openAdvancedSettings()
    expect(screen.getByRole('slider')).toHaveValue('15')

    selectGenerationMode('Reference')

    // 15 is out of wan3.0-r2v's 2–10 range, so it falls back to that model's own default (5) —
    // never to a clamped-but-carried value, and never to the illegal 15.
    await waitFor(() => expect(screen.getByRole('slider')).toHaveValue('5'))
    // 1080P is legal on r2v too, so the carry still happened where it was allowed.
    expect(screen.getByRole('button', { name: '1080P' })).toHaveClass('border-primary')
  })

  it('switching family is still a clean reset', async () => {
    render(
      <VideoGeneratorForm
        onSubmit={vi.fn()}
        isSubmitting={false}
        availableSlots={1}
        prefillData={{
          model: 'wan2.7-t2v',
          prompt: 'A newsroom at dawn',
          options: { duration: 10, resolution: '1080P', quantity: 2, ratio: '16:9' },
        }}
      />,
    )

    openAdvancedSettings()
    selectModel(/Kling 3\.0(?! Turbo| Omni).*first\+last/i)

    await waitFor(() => expect(screen.getByRole('button', { name: '720p' })).toHaveClass('border-primary'))
  })

  it('keeps the prompt and uploads when the submit is rejected, and clears them when accepted', async () => {
    // AiVideoStudio returns normally on 402/429/413 and every other !ok response, so an
    // unconditional reset threw away the prompt and every upload — including multi-MB motion
    // references — for a job that never started.
    const onSubmit = vi.fn().mockResolvedValue(submitRefused('Insufficient credits'))
    const { rerender } = render(
      <VideoGeneratorForm
        onSubmit={onSubmit}
        isSubmitting={false}
        availableSlots={1}
        prefillData={{
          model: 'wan2.7-i2v',
          prompt: 'Animate this newsroom portrait',
          options: { imgUrl: 'https://example.test/source.png', duration: 5, resolution: '720P' },
        }}
      />,
    )

    await screen.findByRole('img', { name: 'Start image' })
    fireEvent.click(screen.getByRole('button', { name: /Generate/i }))

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    expect(promptField()).toHaveValue('Animate this newsroom portrait')
    expect(screen.getByRole('img', { name: 'Start image' })).toHaveAttribute('src', 'https://example.test/source.png')

    onSubmit.mockResolvedValue(submitAccepted())
    rerender(
      <VideoGeneratorForm
        onSubmit={onSubmit}
        isSubmitting={false}
        availableSlots={1}
        prefillData={null}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: /Generate/i }))

    await waitFor(() => expect(screen.queryByRole('img', { name: 'Start image' })).not.toBeInTheDocument())
    expect(promptField()).toHaveValue('')
  })

  it('round-trips a Seedance 1.5 style reference through a retry', async () => {
    // handleSubmit strips every media key from `options` and rebuilds from visible state, so a
    // key with no state home is dropped in silence — the retry renders a different subject at
    // full price with nothing on screen to show what changed.
    const onSubmit = vi.fn().mockResolvedValue(submitAccepted())
    render(
      <VideoGeneratorForm
        onSubmit={onSubmit}
        isSubmitting={false}
        availableSlots={1}
        prefillData={{
          model: 'seedance-1-5',
          prompt: 'Same again please',
          options: { referenceImageUrl: 'https://example.test/style.png', duration: 5, resolution: '720p' },
        }}
      />,
    )

    openAdvancedSettings()
    await waitFor(() => expect(screen.getByText(/Historical model/)).toBeInTheDocument())
    fireEvent.click(screen.getByRole('button', { name: /Generate/i }))

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    expect(onSubmit.mock.calls[0][0].options).toMatchObject({
      referenceImageUrl: 'https://example.test/style.png',
    })
  })

  it('clears old retry media before restoring the next Gemini retry', async () => {
    const commonProps = { onSubmit: vi.fn(), isSubmitting: false, availableSlots: 1 }
    const { rerender } = render(
      <VideoGeneratorForm
        {...commonProps}
        prefillData={{
          model: 'gemini-omni-flash',
          prompt: 'Restyle this clip',
          options: { editVideoUrl: 'https://example.test/edit.mp4', ratio: '16:9' },
        }}
      />,
    )

    expect(await screen.findByText('Video to edit', { exact: false })).toBeInTheDocument()
    expect(document.querySelector('video[src="https://example.test/edit.mp4"]')).toBeInTheDocument()

    rerender(
      <VideoGeneratorForm
        {...commonProps}
        prefillData={{
          model: 'gemini-omni-flash',
          prompt: 'Use this image',
          options: { referenceUrls: ['https://example.test/reference.png'], ratio: '16:9' },
        }}
      />,
    )

    expect(await screen.findByRole('img', { name: 'Image 1' })).toHaveAttribute('src', 'https://example.test/reference.png')
    await waitFor(() => expect(document.querySelector('video[src="https://example.test/edit.mp4"]')).not.toBeInTheDocument())
  })
})
