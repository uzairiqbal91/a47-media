import { describe, expect, it } from 'vitest'
import { categorizeVideoError } from '@/lib/ai/video-error-categories'

describe('video error model labels', () => {
  it('uses the actual Seedance 2.5 label for face moderation failures', () => {
    const error = categorizeVideoError('Real person faces detected', 'seedance-2-5')

    expect(error.suggestion).toContain('Seedance 2.5 does not allow')
    expect(error.suggestion).not.toContain('Seedance 2.0')
  })

  it('keeps Seedance 2.0 variants model-accurate', () => {
    const error = categorizeVideoError('PrivacyInformation', 'seedance-2-0-fast')

    expect(error.suggestion).toContain('Seedance 2.0 Fast does not allow')
  })

  it('uses neutral wording when the model is unknown', () => {
    const error = categorizeVideoError('face detected', 'legacy-model')

    expect(error.suggestion).toContain('This model does not allow')
  })
})
