import { afterEach, describe, expect, it, vi } from 'vitest'
import type { UploadedReference } from './ReferenceUploadZone'
import {
  lockedRatioForRequest,
  mediaReferencesBlockEnhance,
  requestHasFirstFrame,
  uploadHappyHorseReferenceImage,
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

describe('HappyHorse reference image upload', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('uploads directly to storage through a signed URL', async () => {
    const file = new File(['image'], 'reference.png', { type: 'image/png' })
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ signedUrl: 'https://storage.test/signed', publicUrl: 'https://storage.test/reference.png' }),
      })
      .mockResolvedValueOnce({ ok: true })
    vi.stubGlobal('fetch', fetchMock)

    await expect(uploadHappyHorseReferenceImage(file)).resolves.toBe('https://storage.test/reference.png')
    expect(fetchMock).toHaveBeenNthCalledWith(1, '/api/ai-videos/upload-frame', expect.objectContaining({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'happyhorse-1.1-r2v', fileSize: file.size, contentType: file.type }),
    }))
    expect(fetchMock).toHaveBeenNthCalledWith(2, 'https://storage.test/signed', {
      method: 'PUT', headers: { 'Content-Type': 'image/png' }, body: file,
    })
  })

  it('rejects files above 20 MB before requesting a signed URL', async () => {
    const file = new File([new Uint8Array(20 * 1024 * 1024 + 1)], 'too-large.png', { type: 'image/png' })
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    await expect(uploadHappyHorseReferenceImage(file)).rejects.toThrow('Image must be 20 MB or smaller')
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
