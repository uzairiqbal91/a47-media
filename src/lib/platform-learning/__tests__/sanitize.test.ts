import { describe, expect, it } from 'vitest'
import { sanitizePlatformLearningSignal } from '@/lib/platform-learning/sanitize'
import { PlatformLearningSignalValidationError } from '@/lib/platform-learning/types'

const VALID_SIGNAL = {
  signalType: 'rejection',
  failureSignature: 'weak_hook',
}

describe('sanitizePlatformLearningSignal', () => {
  it('normalizes only the approved craft-level fields', () => {
    const input = {
      signalType: ' Rejection ',
      failureSignature: 'Buried lead: number',
      format: 'LinkedIn Post',
      reasonCodes: ['Weak Hook', 'buried-lead', 'weak hook'],
      abstractedNote: '  Lead with the verified number.  ',
      sourceWorkspaceId: '11111111-1111-4111-8111-111111111111',
      contentOutputId: '22222222-2222-4222-8222-222222222222',
      unrelatedMetadata: 'must not persist',
    }

    expect(sanitizePlatformLearningSignal(input)).toEqual({
      signal_type: 'rejection',
      failure_signature: 'buried_lead_number',
      content_format: 'linkedin_post',
      reason_codes: ['buried_lead', 'weak_hook'],
      abstracted_note: 'Lead with the verified number.',
      source_workspace_id: '11111111-1111-4111-8111-111111111111',
      content_output_id: '22222222-2222-4222-8222-222222222222',
    })
  })

  it.each([
    ['body', 'client copy'],
    ['rawContent', 'client copy'],
    ['rawClientBody', 'client copy'],
    ['houseLens', 'private voice text'],
    ['houseLensText', 'private voice text'],
    ['masterLens', 'private voice text'],
    ['brandKit', { palette: ['#ffffff'] }],
    ['brandKitMaterial', { palette: ['#ffffff'] }],
    ['editorialGuideline', 'private rules'],
    ['editorialGuidelineText', 'private rules'],
    ['prompt', 'private prompt'],
    ['promptText', 'private prompt'],
    ['sourceMaterial', 'licensed source text'],
  ])('rejects the sensitive field %s instead of silently persisting around it', (key, value) => {
    expect(() => sanitizePlatformLearningSignal({ ...VALID_SIGNAL, [key]: value })).toThrow(
      PlatformLearningSignalValidationError,
    )
  })

  it('rejects sensitive fields nested inside unknown metadata', () => {
    expect(() =>
      sanitizePlatformLearningSignal({
        ...VALID_SIGNAL,
        metadata: { event: { brandKit: { fonts: ['Private Sans'] } } },
      }),
    ).toThrow(/sensitive field/i)
  })

  it('rejects invalid provenance UUIDs before persistence', () => {
    expect(() =>
      sanitizePlatformLearningSignal({ ...VALID_SIGNAL, sourceWorkspaceId: 'workspace-1' }),
    ).toThrow(/sourceWorkspaceId must be a UUID/i)
  })

  it('rejects more than ten reason codes instead of silently dropping evidence', () => {
    expect(() =>
      sanitizePlatformLearningSignal({
        ...VALID_SIGNAL,
        reasonCodes: Array.from({ length: 11 }, (_, index) => `reason_${index}`),
      }),
    ).toThrow(/at most 10/i)
  })

  it('rejects an abstracted note longer than the craft-level limit', () => {
    expect(() =>
      sanitizePlatformLearningSignal({ ...VALID_SIGNAL, abstractedNote: 'x'.repeat(241) }),
    ).toThrow(/at most 240/i)
  })
})
