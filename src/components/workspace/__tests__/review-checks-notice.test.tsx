/**
 * ENG-892 — a reviewer sees "Auto-approved" and "Broke lesson X" before deciding, and silence when
 * there is nothing to say.
 */
import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { ReviewChecksNotice } from '../ReviewChecksNotice'

describe('ReviewChecksNotice', () => {
  it('says a plan-stamped piece was auto-approved and nobody reviewed it', () => {
    render(<ReviewChecksNotice approvedAutomatically lessonCheck={null} />)
    expect(screen.getByTestId('auto-approved-notice').textContent).toMatch(/Auto-approved.*Nobody reviewed this piece/)
  })

  it('names each broken lesson and the words that break it', () => {
    render(
      <ReviewChecksNotice
        lessonCheck={{
          status: 'flagged',
          describesCopy: true,
          failureReason: null,
          violations: [{ lesson: 'Never use hashtags in the caption.', quote: '#AI #Gemini' }],
        }}
      />,
    )
    expect(screen.getByText(/Broke lesson:/).parentElement?.textContent).toContain('Never use hashtags in the caption.')
    expect(screen.getByText(/Where:/).textContent).toContain('#AI #Gemini')
  })

  it('says an unrun check is not a pass', () => {
    render(<ReviewChecksNotice lessonCheck={{ status: 'unchecked', describesCopy: true, failureReason: 'x', violations: [] }} />)
    expect(screen.getByText(/could not be checked/)).toBeTruthy()
  })

  it('counts the lessons that could not be checked (PR #1257 r2, #6)', () => {
    render(<ReviewChecksNotice lessonCheck={{ status: 'unchecked', describesCopy: true, failureReason: 'lesson_check_incomplete', violations: [], uncheckedCount: 2 }} />)
    expect(screen.getByTestId('lessons-unchecked-count').textContent).toContain("2 of this client's lessons could not be checked on this piece.")
  })

  it('renders nothing for a clean, human-reviewed piece', () => {
    const { container } = render(
      <ReviewChecksNotice lessonCheck={{ status: 'passed', describesCopy: true, failureReason: null, violations: [] }} />,
    )
    expect(container.innerHTML).toBe('')
  })
})
