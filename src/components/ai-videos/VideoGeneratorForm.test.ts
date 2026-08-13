import { describe, expect, it } from 'vitest'
import type { UploadedReference } from './ReferenceUploadZone'
import { mediaReferencesBlockEnhance } from './VideoGeneratorForm'

const videoReference: UploadedReference = {
  type: 'video',
  role: 'reference_video',
  url: 'https://example.com/reference.mp4',
  fileName: 'reference.mp4',
}

describe('video prompt enhancement admission', () => {
  it('allows Seedance 2.5 enhancement with an uploaded video reference', () => {
    expect(mediaReferencesBlockEnhance('seedance-2-5', [videoReference])).toBe(false)
  })

  it('keeps video references blocked for Seedance 2.0', () => {
    expect(mediaReferencesBlockEnhance('seedance-2-0', [videoReference])).toBe(true)
  })
})
