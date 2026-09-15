import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useState } from 'react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { WanI2vInputSection } from './WanI2vInputSection'
import { WanR2vInputSection } from './WanR2vInputSection'

const toastMocks = vi.hoisted(() => ({ error: vi.fn() }))
vi.mock('sonner', () => ({ toast: toastMocks }))

const uploads = {
  image: vi.fn(),
  video: vi.fn(),
  audio: vi.fn(),
}

describe('Wan input sections', () => {
  it('explains when a continuation clip has unreadable duration metadata', async () => {
    const missingDurationUploads = { ...uploads, video: vi.fn().mockResolvedValue({ url: 'https://storage.test/clip.mp4', name: 'clip.mp4' }) }
    render(<WanI2vInputSection media={[]} onChange={vi.fn()} uploads={missingDurationUploads} />)

    fireEvent.click(screen.getByRole('button', { name: 'Continue a video' }))
    fireEvent.change(screen.getByLabelText('Video to continue'), { target: { files: [new File(['video'], 'clip.mp4', { type: 'video/mp4' })] } })

    await waitFor(() => expect(toastMocks.error).toHaveBeenCalledWith('Could not read the video duration. Please choose a valid MP4 or MOV file.'))
  })

  it('explains when a reference video has unreadable duration metadata', async () => {
    const missingDurationUploads = { ...uploads, video: vi.fn().mockResolvedValue({ url: 'https://storage.test/clip.mp4', name: 'clip.mp4' }) }
    render(<WanR2vInputSection media={[]} onChange={vi.fn()} uploads={missingDurationUploads} />)

    fireEvent.change(screen.getByLabelText('Add reference video'), { target: { files: [new File(['video'], 'clip.mp4', { type: 'video/mp4' })] } })

    await waitFor(() => expect(toastMocks.error).toHaveBeenCalledWith('Could not read the video duration. Please choose a valid MP4 or MOV file.'))
  })

  it('hides driving audio when continuing a video', async () => {
    const user = userEvent.setup()
    render(<WanI2vInputSection media={[]} onChange={vi.fn()} uploads={uploads} />)

    expect(screen.getByRole('button', { name: 'Animate a start image' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText('Driving audio')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Continue a video' }))

    expect(screen.getByLabelText('Video to continue')).toBeInTheDocument()
    expect(screen.queryByText('Driving audio')).not.toBeInTheDocument()
  })

  it('keeps a manually selected mode after clearing incompatible media', async () => {
    const user = userEvent.setup()
    function Harness() {
      const [media, setMedia] = useState<React.ComponentProps<typeof WanI2vInputSection>['media']>([])
      return <WanI2vInputSection media={media} onChange={setMedia} uploads={uploads} />
    }

    render(<Harness />)
    await user.click(screen.getByRole('button', { name: 'Connect start and end images' }))

    expect(screen.getByRole('button', { name: 'Connect start and end images' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getAllByLabelText('Upload End image')).not.toHaveLength(0)
  })

  it('syncs to a restored continuation clip without clearing its external media', async () => {
    const onChange = vi.fn()
    const restoredMedia = [{ type: 'first_clip', url: 'https://storage.test/clip.mp4', name: 'clip.mp4', durationSec: 4 }] as const
    const { rerender } = render(<WanI2vInputSection media={[]} onChange={onChange} uploads={uploads} />)

    rerender(<WanI2vInputSection media={[...restoredMedia]} onChange={onChange} uploads={uploads} />)

    await waitFor(() => expect(screen.getByLabelText('Video to continue')).toBeInTheDocument())
    expect(screen.queryByText('Driving audio')).not.toBeInTheDocument()
    expect(onChange).not.toHaveBeenCalled()
  })

  it('labels R2V entries as references and permits one attached voice', () => {
    render(<WanR2vInputSection media={[
      { type: 'reference_image', url: 'https://storage.test/person.png', name: 'person.png' },
    ]} onChange={vi.fn()} uploads={uploads} />)

    expect(screen.getByText('References (1/5)')).toBeInTheDocument()
    expect(screen.getByText(/people, objects, animals, or scenes/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add voice reference to person.png' })).toBeInTheDocument()
  })

  it('makes the voice-reference dependency visible before any visual reference is added', () => {
    render(<WanR2vInputSection media={[]} onChange={vi.fn()} uploads={uploads} />)

    expect(screen.getByRole('button', { name: 'Add voice reference' })).toBeDisabled()
    expect(screen.getByText(/add an image or video reference before attaching/i)).toBeInTheDocument()
  })

  it('keeps both concurrently completed visual uploads in completion order', async () => {
    let resolveImage!: (value: { url: string; name: string }) => void
    let resolveVideo!: (value: { url: string; name: string; durationSec: number }) => void
    const concurrentUploads = {
      image: vi.fn(() => new Promise<{ url: string; name: string }>(resolve => { resolveImage = resolve })),
      video: vi.fn(() => new Promise<{ url: string; name: string; durationSec: number }>(resolve => { resolveVideo = resolve })),
      audio: vi.fn(),
    }

    function Harness() {
      const [media, setMedia] = useState<React.ComponentProps<typeof WanR2vInputSection>['media']>([])
      return <>
        <WanR2vInputSection media={media} onChange={setMedia} uploads={concurrentUploads} />
        <output data-testid="media">{JSON.stringify(media)}</output>
      </>
    }

    render(<Harness />)
    fireEvent.change(screen.getByLabelText('Add reference image'), { target: { files: [new File(['image'], 'person.png', { type: 'image/png' })] } })
    fireEvent.change(screen.getByLabelText('Add reference video'), { target: { files: [new File(['video'], 'scene.mp4', { type: 'video/mp4' })] } })

    await act(async () => resolveVideo({ url: 'https://storage.test/scene.mp4', name: 'scene.mp4', durationSec: 4 }))
    await act(async () => resolveImage({ url: 'https://storage.test/person.png', name: 'person.png' }))

    expect(JSON.parse(screen.getByTestId('media').textContent || '[]')).toEqual([
      { type: 'reference_video', url: 'https://storage.test/scene.mp4', name: 'scene.mp4', durationSec: 4 },
      { type: 'reference_image', url: 'https://storage.test/person.png', name: 'person.png' },
    ])
  })

  it('does not append an in-flight visual upload after references reach five', async () => {
    let resolveVideo!: (value: { url: string; name: string; durationSec: number }) => void
    const videoUploads = {
      image: vi.fn(),
      video: vi.fn(() => new Promise<{ url: string; name: string; durationSec: number }>(resolve => { resolveVideo = resolve })),
      audio: vi.fn(),
    }
    const initialMedia = Array.from({ length: 4 }, (_, index) => ({
      type: 'reference_image' as const,
      url: `https://storage.test/${index}.png`,
      name: `${index}.png`,
    }))

    function Harness() {
      const [media, setMedia] = useState<React.ComponentProps<typeof WanR2vInputSection>['media']>(initialMedia)
      return <>
        <WanR2vInputSection media={media} onChange={setMedia} uploads={videoUploads} />
        <button type="button" onClick={() => setMedia(current => [...current, { type: 'reference_image', url: 'https://storage.test/five.png', name: 'five.png' }])}>Add fifth</button>
        <output data-testid="capped-media">{JSON.stringify(media)}</output>
      </>
    }

    render(<Harness />)
    fireEvent.change(screen.getByLabelText('Add reference video'), { target: { files: [new File(['video'], 'clip.mp4', { type: 'video/mp4' })] } })
    await act(async () => screen.getByRole('button', { name: 'Add fifth' }).click())
    await act(async () => resolveVideo({ url: 'https://storage.test/clip.mp4', name: 'clip.mp4', durationSec: 4 }))

    const media = JSON.parse(screen.getByTestId('capped-media').textContent || '[]')
    expect(media).toHaveLength(5)
    expect(media.map((entry: { name: string }) => entry.name)).toContain('five.png')
    expect(media.map((entry: { name: string }) => entry.name)).not.toContain('clip.mp4')
  })
})
