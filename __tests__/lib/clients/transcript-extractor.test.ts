/**
 * Tests for `src/lib/clients/transcript-extractor.ts` (U6).
 *
 * We mock AI + interview-persistence. Key assertions:
 *   - Wraps the transcript in `<transcript>...</transcript>` before sending
 *   - Returns transcript_too_large when the cleaned token estimate exceeds
 *     the cap
 *   - Persists the cleaned transcript on the interview row but does NOT
 *     write captured_answers (the PATCH route does that via merge UI)
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/ai', async () => {
  const actual = await vi.importActual<typeof import('@/lib/ai')>('@/lib/ai')
  return {
    ...actual,
    callOpenRouter: vi.fn(),
  }
})

vi.mock('@/lib/clients/interview-persistence', () => ({
  getCurrentInterview: vi.fn(),
  updateInterview: vi.fn(),
}))

import { callOpenRouter } from '@/lib/ai'
import {
  getCurrentInterview,
  updateInterview,
} from '@/lib/clients/interview-persistence'
import { extractFromTranscript } from '@/lib/clients/transcript-extractor'

const WORKSPACE_ID = '11111111-1111-1111-1111-111111111111'
const INTERVIEW_ID = '22222222-2222-2222-2222-222222222222'

const FAKE_CLIENT = {} as never

const VALID_EXTRACTION_JSON = JSON.stringify({
  answers: {
    brand_voice: 'confident',
    target_audience: 'founders',
    topics_covered: 'pricing',
    tone_style: 'sharp',
    editorial_perspective: 'operator-led',
    content_goals: 'educate',
  },
  additional_notes: 'Sarah was on a tight schedule.',
})

function buildInterviewRow(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id: INTERVIEW_ID,
    client_workspace_id: WORKSPACE_ID,
    am_user_id: null,
    interview_date: null,
    transcript: null,
    interview_question_set: { sections: [] },
    captured_answers: {},
    field_origin_flags: {},
    created_at: '2026-05-11T00:00:00Z',
    updated_at: '2026-05-11T00:00:00Z',
    archived_at: null,
    ...overrides,
  } as never
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('extractFromTranscript', () => {
  it('returns no_interview when no interview row exists', async () => {
    vi.mocked(getCurrentInterview).mockResolvedValue(null)

    const result = await extractFromTranscript(FAKE_CLIENT, {
      workspaceId: WORKSPACE_ID,
      interviewId: INTERVIEW_ID,
      transcript: 'whatever',
    })

    expect(result).toEqual({ status: 'no_interview' })
    expect(callOpenRouter).not.toHaveBeenCalled()
  })

  it('returns no_interview when the interview id does not match', async () => {
    vi.mocked(getCurrentInterview).mockResolvedValue(
      buildInterviewRow({ id: 'different-id' })
    )

    const result = await extractFromTranscript(FAKE_CLIENT, {
      workspaceId: WORKSPACE_ID,
      interviewId: INTERVIEW_ID,
      transcript: 'whatever',
    })

    expect(result).toEqual({ status: 'no_interview' })
  })

  it('returns transcript_too_large for >25K-token cleaned transcript', async () => {
    vi.mocked(getCurrentInterview).mockResolvedValue(buildInterviewRow())
    // ~1M chars → ~250K tokens, well over the 25K cap.
    const huge = 'word '.repeat(200_000)

    const result = await extractFromTranscript(FAKE_CLIENT, {
      workspaceId: WORKSPACE_ID,
      interviewId: INTERVIEW_ID,
      transcript: huge,
    })

    expect(result.status).toBe('transcript_too_large')
    if (result.status === 'transcript_too_large') {
      expect(result.cleanedTokens).toBeGreaterThan(25_000)
    }
    expect(callOpenRouter).not.toHaveBeenCalled()
  })

  it('returns ai_error when callOpenRouter throws', async () => {
    vi.mocked(getCurrentInterview).mockResolvedValue(buildInterviewRow())
    vi.mocked(callOpenRouter).mockRejectedValue(new Error('rate limited'))

    const result = await extractFromTranscript(FAKE_CLIENT, {
      workspaceId: WORKSPACE_ID,
      interviewId: INTERVIEW_ID,
      transcript: 'hello there.',
    })

    expect(result).toEqual({ status: 'ai_error', message: 'rate limited' })
  })

  it('returns parse_error when AI output lacks an answers object', async () => {
    vi.mocked(getCurrentInterview).mockResolvedValue(buildInterviewRow())
    vi.mocked(callOpenRouter).mockResolvedValue('garbage')

    const result = await extractFromTranscript(FAKE_CLIENT, {
      workspaceId: WORKSPACE_ID,
      interviewId: INTERVIEW_ID,
      transcript: 'hello there.',
    })

    expect(result.status).toBe('parse_error')
  })

  it('wraps the cleaned transcript in <transcript>...</transcript>', async () => {
    vi.mocked(getCurrentInterview).mockResolvedValue(buildInterviewRow())
    vi.mocked(callOpenRouter).mockResolvedValue(VALID_EXTRACTION_JSON)

    await extractFromTranscript(FAKE_CLIENT, {
      workspaceId: WORKSPACE_ID,
      interviewId: INTERVIEW_ID,
      transcript: 'John Smith: We focus on founders.',
    })

    const [, userPrompt] = vi.mocked(callOpenRouter).mock.calls[0]
    expect(userPrompt).toContain('<transcript>')
    expect(userPrompt).toContain('</transcript>')
    // The speaker label should be stripped by sanitize before wrap.
    expect(userPrompt).toContain('We focus on founders')
  })

  it('persists the cleaned transcript on the interview row', async () => {
    vi.mocked(getCurrentInterview).mockResolvedValue(buildInterviewRow())
    vi.mocked(callOpenRouter).mockResolvedValue(VALID_EXTRACTION_JSON)

    await extractFromTranscript(FAKE_CLIENT, {
      workspaceId: WORKSPACE_ID,
      interviewId: INTERVIEW_ID,
      transcript: 'John Smith: We focus on founders.',
    })

    expect(updateInterview).toHaveBeenCalledWith(FAKE_CLIENT, {
      interviewId: INTERVIEW_ID,
      transcript: expect.any(String),
    })
    const call = vi.mocked(updateInterview).mock.calls[0][1]
    expect(call.transcript).toContain('We focus on founders')
    // Sanitization should have stripped the speaker label.
    expect(call.transcript).not.toMatch(/^John Smith:/m)
  })

  it('does NOT write captured_answers (PATCH handles that via merge UI)', async () => {
    vi.mocked(getCurrentInterview).mockResolvedValue(buildInterviewRow())
    vi.mocked(callOpenRouter).mockResolvedValue(VALID_EXTRACTION_JSON)

    await extractFromTranscript(FAKE_CLIENT, {
      workspaceId: WORKSPACE_ID,
      interviewId: INTERVIEW_ID,
      transcript: 'hello.',
    })

    const call = vi.mocked(updateInterview).mock.calls[0][1]
    expect(call.captured_answers).toBeUndefined()
    expect(call.field_origin_flags).toBeUndefined()
  })

  it('coerces missing section keys to empty string', async () => {
    vi.mocked(getCurrentInterview).mockResolvedValue(buildInterviewRow())
    const partialAnswers = JSON.stringify({
      answers: {
        brand_voice: 'confident',
        // missing target_audience, topics_covered, tone_style, editorial_perspective, content_goals
      },
      additional_notes: 'ok',
    })
    vi.mocked(callOpenRouter).mockResolvedValue(partialAnswers)

    const result = await extractFromTranscript(FAKE_CLIENT, {
      workspaceId: WORKSPACE_ID,
      interviewId: INTERVIEW_ID,
      transcript: 'hello.',
    })

    expect(result.status).toBe('ok')
    if (result.status === 'ok') {
      expect(result.extracted_answers).toEqual({
        brand_voice: 'confident',
        target_audience: '',
        topics_covered: '',
        tone_style: '',
        editorial_perspective: '',
        content_goals: '',
      })
    }
  })

  it('returns ok with the parsed answers and token estimate on success', async () => {
    vi.mocked(getCurrentInterview).mockResolvedValue(buildInterviewRow())
    vi.mocked(callOpenRouter).mockResolvedValue(VALID_EXTRACTION_JSON)

    const result = await extractFromTranscript(FAKE_CLIENT, {
      workspaceId: WORKSPACE_ID,
      interviewId: INTERVIEW_ID,
      transcript: 'a short transcript.',
    })

    expect(result.status).toBe('ok')
    if (result.status === 'ok') {
      expect(result.extracted_answers.brand_voice).toBe('confident')
      expect(result.additional_notes).toBe('Sarah was on a tight schedule.')
      expect(result.transcript_token_estimate).toBeGreaterThan(0)
    }
  })
})
