import { describe, expect, it, vi } from 'vitest'
import { render } from '@testing-library/react'
import type { VideoReferenceMetadata } from './VideoReferenceUploader'
import { seedanceReferenceLimits, type SeedanceReferenceLimits } from '@/lib/ai/ai-video-models'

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
  uploadVideoReferenceFile: vi.fn(),
  REFERENCE_IMAGE_TYPES: ['image/jpeg', 'image/png', 'image/webp'],
  MAX_REFERENCE_IMAGE_BYTES: 10 * 1024 * 1024,
}))

import { ReferenceUploadZone } from './ReferenceUploadZone'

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
