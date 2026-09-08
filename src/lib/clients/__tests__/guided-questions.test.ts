/**
 * ENG-485 — the question-writer behind the form surfaces.
 *
 * Two rules carry almost all the risk here, and they pull in opposite directions:
 *
 *   1. ASKING must never fail loudly. Nobody requested the question; it is an offer the surface
 *      makes on its own. Any failure has to become `unavailable`, which the caller renders as the
 *      plain form and nothing else. The `extract-from-transcript` path this is modelled on returns
 *      500 in the same situations — correct there, and the single most likely thing to be copied
 *      across by accident.
 *   2. COMPOSING must never lose an answer. By then the operator has spent the friction, and an
 *      empty box is worse than never having asked. So composition has no failure arm at all.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const mocks = vi.hoisted(() => ({
  callOpenRouter: vi.fn(),
  parseAIResponse: vi.fn(),
  wrapUserContent: vi.fn((tag: string, content: string) => `<${tag}>${content}</${tag}>`),
  getCurrentLensVersion: vi.fn(),
  getMasterLensMarkdown: vi.fn(),
  getCurrentInterview: vi.fn(),
}))

vi.mock('@/lib/ai', () => ({
  callOpenRouter: mocks.callOpenRouter,
  parseAIResponse: mocks.parseAIResponse,
  wrapUserContent: mocks.wrapUserContent,
}))
vi.mock('@/lib/clients/lens-persistence', () => ({
  getCurrentLensVersion: mocks.getCurrentLensVersion,
  getMasterLensMarkdown: mocks.getMasterLensMarkdown,
}))
vi.mock('@/lib/clients/interview-persistence', () => ({
  getCurrentInterview: mocks.getCurrentInterview,
}))

import {
  composeGuidedAnswer,
  generateGuidedQuestions,
  isGuidedQuestionSurface,
} from '@/lib/clients/guided-questions'
import type { ClarifyingAnswer, ClarifyingQuestion } from '@/lib/agent/clarifying-questions'

/** A workspace read that succeeds. The `.maybeSingle()` at the end of the chain is what resolves. */
function workspaceClient(row: Record<string, unknown> | null = {
  name: 'Torchlight AI',
  primary_beats: ['UAE fintech', 'regulation'],
  editorial_owner_name: 'A. Reader',
  content_language: 'en',
}): SupabaseClient {
  const chain: Record<string, unknown> = {}
  for (const method of ['select', 'eq', 'is']) {
    chain[method] = vi.fn(() => chain)
  }
  chain.maybeSingle = vi.fn(async () => ({ data: row, error: null }))
  return { from: vi.fn(() => chain) } as unknown as SupabaseClient
}

const THREE_QUESTIONS = [
  { question: 'What should this automation write about?', options: ['UAE regulation', 'Earnings'] },
  { question: 'What angle should it take?', options: ['Explainer', 'Analysis'] },
]

beforeEach(() => {
  vi.clearAllMocks()
  mocks.getCurrentLensVersion.mockResolvedValue(null)
  mocks.getMasterLensMarkdown.mockReturnValue(null)
})

describe('generateGuidedQuestions — asking never fails loudly', () => {
  it('returns the validated questions on the happy path', async () => {
    mocks.callOpenRouter.mockResolvedValue('{}')
    mocks.parseAIResponse.mockReturnValue({ questions: THREE_QUESTIONS })

    const result = await generateGuidedQuestions(workspaceClient(), {
      workspaceId: 'w1',
      surface: 'automation_instruction',
    })

    expect(result.status).toBe('ok')
    if (result.status !== 'ok') return
    expect(result.questions).toHaveLength(2)
    expect(result.questions[0].question).toBe('What should this automation write about?')
  })

  it('is unavailable — not thrown, not rejected — when the model call fails', async () => {
    mocks.callOpenRouter.mockRejectedValue(new Error('429 rate limited'))

    const result = await generateGuidedQuestions(workspaceClient(), {
      workspaceId: 'w1',
      surface: 'automation_instruction',
    })

    expect(result.status).toBe('unavailable')
  })

  it('is unavailable when the model returns no questions array', async () => {
    mocks.callOpenRouter.mockResolvedValue('not json at all')
    mocks.parseAIResponse.mockReturnValue(null)

    const result = await generateGuidedQuestions(workspaceClient(), {
      workspaceId: 'w1',
      surface: 'automation_instruction',
    })

    expect(result.status).toBe('unavailable')
  })

  it('is unavailable when the model breaks the SHARED question schema', async () => {
    // Five options where the shared cap is four. Validated against chat's own schema rather than a
    // second parser written to the same numbers — otherwise the two surfaces accept different
    // things and the shared component renders a set it was never built to lay out.
    mocks.callOpenRouter.mockResolvedValue('{}')
    mocks.parseAIResponse.mockReturnValue({
      questions: [{ question: 'Too many?', options: ['a', 'b', 'c', 'd', 'e'] }],
    })

    const result = await generateGuidedQuestions(workspaceClient(), {
      workspaceId: 'w1',
      surface: 'automation_instruction',
    })

    expect(result.status).toBe('unavailable')
  })

  it('is unavailable when the workspace cannot be read', async () => {
    mocks.callOpenRouter.mockResolvedValue('{}')
    mocks.parseAIResponse.mockReturnValue({ questions: THREE_QUESTIONS })

    const result = await generateGuidedQuestions(workspaceClient(null), {
      workspaceId: 'gone',
      surface: 'automation_instruction',
    })

    expect(result.status).toBe('unavailable')
    expect(mocks.callOpenRouter).not.toHaveBeenCalled()
  })

  it('feeds the client\'s own beats to the model, not a generic prompt', async () => {
    mocks.callOpenRouter.mockResolvedValue('{}')
    mocks.parseAIResponse.mockReturnValue({ questions: THREE_QUESTIONS })

    await generateGuidedQuestions(workspaceClient(), {
      workspaceId: 'w1',
      surface: 'automation_instruction',
    })

    const userPrompt = mocks.callOpenRouter.mock.calls[0][1] as string
    expect(userPrompt).toContain('UAE fintech')
    expect(userPrompt).toContain('Torchlight AI')
  })

  it('wraps every piece of client text against injection', async () => {
    mocks.callOpenRouter.mockResolvedValue('{}')
    mocks.parseAIResponse.mockReturnValue({ questions: THREE_QUESTIONS })

    await generateGuidedQuestions(workspaceClient(), {
      workspaceId: 'w1',
      surface: 'automation_instruction',
    })

    expect(mocks.wrapUserContent).toHaveBeenCalledWith(
      'client',
      expect.stringContaining('Torchlight AI'),
      expect.any(Number),
    )
  })
})

describe('generateGuidedQuestions — the interview surface reuses the prepared questions', () => {
  const questionSet = {
    sections: [
      { section: 'Brand Voice & Personality', questions: ['How would you describe your voice?'] },
      { section: 'Tone & Style', questions: ['How formal should it feel?', 'Long or short?'] },
    ],
  }

  it('sends the section\'s own prepared questions to the model', async () => {
    mocks.getCurrentInterview.mockResolvedValue({ interview_question_set: questionSet })
    mocks.callOpenRouter.mockResolvedValue('{}')
    mocks.parseAIResponse.mockReturnValue({ questions: THREE_QUESTIONS })

    const result = await generateGuidedQuestions(workspaceClient(), {
      workspaceId: 'w1',
      surface: 'interview_section',
      sectionKey: 'tone_style',
    })

    expect(result.status).toBe('ok')
    const userPrompt = mocks.callOpenRouter.mock.calls[0][1] as string
    expect(userPrompt).toContain('How formal should it feel?')
    // The OTHER section's questions must not leak in — they belong to a section that is not missing.
    expect(userPrompt).not.toContain('How would you describe your voice?')
  })

  it('is unavailable — never invents questions — when the section has none prepared', async () => {
    // The alternative is asking the model to write its own, which quietly turns "reuse the
    // questions we already asked" into a different product than the one that was agreed.
    mocks.getCurrentInterview.mockResolvedValue({ interview_question_set: questionSet })

    const result = await generateGuidedQuestions(workspaceClient(), {
      workspaceId: 'w1',
      surface: 'interview_section',
      sectionKey: 'content_goals',
    })

    expect(result.status).toBe('unavailable')
    expect(mocks.callOpenRouter).not.toHaveBeenCalled()
  })

  it('is unavailable when no section key is given', async () => {
    mocks.getCurrentInterview.mockResolvedValue({ interview_question_set: questionSet })

    const result = await generateGuidedQuestions(workspaceClient(), {
      workspaceId: 'w1',
      surface: 'interview_section',
    })

    expect(result.status).toBe('unavailable')
  })

  it('is unavailable when the interview read throws, rather than propagating', async () => {
    mocks.getCurrentInterview.mockRejectedValue(new Error('db down'))

    const result = await generateGuidedQuestions(workspaceClient(), {
      workspaceId: 'w1',
      surface: 'interview_section',
      sectionKey: 'tone_style',
    })

    expect(result.status).toBe('unavailable')
  })
})

describe('composeGuidedAnswer — composing never loses an answer', () => {
  const questions = THREE_QUESTIONS as unknown as ClarifyingQuestion[]
  const answers: ClarifyingAnswer[] = [
    { questionIndex: 0, source: 'option', optionIndex: 0, answer: 'UAE regulation' },
    { questionIndex: 1, source: 'free_text', optionIndex: null, answer: 'A short explainer' },
  ]

  it('returns the model\'s text when it produces one', async () => {
    mocks.callOpenRouter.mockResolvedValue('{}')
    mocks.parseAIResponse.mockReturnValue({ text: 'Every weekday, write about UAE regulation.' })

    const result = await composeGuidedAnswer(workspaceClient(), {
      workspaceId: 'w1',
      surface: 'automation_instruction',
      questions,
      answers,
    })

    expect(result.source).toBe('model')
    expect(result.text).toBe('Every weekday, write about UAE regulation.')
  })

  it('falls back to the answers themselves when the model call fails', async () => {
    mocks.callOpenRouter.mockRejectedValue(new Error('503'))

    const result = await composeGuidedAnswer(workspaceClient(), {
      workspaceId: 'w1',
      surface: 'automation_instruction',
      questions,
      answers,
    })

    expect(result.source).toBe('fallback')
    expect(result.text).toBe('UAE regulation. A short explainer.')
  })

  it('falls back when the model returns an empty string', async () => {
    mocks.callOpenRouter.mockResolvedValue('{}')
    mocks.parseAIResponse.mockReturnValue({ text: '   ' })

    const result = await composeGuidedAnswer(workspaceClient(), {
      workspaceId: 'w1',
      surface: 'automation_instruction',
      questions,
      answers,
    })

    expect(result.source).toBe('fallback')
    expect(result.text).toBe('UAE regulation. A short explainer.')
  })

  it('composes even when the client context cannot be read', async () => {
    // A brand document we could not load makes the wording more generic. It is never a reason to
    // hand back nothing to someone who has already answered.
    mocks.callOpenRouter.mockResolvedValue('{}')
    mocks.parseAIResponse.mockReturnValue({ text: 'Something reasonable.' })

    const result = await composeGuidedAnswer(workspaceClient(null), {
      workspaceId: 'gone',
      surface: 'automation_instruction',
      questions,
      answers,
    })

    expect(result.text).toBe('Something reasonable.')
  })

  it('returns empty and calls no model when every question was skipped', async () => {
    const skipped: ClarifyingAnswer[] = [
      { questionIndex: 0, source: 'skipped', optionIndex: null, answer: '' },
      { questionIndex: 1, source: 'skipped', optionIndex: null, answer: '' },
    ]

    const result = await composeGuidedAnswer(workspaceClient(), {
      workspaceId: 'w1',
      surface: 'automation_instruction',
      questions,
      answers: skipped,
    })

    expect(result.text).toBe('')
    expect(mocks.callOpenRouter).not.toHaveBeenCalled()
  })

  it('tells the model a skipped question was skipped rather than dropping it', async () => {
    // A model handed two answers where three were asked cannot tell a declined question from one
    // that was never put, and fills the hole itself.
    mocks.callOpenRouter.mockResolvedValue('{}')
    mocks.parseAIResponse.mockReturnValue({ text: 'ok' })

    await composeGuidedAnswer(workspaceClient(), {
      workspaceId: 'w1',
      surface: 'automation_instruction',
      questions,
      answers: [
        { questionIndex: 0, source: 'option', optionIndex: 0, answer: 'UAE regulation' },
        { questionIndex: 1, source: 'skipped', optionIndex: null, answer: '' },
      ],
    })

    const userPrompt = mocks.callOpenRouter.mock.calls[0][1] as string
    expect(userPrompt).toContain('SKIPPED')
  })
})

describe('isGuidedQuestionSurface', () => {
  it('accepts the two surfaces and nothing else', () => {
    expect(isGuidedQuestionSurface('automation_instruction')).toBe(true)
    expect(isGuidedQuestionSurface('interview_section')).toBe(true)
    expect(isGuidedQuestionSurface('brand_setup')).toBe(false)
    expect(isGuidedQuestionSurface(undefined)).toBe(false)
  })
})
