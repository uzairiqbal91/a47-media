import { describe, expect, it } from 'vitest'
import { categorizeImageError } from '@/lib/ai/image-error-categories'

describe('categorizeImageError', () => {
  it('gives a safe, actionable explanation for a content-policy rejection', () => {
    const error = categorizeImageError('Seedream API error: InputTextSensitiveContentDetected')

    expect(error).toEqual({
      label: 'Prompt blocked by safety checks',
      suggestion: 'Try rephrasing it and remove restricted or sensitive details.',
    })
  })

  it.each([
    ['HTTP 429 rate limit exceeded', 'Image service is busy', 'Wait a minute and try again, or choose a different model.'],
    ['Generation timed out after 10 minutes', 'Image generation timed out', 'Try again with a simpler prompt or fewer reference images.'],
    ['Reference image download failed', 'Reference image could not be used', 'Re-upload a smaller reference image and try again.'],
    ['The selected model is no longer supported', 'Image model is unavailable', 'Choose a different image model and try again.'],
    ['provider returned an unrecognized error', 'Image generation could not be completed', 'Please try again. If it keeps happening, choose a different model.'],
  ])('explains recoverable provider error %s without exposing it', (providerError, label, suggestion) => {
    expect(categorizeImageError(providerError)).toEqual({ label, suggestion })
  })
})
