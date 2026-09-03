/**
 * ENG-485 — the guided walk-through on a surface with no agent behind it.
 *
 * Two behaviours, and they are the two acceptance criteria most likely to be quietly lost:
 *
 *   - "if question generation fails, the surface falls back to the plain form silently — it never
 *     errors the page". So this component has no error state at all. Every failure calls
 *     `onUnavailable` and renders nothing, and the test for that is that no error text ever appears.
 *   - "closing the page mid-flow loses nothing that was already answered". A failed COMPOSE is the
 *     sharp edge: the operator has answered, and returning nothing would lose work at the one
 *     moment the friction had already been spent.
 */
import * as React from 'react'
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react'

import { GuidedQuestionFlow } from '../GuidedQuestionFlow'

const QUESTIONS = [
  { question: 'What should this write about?', options: ['UAE regulation', 'Earnings'] },
  { question: 'What angle?', options: ['Explainer', 'Analysis'] },
]

const fetchMock = vi.fn()

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

function renderFlow(props: Partial<React.ComponentProps<typeof GuidedQuestionFlow>> = {}) {
  const onComposed = vi.fn()
  const onUnavailable = vi.fn()
  render(
    <GuidedQuestionFlow
      workspaceId="w1"
      surface="automation_instruction"
      onComposed={onComposed}
      onUnavailable={onUnavailable}
      {...props}
    />,
  )
  return { onComposed, onUnavailable }
}

/** Answers both questions by clicking the first option each time. */
async function answerBothByClicking() {
  fireEvent.click(await screen.findByText('UAE regulation'))
  fireEvent.click(await screen.findByText('Explainer'))
}

describe('when questions arrive', () => {
  it('asks the endpoint once and walks the operator through them', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ available: true, questions: QUESTIONS }),
    })

    renderFlow()

    expect(await screen.findByText('What should this write about?')).toBeTruthy()
    // The second question is not on screen yet — one at a time is the shared component's contract.
    expect(screen.queryByText('What angle?')).toBeNull()

    const body = JSON.parse(fetchMock.mock.calls[0][1].body as string)
    expect(body.action).toBe('questions')
    expect(body.surface).toBe('automation_instruction')
  })

  it('composes the answers and hands the text back', async () => {
    fetchMock
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ available: true, questions: QUESTIONS }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ text: 'Every weekday, cover UAE regulation.', source: 'model' }),
      })

    const { onComposed } = renderFlow()
    await answerBothByClicking()

    await waitFor(() =>
      expect(onComposed).toHaveBeenCalledWith('Every weekday, cover UAE regulation.'),
    )
  })

  it('uses ONE flow id for both calls, so the two log lines join', async () => {
    // A regenerated id would make every completed flow look like an abandoned one plus an
    // orphaned answer — which is exactly the number ENG-514 is trying to read.
    fetchMock
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ available: true, questions: QUESTIONS }),
      })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ text: 'ok' }) })

    renderFlow()
    await answerBothByClicking()

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
    const first = JSON.parse(fetchMock.mock.calls[0][1].body as string)
    const second = JSON.parse(fetchMock.mock.calls[1][1].body as string)
    expect(second.flow_id).toBe(first.flow_id)
    expect(first.flow_id).toBeTruthy()
  })

  it('passes the section key through on the interview surface', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ available: true, questions: QUESTIONS }),
    })

    renderFlow({ surface: 'interview_section', sectionKey: 'tone_style' })

    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(JSON.parse(fetchMock.mock.calls[0][1].body as string).section_key).toBe('tone_style')
  })
})

describe('when it cannot ask', () => {
  it('reports unavailable and renders no error when the endpoint declines', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ available: false }) })

    const { onUnavailable } = renderFlow()

    await waitFor(() => expect(onUnavailable).toHaveBeenCalledTimes(1))
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.queryByText(/fail/i)).toBeNull()
    expect(screen.queryByText(/error/i)).toBeNull()
  })

  it('reports unavailable on a non-200', async () => {
    fetchMock.mockResolvedValue({ ok: false, json: async () => ({ error: 'boom' }) })
    const { onUnavailable } = renderFlow()
    await waitFor(() => expect(onUnavailable).toHaveBeenCalledTimes(1))
  })

  it('reports unavailable when the network throws', async () => {
    fetchMock.mockRejectedValue(new Error('offline'))
    const { onUnavailable } = renderFlow()
    await waitFor(() => expect(onUnavailable).toHaveBeenCalledTimes(1))
  })

  it('reports unavailable on an empty question list', async () => {
    // `available: true` with nothing in it would otherwise render a walk-through of zero steps.
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ available: true, questions: [] }) })
    const { onUnavailable } = renderFlow()
    await waitFor(() => expect(onUnavailable).toHaveBeenCalledTimes(1))
  })
})

describe('when composing fails', () => {
  it('hands back the operator\'s own answers rather than nothing', async () => {
    fetchMock
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ available: true, questions: QUESTIONS }),
      })
      .mockRejectedValueOnce(new Error('503'))

    const { onComposed } = renderFlow()
    await answerBothByClicking()

    await waitFor(() => expect(onComposed).toHaveBeenCalledWith('UAE regulation. Explainer.'))
  })

  it('hands back the answers when compose 400s', async () => {
    fetchMock
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ available: true, questions: QUESTIONS }),
      })
      .mockResolvedValueOnce({ ok: false, json: async () => ({ error: 'malformed answers' }) })

    const { onComposed } = renderFlow()
    await answerBothByClicking()

    await waitFor(() => expect(onComposed).toHaveBeenCalledWith('UAE regulation. Explainer.'))
  })

  it('hands back the answers when the composed text comes back empty', async () => {
    fetchMock
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ available: true, questions: QUESTIONS }),
      })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ text: '  ' }) })

    const { onComposed } = renderFlow()
    await answerBothByClicking()

    await waitFor(() => expect(onComposed).toHaveBeenCalledWith('UAE regulation. Explainer.'))
  })
})

describe('the escape hatch', () => {
  it('renders the caller\'s footer alongside the questions', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ available: true, questions: QUESTIONS }),
    })

    renderFlow({ footer: <button type="button">I&apos;ll write it myself</button> })

    expect(await screen.findByText("I'll write it myself")).toBeTruthy()
  })
})


describe('the spinner cannot become permanent', () => {
  it('survives a parent re-render while the request is in flight', async () => {
    // Both call sites pass inline arrows, so `onUnavailable` changed identity on every parent
    // render. With it in the effect's dependency list the effect re-ran, its cleanup aborted the
    // request still in flight, and a `started` ref then blocked the retry — leaving "Writing a few
    // questions…" on screen forever, with no error and no fall-through to the plain form.
    let resolveFetch: ((value: unknown) => void) | null = null
    fetchMock.mockImplementation(
      () => new Promise((resolve) => { resolveFetch = resolve }),
    )

    function Parent() {
      const [, setTick] = React.useState(0)
      return (
        <>
          <button type="button" onClick={() => setTick((t) => t + 1)}>re-render</button>
          <GuidedQuestionFlow
            workspaceId="w1"
            surface="automation_instruction"
            // Inline arrows, exactly as the real call sites pass them.
            onComposed={() => {}}
            onUnavailable={() => {}}
          />
        </>
      )
    }

    render(<Parent />)
    // Re-render the parent a few times mid-flight.
    fireEvent.click(screen.getByText('re-render'))
    fireEvent.click(screen.getByText('re-render'))

    await act(async () => {
      resolveFetch?.({ ok: true, json: async () => ({ available: true, questions: QUESTIONS }) })
    })

    expect(await screen.findByText('What should this write about?')).toBeTruthy()
    // One question set asked for, not one per render.
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('shows the escape hatch WHILE the questions are being written', async () => {
    // It used to render only once questions had arrived, which put the escape behind the wait it
    // exists to escape from. On the onboarding gap that is the whole screen — no Cancel beside it.
    fetchMock.mockImplementation(() => new Promise(() => {}))

    renderFlow({ footer: <button type="button">I&apos;ll write it myself</button> })

    expect(screen.getByText('Writing a few questions…')).toBeTruthy()
    expect(screen.getByText("I'll write it myself")).toBeTruthy()
  })
})
