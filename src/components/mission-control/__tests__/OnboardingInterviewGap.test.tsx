/**
 * ENG-485 — the silent stall, and the screen that ends it.
 *
 * The bug being fixed is not a crash. A five-of-six extraction parks the chain as `needs_input`
 * naming the missing section — that has always worked — but ENG-477 deleted the component that
 * displayed it, so screen 3 sits on "Reading the transcript and building their voice guide…" and
 * polls every eight seconds for a guide the chain has already refused to build. Nothing times out.
 *
 * So the assertions that matter here are about REACHABILITY, not rendering: that the gap notice
 * displaces the spinner, that it names the section in words a client could read, that a person
 * with no working model behind them can still finish it, and that the chain is only re-started
 * when nothing is missing — because a chain started against a remaining gap can only park again.
 */
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, act, waitFor } from '@testing-library/react'

import { OnboardingInterviewGap } from '../OnboardingInterviewGap'

const routerMocks = vi.hoisted(() => ({ refresh: vi.fn(), push: vi.fn() }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: routerMocks.refresh, push: routerMocks.push }),
}))

/**
 * A stand-in whose two outcomes a test can drive.
 *
 * By default it DECLINES on mount, which is the no-model path — the bug fix that has to work with
 * no AI behind it. `flowMocks.compose` lets a test drive the other outcome instead.
 */
const flowMocks = vi.hoisted(() => ({
  compose: null as null | ((text: string) => void),
  autoDecline: true,
}))
vi.mock('@/components/workspace/GuidedQuestionFlow', () => ({
  GuidedQuestionFlow: ({
    onUnavailable,
    onComposed,
    footer,
  }: {
    onUnavailable: () => void
    onComposed: (text: string) => void
    footer?: React.ReactNode
  }) => {
    flowMocks.compose = onComposed
    if (flowMocks.autoDecline) onUnavailable()
    return <div data-testid="flow-stub">{footer}</div>
  },
}))

const fetchMock = vi.fn()

beforeEach(() => {
  vi.clearAllMocks()
  flowMocks.compose = null
  flowMocks.autoDecline = true
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

function ok(body: Record<string, unknown>) {
  return { ok: true, json: async () => body }
}

function renderGap(overrides: Partial<React.ComponentProps<typeof OnboardingInterviewGap>> = {}) {
  const onAllFilled = vi.fn()
  render(
    <OnboardingInterviewGap
      workspaceId="w1"
      workspaceName="Torchlight AI"
      interviewId="i1"
      missingSections={['tone_style']}
      onAllFilled={onAllFilled}
      {...overrides}
    />,
  )
  return { onAllFilled }
}

describe('naming the gap', () => {
  it('names the missing section in client-readable language, not a column name', () => {
    renderGap()

    expect(screen.getByText(/did not cover/)).toBeTruthy()
    expect(screen.getByText('Tone & Style')).toBeTruthy()
    // The raw column name is what a server message could only say before the labels were shared.
    expect(screen.queryByText(/tone_style/)).toBeNull()
  })

  it('renders nothing at all when no section is missing', () => {
    // The parent gates on this too, but a gap notice for a complete interview would be a screen
    // telling an operator to fix something that is not wrong.
    const { container } = render(
      <OnboardingInterviewGap
        workspaceId="w1"
        workspaceName="Torchlight AI"
        interviewId="i1"
        missingSections={[]}
        onAllFilled={vi.fn()}
      />,
    )
    expect(container.textContent).toBe('')
  })

  it('lists every missing section, and marks which one is next', () => {
    renderGap({ missingSections: ['tone_style', 'content_goals'] })

    expect(screen.getByText('Tone & Style')).toBeTruthy()
    expect(screen.getByText('Content Goals')).toBeTruthy()
    expect(screen.getByText('next')).toBeTruthy()
  })
})

describe('finishing it without a model', () => {
  it('offers a typing route from the start — the fix does not depend on the AI', () => {
    renderGap()
    expect(screen.getByText('Type it in myself')).toBeTruthy()
  })

  it('falls through to the textarea when the question-writer declines', () => {
    renderGap()

    fireEvent.click(screen.getByText(/Answer a few questions/))

    // No error, no mention of a suggestion engine — just the box.
    expect(screen.getByLabelText('Tone & Style')).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('saves a typed answer through the merge route, naming only its own section', async () => {
    fetchMock.mockResolvedValue(ok({ missing_sections: [] }))
    const { onAllFilled } = renderGap()

    fireEvent.click(screen.getByText('Type it in myself'))
    fireEvent.change(screen.getByLabelText('Tone & Style'), {
      target: { value: 'Warm and plain-spoken.' },
    })
    await act(async () => {
      fireEvent.click(screen.getByText('Save and build their voice guide'))
    })

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/clients/w1/interview/fill-gap',
      expect.objectContaining({ method: 'POST' }),
    )
    const body = JSON.parse(fetchMock.mock.calls[0][1].body as string)
    expect(body).toEqual({
      interview_id: 'i1',
      answers: { tone_style: 'Warm and plain-spoken.' },
    })
    await waitFor(() => expect(onAllFilled).toHaveBeenCalled())
  })

  it('will not submit an empty answer', () => {
    renderGap()
    fireEvent.click(screen.getByText('Type it in myself'))

    const button = screen.getByText('Save and build their voice guide') as HTMLButtonElement
    expect(button.disabled).toBe(true)
  })
})

describe('more than one gap', () => {
  it('asks for the next section instead of carrying on, and does not hand off yet', async () => {
    fetchMock.mockResolvedValue(ok({ missing_sections: ['content_goals'] }))
    const { onAllFilled } = renderGap({ missingSections: ['tone_style', 'content_goals'] })

    fireEvent.click(screen.getByText('Type it in myself'))
    fireEvent.change(screen.getByLabelText('Tone & Style'), { target: { value: 'Warm.' } })
    await act(async () => {
      fireEvent.click(screen.getByText('Save and continue'))
    })

    // The voice guide cannot be built yet — handing off here would land the operator on a screen
    // waiting for a chain that was never started.
    expect(onAllFilled).not.toHaveBeenCalled()
    await waitFor(() => expect(routerMocks.refresh).toHaveBeenCalled())
    await waitFor(() => expect(screen.getByText(/1 to go/)).toBeTruthy())
  })

  it('labels the last remaining section\'s button as the one that builds the guide', () => {
    renderGap({ missingSections: ['tone_style'] })
    fireEvent.click(screen.getByText('Type it in myself'))
    expect(screen.getByText('Save and build their voice guide')).toBeTruthy()
  })
})

describe('when saving fails', () => {
  it('says so and keeps the operator\'s text', async () => {
    fetchMock.mockResolvedValue({ ok: false, json: async () => ({ error: 'That did not save.' }) })
    renderGap()

    fireEvent.click(screen.getByText('Type it in myself'))
    fireEvent.change(screen.getByLabelText('Tone & Style'), { target: { value: 'Warm.' } })
    await act(async () => {
      fireEvent.click(screen.getByText('Save and build their voice guide'))
    })

    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy())
    // The answer they typed is still there to retry with. Losing it would be the second time this
    // screen took work away from someone.
    expect((screen.getByLabelText('Tone & Style') as HTMLTextAreaElement).value).toBe('Warm.')
  })

  it('refuses to save when there is no interview row to write to', async () => {
    renderGap({ interviewId: null })

    fireEvent.click(screen.getByText('Type it in myself'))
    fireEvent.change(screen.getByLabelText('Tone & Style'), { target: { value: 'Warm.' } })
    await act(async () => {
      fireEvent.click(screen.getByText('Save and build their voice guide'))
    })

    expect(fetchMock).not.toHaveBeenCalled()
    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy())
  })
})


describe('what the questions produce is READ before it is saved', () => {
  beforeEach(() => { flowMocks.autoDecline = false })

  it('puts the composed text in the editable box and saves nothing yet', async () => {
    // The composed paragraph is written by a model asked to infer what the client "plausibly would
    // have given", and `fill-gap` records it as the OPERATOR'S words — an input to the voice guide
    // that defines the client's brand. Saving prose nobody read, under a human's name, is the
    // provenance flag being wrong, not rounding safely.
    renderGap()
    fireEvent.click(screen.getByText(/Answer a few questions/))

    await act(async () => {
      flowMocks.compose?.('Warm and plain-spoken, never stiff.')
    })

    const box = screen.getByLabelText('Tone & Style') as HTMLTextAreaElement
    expect(box.value).toBe('Warm and plain-spoken, never stiff.')
    expect(fetchMock).not.toHaveBeenCalled()
    expect(screen.getByText(/This is what your answers say/)).toBeTruthy()
  })

  it('keeps the composed text when the save then fails', async () => {
    // The old path saved straight through, so a failed save dropped the operator into an EMPTY
    // textarea with a disabled button: three answered questions and the paragraph, gone.
    fetchMock.mockResolvedValue({ ok: false, json: async () => ({ error: 'nope' }) })
    renderGap()
    fireEvent.click(screen.getByText(/Answer a few questions/))
    await act(async () => { flowMocks.compose?.('Warm and plain-spoken.') })

    await act(async () => {
      fireEvent.click(screen.getByText('Save and build their voice guide'))
    })

    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy())
    expect((screen.getByLabelText('Tone & Style') as HTMLTextAreaElement).value)
      .toBe('Warm and plain-spoken.')
  })

  it('falls to an empty box, not a save, when every question was skipped', async () => {
    renderGap()
    fireEvent.click(screen.getByText(/Answer a few questions/))
    await act(async () => { flowMocks.compose?.('   ') })

    expect((screen.getByLabelText('Tone & Style') as HTMLTextAreaElement).value).toBe('')
    expect(fetchMock).not.toHaveBeenCalled()
    // No "here is what your answers say" over an empty box.
    expect(screen.queryByText(/This is what your answers say/)).toBeNull()
  })
})

describe('when the voice-guide chain does not start', () => {
  it('offers a restart instead of handing off to a screen that will bounce back', async () => {
    // `enqueueOnboardingChain` never throws — it reports `started: false`. Navigating anyway put
    // the operator on the voice screen, which bounces back here, where `building` is now
    // permanently true and no gap remains: the eternal spinner, rebuilt one layer up.
    fetchMock.mockResolvedValue(ok({ missing_sections: [], chain_started: false }))
    const { onAllFilled } = renderGap()

    fireEvent.click(screen.getByText('Type it in myself'))
    fireEvent.change(screen.getByLabelText('Tone & Style'), { target: { value: 'Warm.' } })
    await act(async () => {
      fireEvent.click(screen.getByText('Save and build their voice guide'))
    })

    await waitFor(() => expect(screen.getByTestId('interview-gap-chain-failed')).toBeTruthy())
    expect(onAllFilled).not.toHaveBeenCalled()
    expect(screen.getByText(/answers are saved/)).toBeTruthy()
  })

  it('retries through the existing retry route, then hands off', async () => {
    fetchMock
      .mockResolvedValueOnce(ok({ missing_sections: [], chain_started: false }))
      .mockResolvedValueOnce(ok({ ok: true, started: true }))
    const { onAllFilled } = renderGap()

    fireEvent.click(screen.getByText('Type it in myself'))
    fireEvent.change(screen.getByLabelText('Tone & Style'), { target: { value: 'Warm.' } })
    await act(async () => {
      fireEvent.click(screen.getByText('Save and build their voice guide'))
    })
    await waitFor(() => expect(screen.getByTestId('interview-gap-chain-failed')).toBeTruthy())

    await act(async () => {
      fireEvent.click(screen.getByText(/Build Torchlight AI/))
    })

    expect(fetchMock.mock.calls[1][0]).toBe('/api/clients/w1/onboarding/retry')
    expect(JSON.parse(fetchMock.mock.calls[1][1].body as string)).toEqual({ row: 'master_lens' })
    await waitFor(() => expect(onAllFilled).toHaveBeenCalled())
  })

  it('still hands off normally when the chain DID start', async () => {
    fetchMock.mockResolvedValue(ok({ missing_sections: [], chain_started: true }))
    const { onAllFilled } = renderGap()

    fireEvent.click(screen.getByText('Type it in myself'))
    fireEvent.change(screen.getByLabelText('Tone & Style'), { target: { value: 'Warm.' } })
    await act(async () => {
      fireEvent.click(screen.getByText('Save and build their voice guide'))
    })

    await waitFor(() => expect(onAllFilled).toHaveBeenCalled())
    expect(screen.queryByTestId('interview-gap-chain-failed')).toBeNull()
  })
})
