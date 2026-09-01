/**
 * ENG-478 U4 — the walk-through, and the two ways it can be complete but unusable.
 *
 * The behavioural assertions here are the ones a screenshot cannot make: that answering advances,
 * that going back does not lose what came after it, that ONE submit carries the whole set, and that
 * the free-text escape and Skip produce answers the server schema will actually accept.
 *
 * jsdom reports `hover: hover` and has no layout, so it cannot see the phone defects — those are
 * asserted against the markup contract instead (the classes `globals.css` keys its container query
 * to, and the permanent-on-touch opacity). A desktop browser squeezed to 390px would ALSO hide
 * them, which is why the build order says verify on a device.
 */

import { describe, expect, it, vi } from 'vitest'
import { render, screen, fireEvent, act } from '@testing-library/react'

import { createRef } from 'react'

import {
  ClarifyingQuestions,
  type ClarifyingQuestionsHandle,
} from '../ClarifyingQuestions'
import {
  clarifyingAnswerSetSchema,
  type ClarifyingQuestion,
} from '@/lib/agent/clarifying-questions'

const QUESTIONS: ClarifyingQuestion[] = [
  { question: 'Which angle should I take?', options: ['The regulatory angle', 'What it costs'] },
  { question: 'How long should it run?', options: ['About 600 words', 'About 1,000 words'] },
  { question: 'Where does it go first?', options: ['The site', 'LinkedIn'] },
]

describe('ClarifyingQuestions', () => {
  it('shows one question at a time and advances on an answer', () => {
    render(<ClarifyingQuestions questions={QUESTIONS} onSubmit={vi.fn()} />)

    expect(screen.getByText('Which angle should I take?')).toBeTruthy()
    expect(screen.queryByText('How long should it run?')).toBeNull()
    expect(screen.getByText('1 of 3')).toBeTruthy()

    fireEvent.click(screen.getByText('The regulatory angle'))

    expect(screen.getByText('How long should it run?')).toBeTruthy()
    expect(screen.getByText('2 of 3')).toBeTruthy()
  })

  it('submits ONCE, with the whole set, on the last answer', () => {
    const onSubmit = vi.fn()
    render(<ClarifyingQuestions questions={QUESTIONS} onSubmit={onSubmit} />)

    fireEvent.click(screen.getByText('The regulatory angle'))
    fireEvent.click(screen.getByText('About 1,000 words'))
    expect(onSubmit).not.toHaveBeenCalled()

    fireEvent.click(screen.getByText('LinkedIn'))

    // D2a — one submit, one wake-up. Nothing is sent partway.
    expect(onSubmit).toHaveBeenCalledTimes(1)
    const answers = onSubmit.mock.calls[0][0]
    expect(answers).toHaveLength(3)
    // And it is a shape the server will accept, which is the whole point of asserting it here.
    expect(clarifyingAnswerSetSchema.safeParse(answers).success).toBe(true)
    expect(answers.map((answer: { answer: string }) => answer.answer)).toEqual([
      'The regulatory angle',
      'About 1,000 words',
      'LinkedIn',
    ])
  })

  it('lets an earlier answer be changed without re-walking the rest', () => {
    const onSubmit = vi.fn()
    render(<ClarifyingQuestions questions={QUESTIONS} onSubmit={onSubmit} />)

    fireEvent.click(screen.getByText('The regulatory angle'))
    fireEvent.click(screen.getByText('About 1,000 words'))

    // The answered strip is the review step — there is no separate confirm.
    fireEvent.click(screen.getByText('Which angle should I take? →'))
    expect(screen.getByText('Which angle should I take?')).toBeTruthy()

    fireEvent.click(screen.getByText('What it costs'))

    // Answering the changed question returns to the first still-unanswered one, NOT to the start.
    expect(screen.getByText('Where does it go first?')).toBeTruthy()
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('carries a free-text answer through the escape row', () => {
    const onSubmit = vi.fn()
    render(<ClarifyingQuestions questions={[QUESTIONS[0]]} onSubmit={onSubmit} />)

    fireEvent.click(screen.getByText('Something else…'))
    fireEvent.change(screen.getByPlaceholderText('Answer in your own words…'), {
      target: { value: 'Both, but lead on the fines' },
    })
    fireEvent.click(screen.getByText('Send'))

    expect(onSubmit).toHaveBeenCalledWith([{
      questionIndex: 0,
      source: 'free_text',
      optionIndex: null,
      answer: 'Both, but lead on the fines',
    }])
  })

  it('offers no skip on a single question', () => {
    render(<ClarifyingQuestions questions={[QUESTIONS[0]]} onSubmit={vi.fn()} />)
    // D11 — Skip appears from question two onward; a one-question ask has nothing to skip TO.
    expect(screen.queryByText('Skip the rest')).toBeNull()
  })

  it('submits exactly once when the last answer lands', () => {
    const onSubmit = vi.fn()
    render(<ClarifyingQuestions questions={[QUESTIONS[0]]} onSubmit={onSubmit} />)

    fireEvent.click(screen.getByText('The regulatory angle'))

    // The submit used to run inside a `setAnswers` updater, which React double-invokes under
    // StrictMode — so the final answer POSTed twice and the second came back as
    // "Could not send your answers" AFTER a successful send.
    expect(onSubmit).toHaveBeenCalledTimes(1)
  })

  it('answers the current question from the composer, through the same path as a click', () => {
    const onSubmit = vi.fn()
    const ref = createRef<ClarifyingQuestionsHandle>()
    render(<ClarifyingQuestions ref={ref} questions={QUESTIONS} onSubmit={onSubmit} />)

    fireEvent.click(screen.getByText('The regulatory angle'))
    // D4 — typing in the normal message box answers whatever is on screen. Same `commit`, no
    // second code path, and it must land on the CURRENT step rather than the first.
    // `act` because a bare ref call is not an event; in ChatPanel this runs inside `handleSend`,
    // which React batches for us.
    let accepted = false
    act(() => { accepted = ref.current!.answerCurrent('roughly 900 words') })
    expect(accepted).toBe(true)

    expect(screen.getByText('Where does it go first?')).toBeTruthy()
    fireEvent.click(screen.getByText('LinkedIn'))
    expect(onSubmit.mock.calls[0][0][1]).toEqual({
      questionIndex: 1, source: 'free_text', optionIndex: null, answer: 'roughly 900 words',
    })
  })

  it('refuses a composer answer when the task is someone else\'s', () => {
    const ref = createRef<ClarifyingQuestionsHandle>()
    render(
      <ClarifyingQuestions ref={ref} questions={QUESTIONS} state="locked" onSubmit={vi.fn()} />,
    )
    let accepted = true
    act(() => { accepted = ref.current!.answerCurrent('let me in') })
    expect(accepted).toBe(false)
  })

  it('marks the remainder skipped rather than dropping it', () => {
    const onSubmit = vi.fn()
    render(<ClarifyingQuestions questions={QUESTIONS} onSubmit={onSubmit} />)

    fireEvent.click(screen.getByText('The regulatory angle'))
    fireEvent.click(screen.getByText('Skip the rest'))

    const answers = onSubmit.mock.calls[0][0]
    // Every question is accounted for. Omitting the skipped ones would let the model quietly
    // invent an answer the operator never gave and present it as theirs.
    expect(answers).toHaveLength(3)
    expect(answers[1]).toEqual({
      questionIndex: 1, source: 'skipped', optionIndex: null, answer: '',
    })
    expect(clarifyingAnswerSetSchema.safeParse(answers).success).toBe(true)
  })

  it('cannot be answered when the task belongs to someone else', () => {
    const onSubmit = vi.fn()
    render(
      <ClarifyingQuestions
        questions={QUESTIONS}
        state="locked"
        ownerName="Shiwei"
        onSubmit={onSubmit}
      />,
    )
    fireEvent.click(screen.getByText('The regulatory angle'))
    expect(onSubmit).not.toHaveBeenCalled()
    expect(screen.getByText(/Only Shiwei can answer this/)).toBeTruthy()
  })

  it('tells the caller which step is showing, so the composer can say where a reply lands', () => {
    const onStepChange = vi.fn()
    render(
      <ClarifyingQuestions questions={QUESTIONS} onSubmit={vi.fn()} onStepChange={onStepChange} />,
    )
    expect(onStepChange).toHaveBeenLastCalledWith({ index: 0, total: 3 })

    fireEvent.click(screen.getByText('The regulatory angle'))
    // D4 — the composer is never locked, so it has to name the step a typed reply will answer.
    expect(onStepChange).toHaveBeenLastCalledWith({ index: 1, total: 3 })
  })

  // ─── The phone contract. jsdom cannot see layout, so assert the hooks globals.css keys to. ───

  it('gives every tappable row the class the 44px container rule keys to', () => {
    const { container } = render(
      <ClarifyingQuestions questions={QUESTIONS} onSubmit={vi.fn()} />,
    )
    for (const option of container.querySelectorAll('button[data-option]')) {
      expect(option.className).toContain('cq-tap-target')
    }
  })

  it('never hides an affordance behind hover alone', () => {
    const { container } = render(
      <ClarifyingQuestions questions={QUESTIONS} onSubmit={vi.fn()} />,
    )
    fireEvent.click(screen.getByText('The regulatory angle'))

    // The chevron and the "change" link are opacity-0 until hover on a pointer device. On touch
    // there is no hover, so both must be forced visible — or the rows read as inert and the
    // component is complete and unusable, which is exactly what ENG-439's dead Reject button was.
    const hidden = Array.from(container.querySelectorAll('[class*="opacity-0"]'))
    expect(hidden.length).toBeGreaterThan(0)
    for (const element of hidden) {
      expect(element.className).toContain('[@media(hover:none)]:opacity-100')
    }
  })

  it('marks the keyboard hints so a narrow column can drop them entirely', () => {
    const { container } = render(
      <ClarifyingQuestions questions={QUESTIONS} onSubmit={vi.fn()} />,
    )
    // No keyboard on a phone, and at 390px these wrapped to three lines and pushed the options off
    // screen. Removed by the container query, not shrunk.
    expect(container.querySelector('.cq-key-hints')).toBeTruthy()
  })
})
