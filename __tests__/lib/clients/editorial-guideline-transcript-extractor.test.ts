/**
 * Tests for `src/lib/clients/editorial-guideline-transcript-extractor.ts` (U4).
 *
 * Mock callOpenRouter. We cover:
 *   - happy path: 2 overrides for known fields with valid shapes
 *   - per-field shape check drops mismatches silently (string into a
 *     multi_string_list field)
 *   - unknown field_key drops silently
 *   - NEEDS_TECH-targeted override drops silently
 *   - transcript is wrapped in <transcript>...</transcript> before being
 *     handed to the model
 *   - ai_error: callOpenRouter throws
 *   - parse_error: model returns an object instead of an array
 *   - maxRetries: 1 is requested
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/ai', async () => {
  const actual = await vi.importActual<typeof import('@/lib/ai')>('@/lib/ai')
  return {
    ...actual,
    callOpenRouter: vi.fn(),
  }
})

import { callOpenRouter } from '@/lib/ai'
import { extractFromTranscript } from '@/lib/clients/editorial-guideline-transcript-extractor'
import { EDITORIAL_GUIDELINE_SECTION_SPEC } from '@/lib/clients/editorial-guideline-schema'
import type { EditorialGuidelinePayload } from '@/lib/clients/editorial-guideline-types'

const FAKE_CLIENT = {} as never

/**
 * Minimal payload with the few sections + fields the tests exercise. The
 * extractor only reads `sections[X].fields[Y].marker` for the NEEDS_TECH
 * sticky-guard, so we don't need to fill every field.
 */
const CURRENT_PAYLOAD: EditorialGuidelinePayload = {
  schema_version: 1,
  sections: {
    section_3: {
      fields: {
        'section_3.banned_beats': { value: [], marker: 'NEEDS_INTERVIEW' },
      },
    },
    section_9: {
      fields: {
        'section_9.min_independent_sources': {
          value: null,
          marker: 'NEEDS_INTERVIEW',
        },
        'section_9.correction_policy': {
          value: null,
          marker: 'NEEDS_INTERVIEW',
        },
        // A spec-known field whose STORED marker is NEEDS_TECH. ENG-241 deleted §13, so this is
        // now the only way the guard's `currentMarker === 'NEEDS_TECH'` arm can be reached — and
        // it is a real state: a guideline approved before the reduction can carry that marker.
        'section_9.anonymous_source_policy': {
          value: null,
          marker: 'NEEDS_TECH',
        },
      },
    },
    section_14: {
      fields: {
        'section_9.correction_policy': {
          value: null,
          marker: 'NEEDS_INTERVIEW',
        },
      },
    },
  },
  question_set: null,
  transcript_draft: null,
  last_extraction_at: null,
}

const TRANSCRIPT = 'TRANSCRIPT_SENTINEL — Anjali handles escalations. We publish 8 stories a day.'

beforeEach(() => {
  vi.clearAllMocks()
})

describe('extractFromTranscript (editorial guideline)', () => {
  it('returns ok with two well-shaped overrides on a happy path', async () => {
    const ai = [
      {
        field_key: 'section_9.min_independent_sources',
        proposed_value: 8,
        evidence_snippet: 'We publish 8 stories a day on a normal weekday.',
        confidence: 'high',
      },
      {
        field_key: 'section_9.correction_policy',
        proposed_value: 'Anjali Sharma',
        evidence_snippet: 'Anjali handles escalations.',
        confidence: 'high',
      },
    ]
    vi.mocked(callOpenRouter).mockResolvedValue(JSON.stringify(ai))

    const result = await extractFromTranscript(FAKE_CLIENT, {
      currentPayload: CURRENT_PAYLOAD,
      questionSet: null,
      transcript: TRANSCRIPT,
      sections: EDITORIAL_GUIDELINE_SECTION_SPEC,
    })

    expect(result.status).toBe('ok')
    if (result.status === 'ok') {
      expect(result.overrides).toHaveLength(2)
      const keys = result.overrides.map(o => o.field_key)
      expect(keys).toContain('section_9.min_independent_sources')
      expect(keys).toContain('section_9.correction_policy')
    }
  })

  it('drops a multi_string_list override whose proposed_value is a string', async () => {
    const ai = [
      // multi_string_list field receiving a plain string — shape mismatch.
      {
        field_key: 'section_3.banned_beats',
        proposed_value: 'crypto',
        evidence_snippet: '',
        confidence: 'medium',
      },
      // valid override survives
      {
        field_key: 'section_9.min_independent_sources',
        proposed_value: 8,
        evidence_snippet: '',
        confidence: 'high',
      },
    ]
    vi.mocked(callOpenRouter).mockResolvedValue(JSON.stringify(ai))

    const result = await extractFromTranscript(FAKE_CLIENT, {
      currentPayload: CURRENT_PAYLOAD,
      questionSet: null,
      transcript: TRANSCRIPT,
      sections: EDITORIAL_GUIDELINE_SECTION_SPEC,
    })

    expect(result.status).toBe('ok')
    if (result.status === 'ok') {
      expect(result.overrides).toHaveLength(1)
      expect(result.overrides[0]!.field_key).toBe(
        'section_9.min_independent_sources',
      )
    }
  })

  it('drops overrides whose field_key is not in the spec', async () => {
    const ai = [
      {
        field_key: 'section_99.nonexistent_field',
        proposed_value: 'whatever',
        evidence_snippet: '',
      },
    ]
    vi.mocked(callOpenRouter).mockResolvedValue(JSON.stringify(ai))

    const result = await extractFromTranscript(FAKE_CLIENT, {
      currentPayload: CURRENT_PAYLOAD,
      questionSet: null,
      transcript: TRANSCRIPT,
      sections: EDITORIAL_GUIDELINE_SECTION_SPEC,
    })

    expect(result.status).toBe('ok')
    if (result.status === 'ok') {
      expect(result.overrides).toHaveLength(0)
    }
  })

  it('drops an override whose STORED marker is NEEDS_TECH, even on a spec-known field', async () => {
    // The guard is a disjunction and this is its second arm — the one that survives ENG-241.
    // `section_9.anonymous_source_policy` is a live field with a valid string value; the ONLY
    // reason to drop it is the NEEDS_TECH marker already in the payload. Using a deleted §13 key
    // here would pass for the wrong reason (unknown key), which is what this replaces.
    const ai = [
      {
        field_key: 'section_9.anonymous_source_policy',
        proposed_value: 'Allowed with the editor signing off.',
        evidence_snippet: 'We allow it if the editor signs off.',
        confidence: 'high',
      },
    ]
    vi.mocked(callOpenRouter).mockResolvedValue(JSON.stringify(ai))

    const result = await extractFromTranscript(FAKE_CLIENT, {
      currentPayload: CURRENT_PAYLOAD,
      questionSet: null,
      transcript: TRANSCRIPT,
      sections: EDITORIAL_GUIDELINE_SECTION_SPEC,
    })

    expect(result.status).toBe('ok')
    if (result.status === 'ok') {
      expect(result.overrides).toHaveLength(0)
    }
  })

  it('drops an override on a field the SPEC declares alwaysMarker NEEDS_TECH', async () => {
    // The guard's first arm. No shipped field carries `alwaysMarker` since §13 was deleted, so
    // this injects a spec that does — otherwise the arm is untestable and would rot unnoticed.
    const OFFLINE_SPEC = [
      {
        id: 'section_offline',
        number: '98',
        title: 'Offline-handled',
        kind: 'needs_tech_section' as const,
        fields: [
          {
            key: 'section_offline.credential',
            label: 'CMS credential ID',
            control: 'single_line_text' as const,
            alwaysMarker: 'NEEDS_TECH' as const,
          },
        ],
      },
    ]
    const ai = [
      {
        field_key: 'section_offline.credential',
        proposed_value: 'WordPress',
        evidence_snippet: 'They publish on WordPress.',
        confidence: 'high',
      },
    ]
    vi.mocked(callOpenRouter).mockResolvedValue(JSON.stringify(ai))

    const result = await extractFromTranscript(FAKE_CLIENT, {
      // Marker absent from the payload, so ONLY the alwaysMarker arm can cause the drop.
      currentPayload: {
        schema_version: 1,
        sections: { section_offline: { fields: {} } },
        question_set: null,
        transcript_draft: null,
        last_extraction_at: null,
      },
      questionSet: null,
      transcript: TRANSCRIPT,
      sections: OFFLINE_SPEC,
    })

    expect(result.status).toBe('ok')
    if (result.status === 'ok') {
      expect(result.overrides).toHaveLength(0)
    }
  })

  it('wraps the transcript in <transcript>...</transcript> before calling the AI', async () => {
    vi.mocked(callOpenRouter).mockResolvedValue('[]')

    await extractFromTranscript(FAKE_CLIENT, {
      currentPayload: CURRENT_PAYLOAD,
      questionSet: null,
      transcript: TRANSCRIPT,
      sections: EDITORIAL_GUIDELINE_SECTION_SPEC,
    })

    expect(callOpenRouter).toHaveBeenCalledTimes(1)
    const [, userPrompt, options] = vi.mocked(callOpenRouter).mock.calls[0]
    expect(userPrompt).toContain('<transcript>')
    expect(userPrompt).toContain('</transcript>')
    expect(userPrompt).toContain('TRANSCRIPT_SENTINEL')
    expect(userPrompt).toContain('<current_payload>')
    expect(userPrompt).toContain('<question_set>')
    expect(options).toMatchObject({ maxRetries: 1 })
  })

  it('returns ai_error when callOpenRouter throws', async () => {
    vi.mocked(callOpenRouter).mockRejectedValue(new Error('boom'))

    const result = await extractFromTranscript(FAKE_CLIENT, {
      currentPayload: CURRENT_PAYLOAD,
      questionSet: null,
      transcript: TRANSCRIPT,
      sections: EDITORIAL_GUIDELINE_SECTION_SPEC,
    })

    expect(result).toEqual({ status: 'ai_error', message: 'boom' })
  })

  it('returns parse_error when the AI emits an object instead of an array', async () => {
    vi.mocked(callOpenRouter).mockResolvedValue(
      JSON.stringify({ overrides: [] }),
    )

    const result = await extractFromTranscript(FAKE_CLIENT, {
      currentPayload: CURRENT_PAYLOAD,
      questionSet: null,
      transcript: TRANSCRIPT,
      sections: EDITORIAL_GUIDELINE_SECTION_SPEC,
    })

    expect(result.status).toBe('parse_error')
  })

  it('returns an empty override list when the AI emits an empty array', async () => {
    vi.mocked(callOpenRouter).mockResolvedValue('[]')

    const result = await extractFromTranscript(FAKE_CLIENT, {
      currentPayload: CURRENT_PAYLOAD,
      questionSet: null,
      transcript: '',
      sections: EDITORIAL_GUIDELINE_SECTION_SPEC,
    })

    expect(result.status).toBe('ok')
    if (result.status === 'ok') {
      expect(result.overrides).toHaveLength(0)
    }
  })
})
