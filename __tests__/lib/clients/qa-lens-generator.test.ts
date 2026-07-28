/**
 * Tests for `src/lib/clients/qa-lens-generator.ts` (U6).
 *
 * Mock AI + persistence layers. We assert:
 *   - returns no_interview / incomplete_answers gates fire
 *   - calls upsertLensForType + insertLensVersion with lensType='qa'
 *   - validation_error when the markdown lacks required sections
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/ai', async () => {
  const actual = await vi.importActual<typeof import('@/lib/ai')>('@/lib/ai')
  return {
    ...actual,
    callOpenRouter: vi.fn(),
  }
})

vi.mock('@/lib/clients/lens-persistence', () => ({
  upsertLensForType: vi.fn(),
  insertLensVersion: vi.fn(),
}))

vi.mock('@/lib/clients/interview-persistence', () => ({
  getCurrentInterview: vi.fn(),
}))

import { callOpenRouter } from '@/lib/ai'
import {
  upsertLensForType,
  insertLensVersion,
} from '@/lib/clients/lens-persistence'
import { getCurrentInterview } from '@/lib/clients/interview-persistence'
import { generateQaLensForClient } from '@/lib/clients/qa-lens-generator'

const WORKSPACE_ID = '11111111-1111-1111-1111-111111111111'
const USER_ID = '22222222-2222-2222-2222-222222222222'
const LENS_ID = '33333333-3333-3333-3333-333333333333'
const VERSION_ID = '44444444-4444-4444-4444-444444444444'
const INTERVIEW_ID = '55555555-5555-5555-5555-555555555555'

const FAKE_CLIENT = {} as never

const CLIENT_META = {
  publication_name: 'Acme',
  editorial_owner_name: 'Sarah',
  primary_beats: ['founders'],
}

const COMPLETE_ANSWERS = {
  brand_voice: 'Confident, conversational.',
  target_audience: 'Mid-market founders.',
  topics_covered: 'Pricing, GTM, ops.',
  tone_style: 'Sharp, plain English.',
  editorial_perspective: 'Operator-led.',
  content_goals: 'Educate, signal taste.',
  additional_notes: 'Push back on cliches.',
}

const VALID_LENS_MARKDOWN = `# Brand Voice & Personality

Confident, conversational, expert.

# Target Audience

Mid-market SaaS founders.

# Topics Covered

Pricing, GTM, founder ops.

# Tone & Style

Sharp, jargon-free, plain English.

# Editorial Perspective

Operator-led, not investor-led.

# Content Goals

Educate, signal taste, convert.`

function buildInterview(captured: Record<string, unknown> = COMPLETE_ANSWERS) {
  return {
    id: INTERVIEW_ID,
    client_workspace_id: WORKSPACE_ID,
    am_user_id: null,
    interview_date: null,
    transcript: null,
    interview_question_set: {},
    captured_answers: captured,
    field_origin_flags: {},
    created_at: '2026-05-11T00:00:00Z',
    updated_at: '2026-05-11T00:00:00Z',
    archived_at: null,
  } as never
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(upsertLensForType).mockResolvedValue({ lensId: LENS_ID })
  vi.mocked(insertLensVersion).mockResolvedValue({
    versionId: VERSION_ID,
    versionNumber: 1,
    jsonPayload: {},
  })
})

describe('generateQaLensForClient', () => {
  it('returns no_interview when no interview row exists', async () => {
    vi.mocked(getCurrentInterview).mockResolvedValue(null)

    const result = await generateQaLensForClient(FAKE_CLIENT, {
      workspaceId: WORKSPACE_ID,
      workspaceName: 'Acme',
      createdByUserId: USER_ID,
      clientMetadata: CLIENT_META,
    })

    expect(result).toEqual({ status: 'no_interview' })
    expect(callOpenRouter).not.toHaveBeenCalled()
  })

  it('returns incomplete_answers when any of the 6 sections is empty', async () => {
    vi.mocked(getCurrentInterview).mockResolvedValue(
      buildInterview({ ...COMPLETE_ANSWERS, brand_voice: '   ' })
    )

    const result = await generateQaLensForClient(FAKE_CLIENT, {
      workspaceId: WORKSPACE_ID,
      workspaceName: 'Acme',
      createdByUserId: USER_ID,
      clientMetadata: CLIENT_META,
    })

    expect(result.status).toBe('incomplete_answers')
    if (result.status === 'incomplete_answers') {
      expect(result.missing).toContain('brand_voice')
    }
    expect(callOpenRouter).not.toHaveBeenCalled()
  })

  it('returns incomplete_answers when an answer is missing entirely', async () => {
    const partial = { ...COMPLETE_ANSWERS } as Record<string, unknown>
    delete partial.content_goals
    vi.mocked(getCurrentInterview).mockResolvedValue(buildInterview(partial))

    const result = await generateQaLensForClient(FAKE_CLIENT, {
      workspaceId: WORKSPACE_ID,
      workspaceName: 'Acme',
      createdByUserId: USER_ID,
      clientMetadata: CLIENT_META,
    })

    expect(result.status).toBe('incomplete_answers')
    if (result.status === 'incomplete_answers') {
      expect(result.missing).toContain('content_goals')
    }
  })

  it('returns ai_error when callOpenRouter throws', async () => {
    vi.mocked(getCurrentInterview).mockResolvedValue(buildInterview())
    vi.mocked(callOpenRouter).mockRejectedValue(new Error('rate limited'))

    const result = await generateQaLensForClient(FAKE_CLIENT, {
      workspaceId: WORKSPACE_ID,
      workspaceName: 'Acme',
      createdByUserId: USER_ID,
      clientMetadata: CLIENT_META,
    })

    expect(result).toEqual({ status: 'ai_error', message: 'rate limited' })
  })

  it('returns validation_error when AI markdown lacks required sections', async () => {
    vi.mocked(getCurrentInterview).mockResolvedValue(buildInterview())
    vi.mocked(callOpenRouter).mockResolvedValue('# Brand Voice & Personality\n\nbody only one section')

    const result = await generateQaLensForClient(FAKE_CLIENT, {
      workspaceId: WORKSPACE_ID,
      workspaceName: 'Acme',
      createdByUserId: USER_ID,
      clientMetadata: CLIENT_META,
    })

    expect(result.status).toBe('validation_error')
  })

  it('returns ok and persists with lensType="qa" on success', async () => {
    vi.mocked(getCurrentInterview).mockResolvedValue(buildInterview())
    vi.mocked(callOpenRouter).mockResolvedValue(VALID_LENS_MARKDOWN)

    const result = await generateQaLensForClient(FAKE_CLIENT, {
      workspaceId: WORKSPACE_ID,
      workspaceName: 'Acme',
      createdByUserId: USER_ID,
      clientMetadata: CLIENT_META,
    })

    expect(result.status).toBe('ok')

    expect(upsertLensForType).toHaveBeenCalledWith(FAKE_CLIENT, {
      workspaceId: WORKSPACE_ID,
      workspaceName: 'Acme',
      lensType: 'qa',
      createdByUserId: USER_ID,
    })
    expect(insertLensVersion).toHaveBeenCalledWith(
      FAKE_CLIENT,
      expect.objectContaining({
        lensId: LENS_ID,
        lensType: 'qa',
        createdByUserId: USER_ID,
        jsonPayload: expect.objectContaining({
          extraction_method: 'qa',
          qa_lens_md: VALID_LENS_MARKDOWN,
        }),
      })
    )
    // ENG-173: `is_definitive` is a COLUMN. The payload must NOT carry a copy —
    // `objectContaining` ignores extra keys, so assert the absence explicitly or
    // a reintroduced duplicate sails through.
    const [, args] = vi.mocked(insertLensVersion).mock.calls[0]
    expect(args.jsonPayload).not.toHaveProperty('is_definitive')
  })

  it('includes captured answers in the AI user prompt', async () => {
    vi.mocked(getCurrentInterview).mockResolvedValue(buildInterview())
    vi.mocked(callOpenRouter).mockResolvedValue(VALID_LENS_MARKDOWN)

    await generateQaLensForClient(FAKE_CLIENT, {
      workspaceId: WORKSPACE_ID,
      workspaceName: 'Acme',
      createdByUserId: USER_ID,
      clientMetadata: CLIENT_META,
    })

    const [, userPrompt] = vi.mocked(callOpenRouter).mock.calls[0]
    expect(userPrompt).toContain(COMPLETE_ANSWERS.brand_voice)
    expect(userPrompt).toContain(COMPLETE_ANSWERS.target_audience)
    expect(userPrompt).toContain('Push back on cliches')
  })
})
