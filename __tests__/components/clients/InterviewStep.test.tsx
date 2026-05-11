/**
 * Tests for `<InterviewStep>` (U10).
 *
 * Coverage:
 *   - Generate Questions button disabled when no Sample Lens
 *   - Token estimate updates as transcript changes; warning at >25K
 *   - Generate Q&A Lens disabled until all 6 captured answers present
 *
 * The full merge-on-overwrite flow is covered in
 * `InterviewExtractOverwriteDialog.test.tsx`. Higher-fidelity InterviewStep paths
 * (extract → merge dialog, save → PATCH wire, etc.) are left as `it.todo`
 * — exercising them needs more elaborate fetch sequencing and DOM cleanup
 * than is justifiable for v1.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import type { ClientInterview } from '@/types/database'
import type { LensVersionLite } from '@/components/clients/ClientDetailLayout'

const { toastSpy } = vi.hoisted(() => ({
  toastSpy: { success: vi.fn(), error: vi.fn() },
}))
vi.mock('sonner', () => ({ toast: toastSpy }))

beforeEach(() => {
  toastSpy.success.mockReset()
  toastSpy.error.mockReset()
  vi.stubGlobal('fetch', vi.fn())
})

afterEach(() => {
  vi.unstubAllGlobals()
})

import { InterviewStep } from '@/components/clients/InterviewStep'

function makeLens(): LensVersionLite {
  return {
    lensId: 'lens-1',
    versionId: 'ver-1',
    versionNumber: 1,
    jsonPayload: { sample_lens_md: '# Sample Lens body' },
  }
}

function makeInterview(
  overrides: Partial<ClientInterview> = {}
): ClientInterview {
  return {
    id: 'interview-1',
    client_workspace_id: 'w1',
    am_user_id: 'am-1',
    interview_date: null,
    transcript: null,
    interview_question_set: {},
    captured_answers: {},
    field_origin_flags: {},
    created_at: '2026-05-10T00:00:00Z',
    updated_at: '2026-05-10T00:00:00Z',
    archived_at: null,
    ...overrides,
  }
}

describe('<InterviewStep>', () => {
  it('disables Generate Questions when no Sample Lens exists', () => {
    render(
      <InterviewStep
        workspaceId="w1"
        workspaceName="Acme"
        sampleLens={null}
        qaLens={null}
        interview={null}
        onInterviewUpdated={vi.fn()}
        onQaLensGenerated={vi.fn()}
      />
    )
    const btn = screen.getByRole('button', { name: /generate questions/i })
    expect(btn).toBeDisabled()
  })

  it('enables Generate Questions when a Sample Lens exists', () => {
    render(
      <InterviewStep
        workspaceId="w1"
        workspaceName="Acme"
        sampleLens={makeLens()}
        qaLens={null}
        interview={null}
        onInterviewUpdated={vi.fn()}
        onQaLensGenerated={vi.fn()}
      />
    )
    const btn = screen.getByRole('button', { name: /generate questions/i })
    expect(btn).toBeEnabled()
  })

  it('updates the token estimate as the transcript is typed', () => {
    render(
      <InterviewStep
        workspaceId="w1"
        workspaceName="Acme"
        sampleLens={makeLens()}
        qaLens={null}
        interview={makeInterview()}
        onInterviewUpdated={vi.fn()}
        onQaLensGenerated={vi.fn()}
      />
    )
    const transcriptArea = screen.getByPlaceholderText(/paste the interview/i)
    fireEvent.change(transcriptArea, { target: { value: 'x'.repeat(4000) } })
    // 4000 chars / 4 ≈ 1000 tokens
    expect(screen.getByText(/~1,000 tokens/i)).toBeInTheDocument()
  })

  it('shows a warning and disables Extract when transcript exceeds 25K tokens', () => {
    render(
      <InterviewStep
        workspaceId="w1"
        workspaceName="Acme"
        sampleLens={makeLens()}
        qaLens={null}
        interview={makeInterview()}
        onInterviewUpdated={vi.fn()}
        onQaLensGenerated={vi.fn()}
      />
    )
    const transcriptArea = screen.getByPlaceholderText(/paste the interview/i)
    // 25001 tokens ≈ 100004 chars
    fireEvent.change(transcriptArea, { target: { value: 'x'.repeat(100_004) } })
    expect(screen.getByText(/transcript too large/i)).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: /extract from transcript/i })
    ).toBeDisabled()
  })

  it('disables Generate House Lens by Q&A until all six section fields have content', () => {
    render(
      <InterviewStep
        workspaceId="w1"
        workspaceName="Acme"
        sampleLens={makeLens()}
        qaLens={null}
        interview={makeInterview()}
        onInterviewUpdated={vi.fn()}
        onQaLensGenerated={vi.fn()}
      />
    )
    const btn = screen.getByRole('button', {
      name: /generate house lens by q&a/i,
    })
    expect(btn).toBeDisabled()
  })

  it('enables Generate House Lens by Q&A once all six fields are filled', () => {
    render(
      <InterviewStep
        workspaceId="w1"
        workspaceName="Acme"
        sampleLens={makeLens()}
        qaLens={null}
        interview={makeInterview({
          captured_answers: {
            brand_voice: 'a',
            target_audience: 'a',
            topics_covered: 'a',
            tone_style: 'a',
            editorial_perspective: 'a',
            content_goals: 'a',
          },
        })}
        onInterviewUpdated={vi.fn()}
        onQaLensGenerated={vi.fn()}
      />
    )
    const btn = screen.getByRole('button', {
      name: /generate house lens by q&a/i,
    })
    expect(btn).toBeEnabled()
  })

  it('hides the re-extract button when no transcript is stored', () => {
    render(
      <InterviewStep
        workspaceId="w1"
        workspaceName="Acme"
        sampleLens={makeLens()}
        qaLens={null}
        interview={makeInterview({ transcript: null })}
        onInterviewUpdated={vi.fn()}
        onQaLensGenerated={vi.fn()}
      />
    )
    expect(
      screen.queryByText(/re-extract from stored transcript/i)
    ).not.toBeInTheDocument()
  })

  it('shows the re-extract button when a transcript is already stored on the row', () => {
    render(
      <InterviewStep
        workspaceId="w1"
        workspaceName="Acme"
        sampleLens={makeLens()}
        qaLens={null}
        interview={makeInterview({ transcript: 'previously pasted text' })}
        onInterviewUpdated={vi.fn()}
        onQaLensGenerated={vi.fn()}
      />
    )
    expect(
      screen.getByText(/re-extract from stored transcript/i)
    ).toBeInTheDocument()
  })

  it.todo('extract on partially-filled form opens the merge dialog')
  it.todo(
    'AM mutating an extracted field clears the AI-extracted badge on first keystroke'
  )
  it.todo('saving questions PATCHes /api/clients/[id]/interview')
})
