/**
 * ENG-485 — creating an automation starts with questions; editing one never does.
 *
 * The risk here is not the happy path, it is the ways the guided step could become a GATE. An
 * operator must always be able to reach the plain instruction box: when the model is down, when
 * they simply know what they want to type, and when they are editing an automation that already
 * has an instruction they want to change one word of.
 *
 * The other assertion worth making is that nothing about an automation changed. The guided flow
 * produces the one string the empty box always wanted, and the save payload is the same one the
 * dialog has always sent.
 */
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react'

import { WorkspaceAutomationCreateDialog } from '../WorkspaceAutomationCreateDialog'

const flowMocks = vi.hoisted(() => ({ compose: null as null | ((text: string) => void) }))

/** Stands in for the walk-through: renders its footer, and lets a test drive its two outcomes. */
vi.mock('@/components/workspace/GuidedQuestionFlow', () => ({
  GuidedQuestionFlow: ({
    onComposed,
    onUnavailable,
    footer,
  }: {
    onComposed: (text: string) => void
    onUnavailable: () => void
    footer?: React.ReactNode
  }) => {
    flowMocks.compose = onComposed
    return (
      <div data-testid="guided-stub">
        <button type="button" onClick={() => onUnavailable()}>decline</button>
        {footer}
      </div>
    )
  },
}))

const fetchMock = vi.fn()

beforeEach(() => {
  vi.clearAllMocks()
  flowMocks.compose = null
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

const EXISTING = {
  id: 'a1',
  name: 'Daily roundup',
  selection_criteria: { instruction: 'Write the daily roundup.' },
  schedule_type: 'daily',
  schedule_time: '09:00:00',
  schedule_days: null,
  timezone: 'Asia/Dubai',
} as never

function renderDialog(props: Record<string, unknown> = {}) {
  const onSaved = vi.fn()
  render(
    <WorkspaceAutomationCreateDialog
      workspaceId="w1"
      open
      onOpenChange={vi.fn()}
      onSaved={onSaved}
      {...props}
    />,
  )
  return { onSaved }
}

describe('creating', () => {
  it('opens on the questions, not the empty box', () => {
    renderDialog()

    expect(screen.getByTestId('guided-stub')).toBeTruthy()
    expect(screen.queryByLabelText('Instruction')).toBeNull()
  })

  it('always offers the escape to the plain box', () => {
    renderDialog()

    fireEvent.click(screen.getByText(/write the instruction myself/))

    expect(screen.getByLabelText('Instruction')).toBeTruthy()
    expect(screen.queryByTestId('guided-stub')).toBeNull()
  })

  it('drops to the plain box silently when the question-writer declines', () => {
    renderDialog()

    fireEvent.click(screen.getByText('decline'))

    expect(screen.getByLabelText('Instruction')).toBeTruthy()
    // Nothing is said about a feature the operator never asked for.
    expect(screen.queryByText(/could not/i)).toBeNull()
    expect(screen.queryByText(/unavailable/i)).toBeNull()
    // And no dead "Back to the questions" pointing at a flow that just refused.
    expect(screen.queryByText(/Back to the questions/)).toBeNull()
  })

  it('puts the composed instruction in the editable box, and does not save it', () => {
    const { onSaved } = renderDialog()

    act(() => flowMocks.compose?.('Every weekday, cover UAE regulation.'))

    const box = screen.getByLabelText('Instruction') as HTMLTextAreaElement
    expect(box.value).toBe('Every weekday, cover UAE regulation.')
    expect(onSaved).not.toHaveBeenCalled()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('lets the operator edit the composed instruction before saving', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ automation: { id: 'new' } }) })
    const { onSaved } = renderDialog()

    act(() => flowMocks.compose?.('Every weekday, cover UAE regulation.'))
    fireEvent.change(screen.getByLabelText('Instruction'), {
      target: { value: 'Every weekday, cover DFSA rulings.' },
    })
    await act(async () => {
      fireEvent.click(screen.getByText('Create automation'))
    })

    // The same POST the dialog always sent. Nothing about the automation data model changed.
    expect(fetchMock).toHaveBeenCalledWith('/api/automations', expect.objectContaining({ method: 'POST' }))
    const body = JSON.parse(fetchMock.mock.calls[0][1].body as string)
    expect(body.instruction).toBe('Every weekday, cover DFSA rulings.')
    expect(body.client_workspace_id).toBe('w1')
    await waitFor(() => expect(onSaved).toHaveBeenCalled())
  })

  it('offers a way back to the questions once there is an instruction', () => {
    renderDialog()
    act(() => flowMocks.compose?.('Something.'))

    fireEvent.click(screen.getByText(/Back to the questions/))
    expect(screen.getByTestId('guided-stub')).toBeTruthy()
  })
})

describe('editing', () => {
  it('opens straight on the filled-in box, with no questions', () => {
    renderDialog({ automation: EXISTING })

    expect(screen.queryByTestId('guided-stub')).toBeNull()
    const box = screen.getByLabelText('Instruction') as HTMLTextAreaElement
    expect(box.value).toBe('Write the daily roundup.')
  })

  it('never offers to re-run the questions over an existing instruction', () => {
    // Re-asking would replace the instruction of something already running on a schedule.
    renderDialog({ automation: EXISTING })
    expect(screen.queryByText(/Back to the questions/)).toBeNull()
  })

  it('still PATCHes the way it always did', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ automation: EXISTING }) })
    renderDialog({ automation: EXISTING })

    fireEvent.change(screen.getByLabelText('Instruction'), {
      target: { value: 'Write the weekly roundup.' },
    })
    await act(async () => {
      fireEvent.click(screen.getByText('Save changes'))
    })

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/automations/a1',
      expect.objectContaining({ method: 'PATCH' }),
    )
    const body = JSON.parse(fetchMock.mock.calls[0][1].body as string)
    expect(body.selection_criteria).toEqual({ instruction: 'Write the weekly roundup.' })
  })
})
