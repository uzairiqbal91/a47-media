/**
 * Tests for `<PipelineStepper>` (U9 scaffolding).
 *
 * Covers:
 *   - `computeMaxStepReached` per pipeline state (no sample / sample only /
 *     answers captured / Q&A done)
 *   - All four step titles render
 *   - Active step renders the U10/U11 placeholder content
 *   - Click on a reachable step updates the active step
 *   - Click on a locked step is a no-op (button is disabled by accordion)
 */
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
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
   * The placeholder breaks its text across a `<strong>` + text node. Custom
   * matcher walks the descendant text content to find the combined string.
   */
  function placeholderTextMatcher(re: RegExp) {
    return (_content: string, node: Element | null) => {
      if (!node) return false
      // Avoid the parent `<p>` matching its own children's combined text — pick
      // only the leaf that actually contains the regex when serialised, which
      // for these split nodes is the wrapper <p>.
      const own = (node.textContent ?? '').replace(/\s+/g, ' ').trim()
      if (!re.test(own)) return false
      // Only assert on the wrapper <p>, never on ancestors that also contain
      // the text (the dashed div, the accordion, the layout).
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

  it('makes Sample the active step on a brand-new client (no sample lens yet)', () => {
    renderWith()
    expect(
      screen.getByText(
        placeholderTextMatcher(/SAMPLE step content will be implemented in U10/i)
      )
    ).toBeInTheDocument()
  })

  it('locks steps beyond maxStepReached (Interview button disabled when no sample)', () => {
    renderWith()
    // The Interview step header button is rendered but disabled because
    // index 1 > maxStepReached (0). `getAllByRole` because the accordion
    // renders the same accessible-name fragment in multiple buttons (circle +
    // title) — we pick the wrapper button that contains the description.
    const interviewBtns = screen.getAllByRole('button', { name: /interview/i })
    expect(interviewBtns.length).toBeGreaterThan(0)
    // Every Interview button on this step row is disabled when locked.
    interviewBtns.forEach(btn => expect(btn).toBeDisabled())
  })

  it('unlocks Interview once a sample lens exists', () => {
    renderWith({ sampleLens: makeLens() })
    expect(
      screen.getByText(
        placeholderTextMatcher(/INTERVIEW step content will be implemented in U10/i)
      )
    ).toBeInTheDocument()
  })

  it('lets the user click back to a previously reached step', () => {
    renderWith({ sampleLens: makeLens() })
    // currentStepIndex starts at 1 (Interview is active). Click the Sample
    // header to navigate back.
    const sampleBtn = screen.getByRole('button', { name: /sample lens/i })
    fireEvent.click(sampleBtn)
    expect(
      screen.getByText(
        placeholderTextMatcher(/SAMPLE step content will be implemented in U10/i)
      )
    ).toBeInTheDocument()
  })

  it('uses U11 placeholder text for the Master step', () => {
    renderWith({ sampleLens: makeLens(), qaLens: makeLens() })
    expect(
      screen.getByText(
        placeholderTextMatcher(/MASTER step content will be implemented in U11/i)
      )
    ).toBeInTheDocument()
  })
})
