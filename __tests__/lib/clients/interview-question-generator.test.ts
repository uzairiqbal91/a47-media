/**
 * Tests for `src/lib/clients/interview-question-generator.ts` (U6).
 *
 * Mock the AI module + the lens-persistence + interview-persistence layers
 * so we exercise the helper's branching without spinning real chains.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/ai', async () => {
  const actual = await vi.importActual<typeof import('@/lib/ai')>('@/lib/ai')
  return {
    ...actual,
    callOpenRouter: vi.fn(),
    // Real implementation, but overridable per-test: the typed-catch negative control needs to
    // force a NON-budget throw through the wrap.
    wrapDocumentContent: vi.fn(actual.wrapDocumentContent),
  }
})

vi.mock('@/lib/clients/lens-persistence', () => ({
  getCurrentLensVersion: vi.fn(),
}))

vi.mock('@/lib/clients/interview-persistence', () => ({
  getOrCreateCurrentInterview: vi.fn(),
  updateInterview: vi.fn(),
}))

import { callOpenRouter, wrapDocumentContent } from '@/lib/ai'
import { LENS_DOCUMENT_MAX_CHARS } from '@/lib/lens/lens-assembly'
import { getCurrentLensVersion } from '@/lib/clients/lens-persistence'
import {
  getOrCreateCurrentInterview,
  updateInterview,
} from '@/lib/clients/interview-persistence'
import { generateInterviewQuestions } from '@/lib/clients/interview-question-generator'
import {
  buildLongestLiveLensDocument,
  FINAL_SECTION_SENTINEL,
} from './lens-document-fixture'

const WORKSPACE_ID = '11111111-1111-1111-1111-111111111111'
const STAFF_USER_ID = '22222222-2222-2222-2222-222222222222'
const INTERVIEW_ID = '33333333-3333-3333-3333-333333333333'

const VALID_QUESTION_SET_JSON = JSON.stringify({
  sections: [
    { section: 'Brand Voice & Personality', questions: ['q1'] },
    { section: 'Target Audience', questions: ['q2'] },
    { section: 'Topics Covered', questions: ['q3'] },
    { section: 'Tone & Style', questions: ['q4'] },
    { section: 'Editorial Perspective', questions: ['q5'] },
    { section: 'Content Goals', questions: ['q6'] },
  ],
})

const CLIENT_META = {
  publication_name: 'Acme',
  editorial_owner_name: 'Sarah',
  primary_beats: ['founders', 'ops'],
}

const FAKE_CLIENT = {} as never

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(getCurrentLensVersion).mockResolvedValue({
    lensId: 'lens-id',
    versionId: 'version-id',
    versionNumber: 1,
    jsonPayload: { sample_lens_md: '# Sample Lens body' },
  })
  vi.mocked(getOrCreateCurrentInterview).mockResolvedValue({
    id: INTERVIEW_ID,
  } as never)
  vi.mocked(updateInterview).mockResolvedValue({
    id: INTERVIEW_ID,
  } as never)
})

describe('generateInterviewQuestions', () => {
  it('returns no_sample_lens when no Sample Lens exists', async () => {
    vi.mocked(getCurrentLensVersion).mockResolvedValue(null)

    const result = await generateInterviewQuestions(FAKE_CLIENT, {
      workspaceId: WORKSPACE_ID,
      workspaceName: 'Acme',
      amUserId: STAFF_USER_ID,
      clientMetadata: CLIENT_META,
    })

    expect(result).toEqual({ status: 'no_sample_lens' })
    expect(callOpenRouter).not.toHaveBeenCalled()
  })

  it('returns ai_error when callOpenRouter throws', async () => {
    vi.mocked(callOpenRouter).mockRejectedValue(new Error('rate limited'))

    const result = await generateInterviewQuestions(FAKE_CLIENT, {
      workspaceId: WORKSPACE_ID,
      workspaceName: 'Acme',
      amUserId: STAFF_USER_ID,
      clientMetadata: CLIENT_META,
    })

    expect(result).toEqual({ status: 'ai_error', message: 'rate limited' })
  })

  it('returns parse_error when AI output is malformed JSON', async () => {
    vi.mocked(callOpenRouter).mockResolvedValue('not json at all')

    const result = await generateInterviewQuestions(FAKE_CLIENT, {
      workspaceId: WORKSPACE_ID,
      workspaceName: 'Acme',
      amUserId: STAFF_USER_ID,
      clientMetadata: CLIENT_META,
    })

    expect(result.status).toBe('parse_error')
  })

  it('returns parse_error when a required section is missing', async () => {
    const missing = JSON.stringify({
      sections: [
        { section: 'Brand Voice & Personality', questions: ['q1'] },
        // missing 'Target Audience'
        { section: 'Topics Covered', questions: ['q3'] },
        { section: 'Tone & Style', questions: ['q4'] },
        { section: 'Editorial Perspective', questions: ['q5'] },
        { section: 'Content Goals', questions: ['q6'] },
      ],
    })
    vi.mocked(callOpenRouter).mockResolvedValue(missing)

    const result = await generateInterviewQuestions(FAKE_CLIENT, {
      workspaceId: WORKSPACE_ID,
      workspaceName: 'Acme',
      amUserId: STAFF_USER_ID,
      clientMetadata: CLIENT_META,
    })

    expect(result.status).toBe('parse_error')
    if (result.status === 'parse_error') {
      expect(result.message).toContain('Target Audience')
    }
  })

  it('returns parse_error when a section has empty questions array', async () => {
    const empty = JSON.stringify({
      sections: [
        { section: 'Brand Voice & Personality', questions: [] },
        { section: 'Target Audience', questions: ['q2'] },
        { section: 'Topics Covered', questions: ['q3'] },
        { section: 'Tone & Style', questions: ['q4'] },
        { section: 'Editorial Perspective', questions: ['q5'] },
        { section: 'Content Goals', questions: ['q6'] },
      ],
    })
    vi.mocked(callOpenRouter).mockResolvedValue(empty)

    const result = await generateInterviewQuestions(FAKE_CLIENT, {
      workspaceId: WORKSPACE_ID,
      workspaceName: 'Acme',
      amUserId: STAFF_USER_ID,
      clientMetadata: CLIENT_META,
    })

    expect(result.status).toBe('parse_error')
  })

  it('returns ok and persists the question set on success', async () => {
    vi.mocked(callOpenRouter).mockResolvedValue(VALID_QUESTION_SET_JSON)

    const result = await generateInterviewQuestions(FAKE_CLIENT, {
      workspaceId: WORKSPACE_ID,
      workspaceName: 'Acme',
      amUserId: STAFF_USER_ID,
      clientMetadata: CLIENT_META,
    })

    expect(result.status).toBe('ok')
    expect(getOrCreateCurrentInterview).toHaveBeenCalledWith(FAKE_CLIENT, {
      workspaceId: WORKSPACE_ID,
      amUserId: STAFF_USER_ID,
    })
    expect(updateInterview).toHaveBeenCalledWith(FAKE_CLIENT, {
      interviewId: INTERVIEW_ID,
      interview_question_set: expect.objectContaining({
        sections: expect.any(Array),
      }),
    })
  })

  it('includes the Sample Lens markdown in the user prompt, wrapped as data', async () => {
    vi.mocked(callOpenRouter).mockResolvedValue(VALID_QUESTION_SET_JSON)

    await generateInterviewQuestions(FAKE_CLIENT, {
      workspaceId: WORKSPACE_ID,
      workspaceName: 'Acme',
      amUserId: STAFF_USER_ID,
      clientMetadata: CLIENT_META,
    })

    const [, userPrompt] = vi.mocked(callOpenRouter).mock.calls[0]
    expect(userPrompt).toContain('Sample Lens body')
    expect(userPrompt).toContain('Acme')
    // U13: the document is delimited — it used to enter the prompt raw, with no wrap at all.
    expect(userPrompt).toContain('<sample_lens>')
    expect(userPrompt).toContain('</sample_lens>')
  })

  // U13 (ENG-257 / D8) — `sample_lens_md` had NO sanitisation and NO budget at all. It now gets
  // the assembly-budget treatment: byte-intact structure, loud throw over the derived budget.
  it('a document longer than every live lens arrives byte-intact, final section included', async () => {
    const doc = buildLongestLiveLensDocument()
    vi.mocked(getCurrentLensVersion).mockResolvedValue({
      lensId: 'lens-id',
      versionId: 'version-id',
      versionNumber: 1,
      jsonPayload: { sample_lens_md: doc },
    })
    vi.mocked(callOpenRouter).mockResolvedValue(VALID_QUESTION_SET_JSON)

    await generateInterviewQuestions(FAKE_CLIENT, {
      workspaceId: WORKSPACE_ID,
      workspaceName: 'Acme',
      amUserId: STAFF_USER_ID,
      clientMetadata: CLIENT_META,
    })

    const [, userPrompt] = vi.mocked(callOpenRouter).mock.calls[0]
    expect(userPrompt).toContain(doc.trim())
    expect(userPrompt).toContain(FINAL_SECTION_SENTINEL)
  })

  it('returns the TYPED document_too_long status over LENS_DOCUMENT_MAX_CHARS — before any model call, never a throw (round 2)', async () => {
    // Round 1 let PromptDocumentBudgetError ESCAPE this typed contract, 500ing the route.
    vi.mocked(getCurrentLensVersion).mockResolvedValue({
      lensId: 'lens-id',
      versionId: 'version-id',
      versionNumber: 1,
      jsonPayload: { sample_lens_md: 'x'.repeat(LENS_DOCUMENT_MAX_CHARS + 1) },
    })
    vi.mocked(callOpenRouter).mockResolvedValue(VALID_QUESTION_SET_JSON)

    const result = await generateInterviewQuestions(FAKE_CLIENT, {
      workspaceId: WORKSPACE_ID,
      workspaceName: 'Acme',
      amUserId: STAFF_USER_ID,
      clientMetadata: CLIENT_META,
    })

    expect(result).toEqual({
      status: 'document_too_long',
      tag: 'sample_lens',
      actualChars: LENS_DOCUMENT_MAX_CHARS + 1,
      maxChars: LENS_DOCUMENT_MAX_CHARS,
    })
    expect(callOpenRouter).not.toHaveBeenCalled()
  })

  it('a NON-budget throw from the wrap still PROPAGATES — the catch narrows on the class', async () => {
    vi.mocked(getCurrentLensVersion).mockResolvedValue({
      lensId: 'lens-id',
      versionId: 'version-id',
      versionNumber: 1,
      jsonPayload: { sample_lens_md: 'fine document' },
    })
    vi.mocked(callOpenRouter).mockResolvedValue(VALID_QUESTION_SET_JSON)
    vi.mocked(wrapDocumentContent).mockImplementationOnce(() => {
      throw new Error('unregistered tag — programming error')
    })

    await expect(
      generateInterviewQuestions(FAKE_CLIENT, {
        workspaceId: WORKSPACE_ID,
        workspaceName: 'Acme',
        amUserId: STAFF_USER_ID,
        clientMetadata: CLIENT_META,
      }),
    ).rejects.toThrow('unregistered tag — programming error')
  })
})
