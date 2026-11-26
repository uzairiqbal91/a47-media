import { describe, expect, it, vi } from 'vitest'
import { useState } from 'react'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { VideoReferenceMetadata } from './VideoReferenceUploader'
import { seedanceReferenceLimits, WAN3_REFERENCE_LIMITS, type SeedanceReferenceLimits } from '@/lib/ai/ai-video-models'

let lastValidate: ((meta: VideoReferenceMetadata) => string | undefined) | undefined
let lastLimits: SeedanceReferenceLimits | undefined
let lastHint: string | undefined

vi.mock('./VideoReferenceUploader', () => ({
  VideoReferenceUploader: (props: { validateVideoMetadata?: (meta: VideoReferenceMetadata) => string | undefined; limits?: SeedanceReferenceLimits; formatHint?: string }) => {
    lastValidate = props.validateVideoMetadata
    lastLimits = props.limits
    lastHint = props.formatHint
    return <div data-testid="uploader" />
  },
  uploadVideoReferenceFile: vi.fn(async (file: File) => ({ url: `https://storage.test/${file.name}` })),
  ReferenceImagePreview: ({ alt }: { alt: string }) => <img alt={alt} />,
  REFERENCE_IMAGE_TYPES: ['image/jpeg', 'image/png', 'image/webp'],
  REFERENCE_IMAGE_ACCEPT: 'image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif',
  MAX_REFERENCE_IMAGE_BYTES: 10 * 1024 * 1024,
}))

const imageSizes: Record<string, { width: number; height: number }> = {
  'wide.jpg': { width: 1280, height: 720 },
  'wide-too.jpg': { width: 1920, height: 1080 },
  'tall.jpg': { width: 720, height: 1280 },
}
vi.mock('./video-form/image-constants', () => ({
  validateImageDimensions: vi.fn(async (file: File) => file.name === 'tiny.jpg'
    ? { valid: false, error: 'Image too small (100×100). Minimum 300×300 pixels required.' }
    : { valid: true, ...imageSizes[file.name] }),
}))

import { ReferenceUploadZone, type UploadedReference } from './ReferenceUploadZone'
import { uploadVideoReferenceFile } from './VideoReferenceUploader'

const clip480p = { width: 832, height: 480, duration: 3 } as VideoReferenceMetadata

function renderZone(props: Partial<React.ComponentProps<typeof ReferenceUploadZone>>) {
  return render(
    <ReferenceUploadZone references={[]} onChange={() => {}} mode="reference" onModeChange={() => {}} {...props} />,
  )
}

describe('ReferenceUploadZone reference video limits', () => {
  it('keeps the Seedance pixel floor by default, so a 480p clip is refused', () => {
    renderZone({})
    expect(lastValidate?.(clip480p)).toMatch(/resolution too low/i)
  })

  it('accepts a 480p clip for H3, which only needs 2-15 seconds', () => {
    renderZone({ videoLimits: 'duration' })
    expect(lastValidate?.(clip480p)).toBeUndefined()
    expect(lastValidate?.({ ...clip480p, duration: 1.5 })).toMatch(/too short/i)
    expect(lastValidate?.({ ...clip480p, duration: 16 })).toMatch(/too long/i)
  })

  describe('per model (ENG-1193)', () => {
    const clip720p = { width: 1280, height: 720, duration: 20 } as VideoReferenceMetadata

    it('accepts a 20 s clip on Seedance 2.5 and caps it at 30 s', () => {
      renderZone({ referenceLimits: seedanceReferenceLimits('seedance-2-5') })
      expect(lastValidate?.(clip720p)).toBeUndefined()
      expect(lastValidate?.({ ...clip720p, duration: 31 })).toBe('Video too long (31.0s). Maximum 30 seconds per reference video.')
      expect(lastLimits).toMatchObject({ maxVideos: 10, maxImages: 30, maxAudio: 10 })
    })

    it('still refuses a 20 s clip on Seedance 2.0, naming 15 s', () => {
      renderZone({ referenceLimits: seedanceReferenceLimits('seedance-2-0') })
      expect(lastValidate?.(clip720p)).toBe('Video too long (20.0s). Maximum 15 seconds per reference video.')
      expect(lastLimits).toMatchObject({ maxVideos: 3, maxTotal: 12 })
    })

    it('shows the model\'s own clip length in the hint', () => {
      renderZone({ referenceLimits: seedanceReferenceLimits('seedance-2-5') })
      expect(lastHint).toContain('2–30s')
      renderZone({ tabs: true, referenceLimits: seedanceReferenceLimits('seedance-2-5') })
      expect(lastHint).toBe('Pictures, video, or audio. Up to 30 pictures, 10 videos, and 10 audio.')
    })
  })

  it('opens on the only allowed mode when the stored mode is not allowed', () => {
    const { getByText } = renderZone({ mode: 'none', allowedModes: ['reference'] })
    expect(getByText(/Reference generation/)).toBeInTheDocument()
  })
})

// ENG-1743: Wan needs a start frame first and crops a last frame of another shape to fit.
describe('ReferenceUploadZone Wan frames', () => {
  function WanFrames() {
    const [references, setReferences] = useState<UploadedReference[]>([])
    return (
      <ReferenceUploadZone references={references} onChange={setReferences} mode="first_last_frame"
        onModeChange={() => {}} frameRules="wan" referenceLimits={WAN3_REFERENCE_LIMITS} tabs />
    )
  }
  const image = (name: string) => new File(['x'], name, { type: 'image/jpeg' })

  it('locks the last frame until a start frame is added', async () => {
    render(<WanFrames />)
    expect(screen.getByText('Add a start frame first')).toBeInTheDocument()
    expect(screen.getByLabelText('Upload last frame')).toBeDisabled()
    await userEvent.upload(screen.getByLabelText('Upload first frame'), image('wide.jpg'))
    expect(await screen.findByRole('img', { name: 'First frame' })).toBeInTheDocument()
    expect(screen.queryByText('Add a start frame first')).not.toBeInTheDocument()
    expect(screen.getByLabelText('Upload last frame')).toBeEnabled()
  })

  it('notes the crop only when the two frames have different shapes', async () => {
    render(<WanFrames />)
    await userEvent.upload(screen.getByLabelText('Upload first frame'), image('wide.jpg'))
    await userEvent.upload(await screen.findByLabelText('Upload last frame'), image('wide-too.jpg'))
    expect(await screen.findByRole('img', { name: 'Last frame' })).toBeInTheDocument()
    expect(screen.queryByText(/last frame will be cropped/)).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Remove last frame' }))
    await userEvent.upload(screen.getByLabelText('Upload last frame'), image('tall.jpg'))
    expect(await screen.findByText("The video follows your start frame's shape. The last frame will be cropped to fit.")).toBeInTheDocument()
  })

  it('removes the last frame with the start frame', async () => {
    render(<WanFrames />)
    await userEvent.upload(screen.getByLabelText('Upload first frame'), image('wide.jpg'))
    await userEvent.upload(await screen.findByLabelText('Upload last frame'), image('tall.jpg'))
    expect(await screen.findByRole('img', { name: 'Last frame' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Remove first frame' }))
    expect(screen.queryByRole('img', { name: 'Last frame' })).not.toBeInTheDocument()
    expect(screen.getByText('Add a start frame first')).toBeInTheDocument()
  })

  it('refuses a picture outside the Wan pixel limits before uploading it', async () => {
    vi.mocked(uploadVideoReferenceFile).mockClear()
    render(<WanFrames />)
    await userEvent.upload(screen.getByLabelText('Upload first frame'), image('tiny.jpg'))
    expect(uploadVideoReferenceFile).not.toHaveBeenCalled()
    expect(screen.queryByRole('img', { name: 'First frame' })).not.toBeInTheDocument()
  })

  it('offers pictures and one clip, without audio, on the References tab', () => {
    renderZone({ tabs: true, referenceLimits: WAN3_REFERENCE_LIMITS, frameRules: 'wan', videoLimits: 'duration' })
    expect(lastHint).toBe('Pictures or video. Up to 5 files, including 1 video of 1–15 seconds.')
    expect(lastValidate?.({ width: 640, height: 360, duration: 1 } as VideoReferenceMetadata)).toBeUndefined()
    expect(lastValidate?.({ width: 640, height: 360, duration: 16 } as VideoReferenceMetadata)).toMatch(/too long/i)
  })
})
