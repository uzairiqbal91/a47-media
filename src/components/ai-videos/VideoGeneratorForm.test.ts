import { describe, expect, it } from 'vitest'
import type { UploadedReference } from './ReferenceUploadZone'
import {
  lockedRatioForRequest,
  mediaReferencesBlockEnhance,
  requestHasFirstFrame,
} from './VideoGeneratorForm'

const videoReference: UploadedReference = {
  type: 'video',
  role: 'reference_video',
  url: 'https://example.com/reference.mp4',
  fileName: 'reference.mp4',
}

const frame = (role: 'first_frame' | 'last_frame'): UploadedReference => ({
  type: 'image',
  role,
  url: `https://example.com/${role}.png`,
  fileName: `${role}.png`,
})

const imageReference: UploadedReference = {
  type: 'image',
  role: 'reference_image',
  url: 'https://example.com/reference.png',
  fileName: 'reference.png',
}

describe('video prompt enhancement admission', () => {
  it('allows Seedance 2.5 enhancement with an uploaded video reference', () => {
    expect(mediaReferencesBlockEnhance('seedance-2-5', [videoReference])).toBe(false)
  })

  it('keeps video references blocked for Seedance 2.0', () => {
    expect(mediaReferencesBlockEnhance('seedance-2-0', [videoReference])).toBe(true)
  })
})

describe('Seedance 2.5 frame-ratio UI', () => {
  it('locks the control once a first frame is uploaded', () => {
    expect(lockedRatioForRequest('seedance-2-5', [frame('first_frame')])).toBe('adaptive')
  })

  it('locks the control for a last-frame-only request', () => {
    // Each slot uploads independently, so last-frame-only is a reachable state.
    expect(lockedRatioForRequest('seedance-2-5', [frame('last_frame')])).toBe('adaptive')
  })

  it('locks the control for a first-and-last-frame request', () => {
    expect(lockedRatioForRequest('seedance-2-5', [frame('first_frame'), frame('last_frame')])).toBe('adaptive')
  })

  it('leaves the chooser alone when the frame mode is selected but nothing is uploaded', () => {
    // The regression this replaced: keying on the picker MODE locked the ratio for a request
    // that carries no frames at all — a plain text-to-video submit the provider never constrains.
    expect(lockedRatioForRequest('seedance-2-5', [])).toBeUndefined()
  })

  it('leaves the chooser alone for multimodal reference generation', () => {
    expect(lockedRatioForRequest('seedance-2-5', [imageReference, videoReference])).toBeUndefined()
  })

  it('does not lock Seedance 2.0, which declares no strict-frame ratio', () => {
    expect(lockedRatioForRequest('seedance-2-0', [frame('first_frame')])).toBeUndefined()
  })
})

describe('locked-ratio caption', () => {
  it('claims a first frame only when one was uploaded', () => {
    expect(requestHasFirstFrame([frame('first_frame'), frame('last_frame')])).toBe(true)
    expect(requestHasFirstFrame([frame('first_frame')])).toBe(true)
    expect(requestHasFirstFrame([frame('last_frame')])).toBe(false)
    expect(requestHasFirstFrame([])).toBe(false)
  })
})
