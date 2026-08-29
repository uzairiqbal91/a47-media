/**
 * ENG-439 U11 (R18, R19, R27) — rejecting a piece from a phone.
 *
 * The settled decision kept the reason REQUIRED — the endpoint 400s without one, and every
 * rejection feeds `recordRejectionLearning` — and made it cheap instead: six preset chips, each of
 * which submits on its own tap. So the two things worth proving are that the fast path never needs
 * the keyboard, and that the one reason carrying no meaning of its own cannot be submitted bare.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor, fireEvent, act } from '@testing-library/react'
import { RejectDialog } from '../RejectDialog'
import { composeRejectionReason, canSubmitRejection, REJECT_REASONS } from '../reject-reasons'
import { submitAccepted, submitRefused } from '@/lib/dashboard/submit-result'
import type { SubmitResult } from '@/lib/dashboard/submit-result'
import { setPhone } from './fixtures/viewport'


beforeEach(() => setPhone(true))
afterEach(() => setPhone(false))

function renderSheet(onConfirm = vi.fn(async () => submitAccepted()), onOpenChange = vi.fn()) {
  render(<RejectDialog open onOpenChange={onOpenChange} onConfirm={onConfirm} />)
  return { onConfirm, onOpenChange }
}

const chip = (label: string) => screen.getByRole('button', { name: label })
const submit = () => screen.getByRole('button', { name: /reject piece/i })

describe('the words the agent will learn from (R18)', () => {
  it('offers the six the product owner settled on', () => {
    renderSheet()
    for (const label of [
      'Wrong angle', 'Too long', 'Off-brand voice',
      'Facts look wrong', 'Weak sources', 'Something else',
    ]) {
      expect(chip(label)).toBeInTheDocument()
    }
  })

  it('sends the preset verbatim when nothing is typed', async () => {
    const { onConfirm } = renderSheet()
    fireEvent.click(chip('Wrong angle'))
    fireEvent.click(submit())
    await waitFor(() => expect(onConfirm).toHaveBeenCalledWith('Wrong angle'))
  })

  it('appends free text to the preset rather than replacing it', async () => {
    // The category AND the operator's own objection both reach the distiller.
    const { onConfirm } = renderSheet()
    fireEvent.click(chip('Too long'))
    fireEvent.change(screen.getByLabelText(/add anything else/i), {
      target: { value: 'three paragraphs of preamble' },
    })
    fireEvent.click(submit())
    await waitFor(() =>
      expect(onConfirm).toHaveBeenCalledWith('Too long — three paragraphs of preamble'),
    )
  })

  it('lets a chip be unpicked', () => {
    renderSheet()
    fireEvent.click(chip('Weak sources'))
    expect(chip('Weak sources')).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(chip('Weak sources'))
    expect(chip('Weak sources')).toHaveAttribute('aria-pressed', 'false')
  })
})

describe('"Something else" cannot be submitted bare (R27)', () => {
  it('blocks submission until a few words are given', () => {
    renderSheet()
    fireEvent.click(chip('Something else'))
    expect(submit()).toBeDisabled()
    expect(screen.getByText(/tells the agent nothing/i)).toBeInTheDocument()
  })

  it('sends only the operator’s words — its own label carries no meaning', async () => {
    const { onConfirm } = renderSheet()
    fireEvent.click(chip('Something else'))
    fireEvent.change(screen.getByLabelText(/say a little more/i), {
      target: { value: 'the client changed their mind about the campaign' },
    })
    fireEvent.click(submit())
    await waitFor(() =>
      expect(onConfirm).toHaveBeenCalledWith('the client changed their mind about the campaign'),
    )
  })

  it('leaves the five specific reasons on a single tap', () => {
    renderSheet()
    for (const label of ['Wrong angle', 'Too long', 'Off-brand voice', 'Facts look wrong', 'Weak sources']) {
      fireEvent.click(chip(label))
      expect(submit(), label).toBeEnabled()
    }
  })
})

describe('the keyboard never opens on the fast path (R18)', () => {
  it('does not autofocus the textarea on a phone', () => {
    renderSheet()
    expect(screen.getByLabelText(/add anything else/i)).not.toHaveFocus()
  })

  it('still autofocuses on desktop, where there is no keyboard to raise', () => {
    setPhone(false)
    renderSheet()
    expect(screen.getByLabelText(/add anything else/i)).toHaveFocus()
  })
})

describe('a refused rejection stays on screen (R19)', () => {
  it('renders the server’s reason inside the sheet and keeps it open', async () => {
    const onConfirm = vi.fn(async () => submitRefused('Compliance gate governs this workspace.'))
    const { onOpenChange } = renderSheet(onConfirm)

    fireEvent.click(chip('Wrong angle'))
    fireEvent.click(submit())

    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('Compliance gate governs this workspace.'),
    )
    expect(onOpenChange).not.toHaveBeenCalledWith(false)
  })

  it('closes only when the rejection is accepted', async () => {
    const { onOpenChange } = renderSheet()
    fireEvent.click(chip('Wrong angle'))
    fireEvent.click(submit())
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
  })
})

describe('every chip clears the 44px floor', () => {
  it('holds for all six', () => {
    renderSheet()
    for (const reason of REJECT_REASONS) {
      expect(chip(reason.label).className, reason.label).toContain('min-h-[44px]')
    }
  })
})

describe('composing the stored reason', () => {
  it.each([
    ['wrong_angle', '', 'Wrong angle'],
    ['wrong_angle', 'leads on the wrong story', 'Wrong angle — leads on the wrong story'],
    ['something_else', 'client changed their mind', 'client changed their mind'],
    ['something_else', '', ''],
    [null, 'freehand only', 'freehand only'],
  ])('%s + %s', (id, detail, expected) => {
    expect(composeRejectionReason(id, detail)).toBe(expected)
  })

  it('never yields an empty string for a submittable combination', () => {
    // The endpoint 400s on an empty reason, so the client gate and the server gate must agree.
    for (const reason of REJECT_REASONS) {
      const detail = reason.requiresDetail ? 'because' : ''
      expect(canSubmitRejection(reason.id, detail), reason.id).toBe(true)
      expect(composeRejectionReason(reason.id, detail).trim().length).toBeGreaterThan(0)
    }
  })
})

describe('the sheet cannot strand itself', () => {
  it('recovers when the handler THROWS rather than refusing', async () => {
    const onConfirm = vi.fn(async () => { throw new Error('network died') })
    renderSheet(onConfirm as never)
    fireEvent.click(chip('Wrong angle'))
    fireEvent.click(submit())

    await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument())
    // Not stuck on "Rejecting…" with no way out.
    expect(submit()).toBeEnabled()
  })

  it('leaves Cancel usable while a rejection is in flight', async () => {
    // It used to be `disabled={submitting}`. But `BottomSheet` and `Dialog` hand Radix the same
    // ungated `onOpenChange`, so an overlay tap and Escape closed the sheet anyway — the lock
    // removed the one exit a reader can see and left two they cannot. On a request that hangs,
    // that is a sheet with no visible way out.
    const onConfirm = vi.fn(() => new Promise<never>(() => {}))
    renderSheet(onConfirm as never)
    fireEvent.click(chip('Wrong angle'))
    fireEvent.click(submit())

    // The submit control renames itself while in flight, which is how we know we are in it.
    await waitFor(() => expect(screen.getByRole('button', { name: /rejecting/i })).toBeDisabled())
    expect(
      screen.getByRole('button', { name: /cancel/i }),
      'the only visible exit is locked while the request hangs',
    ).toBeEnabled()
  })

  it('drops a refusal that lands after the sheet moved to another piece', async () => {
    // Not the same as the reset below. This is one sheet DISMISSED mid-request and REOPENED for a
    // different piece before the first request answers: the reset already ran, so only dropping the
    // answer itself can keep it out. Escape and the overlay tap always allowed this; un-disabling
    // Cancel put the one discoverable control on the same path.
    let settle!: (result: SubmitResult) => void
    const onConfirm = vi.fn(() => new Promise<SubmitResult>((resolve) => { settle = resolve }))
    const onOpenChange = vi.fn()
    const { rerender } = render(<RejectDialog open onOpenChange={onOpenChange} onConfirm={onConfirm} />)
    fireEvent.click(chip('Wrong angle'))
    fireEvent.click(submit())
    await waitFor(() => expect(onConfirm).toHaveBeenCalled())

    // Dismiss, then open again for the NEXT piece.
    rerender(<RejectDialog open={false} onOpenChange={onOpenChange} onConfirm={onConfirm} />)
    rerender(<RejectDialog open onOpenChange={onOpenChange} onConfirm={onConfirm} />)
    onOpenChange.mockClear()

    await act(async () => { settle(submitRefused('Compliance gate governs THE FIRST piece.')) })

    expect(screen.queryByRole('alert'), 'piece 1’s refusal landed in piece 2’s sheet').toBeNull()
  })

  it('does not close the next piece’s sheet when the LAST one is accepted late', async () => {
    let settle!: (result: SubmitResult) => void
    const onConfirm = vi.fn(() => new Promise<SubmitResult>((resolve) => { settle = resolve }))
    const onOpenChange = vi.fn()
    const { rerender } = render(<RejectDialog open onOpenChange={onOpenChange} onConfirm={onConfirm} />)
    fireEvent.click(chip('Wrong angle'))
    fireEvent.click(submit())
    await waitFor(() => expect(onConfirm).toHaveBeenCalled())

    rerender(<RejectDialog open={false} onOpenChange={onOpenChange} onConfirm={onConfirm} />)
    rerender(<RejectDialog open onOpenChange={onOpenChange} onConfirm={onConfirm} />)
    onOpenChange.mockClear()

    await act(async () => { settle(submitAccepted()) })

    expect(
      onOpenChange,
      'the sheet the operator just opened was closed by the previous piece’s answer',
    ).not.toHaveBeenCalledWith(false)
  })

  it('does not carry a refusal into the next piece', async () => {
    // The ORDER is the test. An earlier version awaited the alert before dismissing, so the
    // close-only reset had already cleared it and the assertion held either way — it passed with
    // `if (open) return` restored at the top of the reset effect.
    //
    // The case the unconditional reset exists for is a resolution that lands AFTER the dismissal:
    // the refusal is written onto a closed sheet, where only a reset on the way back IN can catch
    // it. So hold the promise, dismiss, settle it, and only then reopen.
    let settle!: (result: SubmitResult) => void
    const onConfirm = vi.fn(() => new Promise<SubmitResult>((resolve) => { settle = resolve }))
    const { rerender } = render(<RejectDialog open onOpenChange={vi.fn()} onConfirm={onConfirm} />)
    fireEvent.click(chip('Wrong angle'))
    fireEvent.click(submit())
    await waitFor(() => expect(onConfirm).toHaveBeenCalled())

    rerender(<RejectDialog open={false} onOpenChange={vi.fn()} onConfirm={onConfirm} />)
    await act(async () => { settle(submitRefused('Compliance gate governs this workspace.')) })
    rerender(<RejectDialog open onOpenChange={vi.fn()} onConfirm={onConfirm} />)

    expect(
      screen.queryByRole('alert'),
      'the last piece’s refusal opened with the next one',
    ).toBeNull()
  })
})
