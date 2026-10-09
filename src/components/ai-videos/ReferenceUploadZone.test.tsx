import { describe, expect, it, vi } from 'vitest'
import { render } from '@testing-library/react'
import type { VideoReferenceMetadata } from './VideoReferenceUploader'

let lastValidate: ((meta: VideoReferenceMetadata) => string | undefined) | undefined

vi.mock('./VideoReferenceUploader', () => ({
  VideoReferenceUploader: (props: { validateVideoMetadata?: (meta: VideoReferenceMetadata) => string | undefined }) => {
    lastValidate = props.validateVideoMetadata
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

  it('opens on the only allowed mode when the stored mode is not allowed', () => {
    const { getByText } = renderZone({ mode: 'none', allowedModes: ['reference'] })
    expect(getByText(/Reference generation/)).toBeInTheDocument()
  })
})
