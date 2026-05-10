/**
 * Tests for `<PipelineStepper>` (U10 — steps 1-3 wired to real components,
 * step 4 remains a U11 placeholder).
 *
 * Covers:
 *   - `computeMaxStepReached` per pipeline state (no sample / sample only /
 *     answers captured / Q&A done)
 *   - All four step titles render
 *   - Each step slot renders its expected component (mocked) or placeholder
 *   - Click on a reachable step updates the active step
 *   - Click on a locked step is a no-op (button is disabled by accordion)
 */
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'

// Mock the three U10 step components with sentinels so this file stays a
// stepper-routing test, not an integration test of the real steps.
vi.mock('@/components/clients/SampleStep', () => ({
  SampleStep: () => <div data-testid="sample-step-stub" />,
}))
vi.mock('@/components/clients/InterviewStep', () => ({
  InterviewStep: () => <div data-testid="interview-step-stub" />,
}))
vi.mock('@/components/clients/QaLensStep', () => ({
  QaLensStep: () => <div data-testid="qa-step-stub" />,
}))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}))

import {
  PipelineStepper,
  computeMaxStepReached,
} from '@/components/clients/PipelineStepper'
import type { ClientInterview } from '@/types/database'
import type { LensVersionLite } from '@/components/clients/ClientDetailLayout'

// motion/react does its own setup — leave it real. WizardAccordion uses
// AnimatePresence; jsdom handles the no-op fine.

function makeLens(): LensVersionLite {
  return {
    lensId: 'lens-1',
    versionId: 'version-1',
    versionNumber: 1,
    jsonPayload: {},
  }
}

function makeInterview(
  capturedAnswers: Record<string, unknown> = {}
): ClientInterview {
  return {
    id: 'interview-1',
    client_workspace_id: 'workspace-1',
    am_user_id: 'am-1',
    interview_date: null,
    transcript: null,
    interview_question_set: {},
    captured_answers: capturedAnswers,
    field_origin_flags: {},
    created_at: '2026-05-09T12:00:00Z',
    updated_at: '2026-05-09T12:00:00Z',
    archived_at: null,
  }
}

describe('computeMaxStepReached', () => {
  it('returns 0 when no sample lens exists', () => {
    expect(
      computeMaxStepReached({
        sampleLens: null,
        qaLens: null,
        interview: null,
      })
    ).toBe(0)
  })

  it('returns 1 when sample lens exists but no captured answers', () => {
    expect(
      computeMaxStepReached({
        sampleLens: makeLens(),
        qaLens: null,
        interview: null,
      })
    ).toBe(1)
  })

  it('returns 1 when interview has only additional_notes (not a real answer)', () => {
    expect(
      computeMaxStepReached({
        sampleLens: makeLens(),
        qaLens: null,
        interview: makeInterview({ additional_notes: 'context note' }),
      })
    ).toBe(1)
  })

  it('returns 2 when interview has at least one captured non-notes answer', () => {
    expect(
      computeMaxStepReached({
        sampleLens: makeLens(),
        qaLens: null,
        interview: makeInterview({ q1: 'answer text' }),
      })
    ).toBe(2)
  })

  it('returns 3 when Q&A lens exists (regardless of answers)', () => {
    expect(
      computeMaxStepReached({
        sampleLens: makeLens(),
        qaLens: makeLens(),
        interview: null,
      })
    ).toBe(3)
  })
})

describe('<PipelineStepper>', () => {
  function renderWith({
    sampleLens = null as LensVersionLite | null,
    qaLens = null as LensVersionLite | null,
    masterLens = null as LensVersionLite | null,
    interview = null as ClientInterview | null,
  } = {}) {
    return render(
      <PipelineStepper
        workspaceId="workspace-1"
        workspaceName="Acme Newsroom"
        sampleLens={sampleLens}
        qaLens={qaLens}
        masterLens={masterLens}
        interview={interview}
      />
    )
  }

  /**
   * The Master placeholder breaks its text across a `<strong>` + text node.
   * Custom matcher walks the descendant text content to find the combined
   * string.
   */
  function placeholderTextMatcher(re: RegExp) {
    return (_content: string, node: Element | null) => {
      if (!node) return false
      const own = (node.textContent ?? '').replace(/\s+/g, ' ').trim()
      if (!re.test(own)) return false
      const childOwn = Array.from(node.children).some(c =>
        re.test((c.textContent ?? '').replace(/\s+/g, ' ').trim())
      )
      return !childOwn
    }
  }

  it('renders all four step titles', () => {
    renderWith()
    expect(screen.getByText('Sample Lens')).toBeInTheDocument()
    expect(screen.getByText('Interview')).toBeInTheDocument()
    expect(screen.getByText('Q&A Lens')).toBeInTheDocument()
    expect(screen.getByText('Master Lens')).toBeInTheDocument()
  })

  it('renders the SampleStep component as the active step on a brand-new client', () => {
    renderWith()
    expect(screen.getByTestId('sample-step-stub')).toBeInTheDocument()
  })

  it('locks steps beyond maxStepReached (Interview button disabled when no sample)', () => {
    renderWith()
    const interviewBtns = screen.getAllByRole('button', { name: /interview/i })
    expect(interviewBtns.length).toBeGreaterThan(0)
    interviewBtns.forEach(btn => expect(btn).toBeDisabled())
  })

  it('renders the InterviewStep component once a sample lens exists', () => {
    renderWith({ sampleLens: makeLens() })
    expect(screen.getByTestId('interview-step-stub')).toBeInTheDocument()
  })

  it('lets the user click back to a previously reached step', () => {
    renderWith({ sampleLens: makeLens() })
    // currentStepIndex starts at 1 (Interview is active). Click the Sample
    // header to navigate back.
    const sampleBtn = screen.getByRole('button', { name: /sample lens/i })
    fireEvent.click(sampleBtn)
    expect(screen.getByTestId('sample-step-stub')).toBeInTheDocument()
  })

  it('renders the QaLensStep component when the Q&A step is active', () => {
    // When both sample + qa exist, maxStepReached === 3 so the initial
    // active step is Master. Click into Q&A explicitly.
    renderWith({ sampleLens: makeLens(), qaLens: makeLens() })
    const qaBtn = screen.getByRole('button', { name: /q&a lens/i })
    fireEvent.click(qaBtn)
    expect(screen.getByTestId('qa-step-stub')).toBeInTheDocument()
  })

  it('still uses U11 placeholder text for the Master step', () => {
    renderWith({ sampleLens: makeLens(), qaLens: makeLens() })
    // Click into Master step.
    const masterBtn = screen.getByRole('button', { name: /master lens/i })
    fireEvent.click(masterBtn)
    expect(
      screen.getByText(
        placeholderTextMatcher(/MASTER step content will be implemented in U11/i)
      )
    ).toBeInTheDocument()
  })
})
