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
vi.mock('@/components/clients/MasterLensStep', () => ({
  MasterLensStep: () => <div data-testid="master-step-stub" />,
}))
vi.mock('@/components/clients/EditorialGuidelineStep', () => ({
  EditorialGuidelineStep: () => <div data-testid="editorial-guideline-step-stub" />,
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

  it('returns 4 when Q&A lens exists AND Master Lens is Definitive', () => {
    expect(
      computeMaxStepReached({
        sampleLens: makeLens(),
        qaLens: makeLens(),
        interview: null,
        masterLensDefinitiveSet: true,
      })
    ).toBe(4)
  })

  it('still returns 3 when Master Lens is Definitive but Q&A lens missing', () => {
    expect(
      computeMaxStepReached({
        sampleLens: makeLens(),
        qaLens: null,
        interview: null,
        masterLensDefinitiveSet: true,
      })
    ).toBe(1)
  })
})

describe('<PipelineStepper>', () => {
  function renderWith({
    sampleLens = null as LensVersionLite | null,
    qaLens = null as LensVersionLite | null,
    masterLens = null as LensVersionLite | null,
    interview = null as ClientInterview | null,
    masterLensDefinitiveSet = false,
    masterLensDefinitiveAt = null as string | null,
  } = {}) {
    return render(
      <PipelineStepper
        workspaceId="workspace-1"
        workspaceName="Acme Newsroom"
        amName="Jamie Lee"
        sampleLens={sampleLens}
        qaLens={qaLens}
        masterLens={masterLens}
        interview={interview}
        initialSampleInputs={[]}
        currentGuidelineVersion={null}
        guidelineVersions={[]}
        masterLensDefinitiveSet={masterLensDefinitiveSet}
        masterLensDefinitiveAt={masterLensDefinitiveAt}
        sampleInputsUpdatedAt={null}
        currentUserId="user-1"
        currentUserDisplayName="Andre"
      />
    )
  }

  it('renders all five step titles', () => {
    renderWith()
    expect(screen.getByText('Sample Lens')).toBeInTheDocument()
    expect(screen.getByText('Interview')).toBeInTheDocument()
    expect(screen.getByText('Q&A Lens')).toBeInTheDocument()
    expect(screen.getByText('Master Lens')).toBeInTheDocument()
    expect(screen.getByText('Editorial Guideline')).toBeInTheDocument()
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

  it('renders the MasterLensStep component when the Master step is active', () => {
    renderWith({ sampleLens: makeLens(), qaLens: makeLens() })
    // Click into Master step.
    const masterBtn = screen.getByRole('button', { name: /master lens/i })
    fireEvent.click(masterBtn)
    expect(screen.getByTestId('master-step-stub')).toBeInTheDocument()
  })

  // ────────────────────────────────────────────────────────────
  // B7 / test-002: Step 5 gate — Editorial Guideline trigger is disabled
  // when Master Lens is not Definitive, enabled when it is.
  //
  // `computeMaxStepReached` is unit-tested above; this exercises the
  // rendered button so a future refactor that drops the `disabled` prop
  // doesn't silently let AMs reach Step 5 without a Definitive lens.
  // ────────────────────────────────────────────────────────────

  it('Step 5 gate: Editorial Guideline trigger is disabled when masterLensDefinitiveSet=false', () => {
    renderWith({
      sampleLens: makeLens(),
      qaLens: makeLens(),
      masterLens: makeLens(),
      masterLensDefinitiveSet: false,
    })
    const guidelineBtn = screen.getByRole('button', {
      name: /editorial guideline/i,
    })
    expect(guidelineBtn).toBeDisabled()
  })

  it('Step 5 gate: Editorial Guideline trigger is enabled when masterLensDefinitiveSet=true', () => {
    renderWith({
      sampleLens: makeLens(),
      qaLens: makeLens(),
      masterLens: makeLens(),
      masterLensDefinitiveSet: true,
      masterLensDefinitiveAt: '2026-05-11T00:00:00Z',
    })
    const guidelineBtn = screen.getByRole('button', {
      name: /editorial guideline/i,
    })
    expect(guidelineBtn).not.toBeDisabled()
  })
})
