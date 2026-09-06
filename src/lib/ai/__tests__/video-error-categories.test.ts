import { describe, expect, it } from 'vitest'
import { categorizeVideoError } from '@/lib/ai/video-error-categories'

describe('video error model labels', () => {
  it('explains provider audio copyright rejections without exposing the request id', () => {
    const error = categorizeVideoError(
      'The request failed because the output audio may be related to copyright restrictions. Request id: secret-provider-id',
      'seedance-2-0',
    )

    expect(error).toEqual({
      label: 'Generated audio was rejected',
      suggestion: 'The provider flagged the generated audio for possible copyright restrictions. Try again with audio disabled.',
    })
    expect(`${error.label} ${error.suggestion}`).not.toContain('secret-provider-id')
  })

  it('keeps an unknown failure actionable after the failed card is removed', () => {
    const error = categorizeVideoError('Unexpected provider failure', 'seedance-2-0')

    expect(error).toEqual({
      label: 'Generation failed',
      suggestion: 'Try again with a different prompt or model.',
    })
  })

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

  it('explains provider copyright and brand rejections', () => {
    const error = categorizeVideoError(
      'Your prompt may reference copyrighted characters or brands. Please rephrase without IP references.',
      'wan3.0-t2v',
    )

    expect(error.label).toBe('Copyrighted character or brand detected')
    expect(error.suggestion).toContain('Remove copyrighted character names')
    expect(error.suggestion).toContain('describe the original look')
  })
})
