/**
 * ENG-303 U6 — the creation-sheet primitive and the submit contract (R8, R25, KTD2, KTD12).
 *
 * The behaviour under test is the one the customer meets when a generation is refused with
 * the keyboard up: the sheet stays, the reason renders inside it, and nothing times out.
 */
import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { CreationSheet } from '../CreationSheet'
import { submitAccepted, submitRefused, type SubmitResult } from '@/lib/dashboard/submit-result'

function Harness({ result }: { result: () => SubmitResult }) {
  const [open, setOpen] = useState(false)
  return (
    <CreationSheet
      open={open}
      onOpenChange={setOpen}
      title="New video"
      description="Describe the shot you want."
      triggerLabel="Create video"
    >
      {(submit) => (
        <button type="button" onClick={() => submit(async () => result())}>
          Generate
        </button>
      )}
    </CreationSheet>
  )
}

describe('submit-result contract', () => {
  it('carries the reason on a refusal', () => {
    expect(submitRefused('Not enough credits')).toEqual({
      accepted: false,
      reason: 'Not enough credits',
    })
  })

  it('never turns a reasonless refusal into an acceptance', () => {
    // A refusal with an empty message is still a refusal — the sheet has to stay open,
    // or the user watches their form vanish with nothing queued and nothing said.
    expect(submitRefused('').accepted).toBe(false)
    expect(submitRefused(undefined).accepted).toBe(false)

    const blank = submitRefused('   ')
    expect(blank.accepted).toBe(false)
    if (!blank.accepted) expect(blank.reason).toBeTruthy()
  })
})

describe('CreationSheet', () => {
  it('can keep an accepted intermediate submission open while clearing an earlier refusal', async () => {
    const user = userEvent.setup()

    function IntermediateHarness() {
      const [open, setOpen] = useState(true)
      const [attempt, setAttempt] = useState(0)
      return (
        <CreationSheet
          open={open}
          onOpenChange={setOpen}
          title="New image"
          description="Configure before generating."
          triggerLabel="Create image"
        >
          {(submit) => (
            <button
              type="button"
              onClick={() => submit(
                async () => attempt === 0 ? submitRefused('Configuration unavailable') : submitAccepted(),
                { dismissOnAccepted: false },
              ).then(() => setAttempt(previous => previous + 1))}
            >
              Configure
            </button>
          )}
        </CreationSheet>
      )
    }

    render(<IntermediateHarness />)
    await user.click(screen.getByRole('button', { name: 'Configure' }))
    expect(screen.getByRole('alert')).toHaveTextContent('Configuration unavailable')

    await user.click(screen.getByRole('button', { name: 'Configure' }))
    expect(screen.getByRole('dialog', { name: 'New image' })).toBeVisible()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('renders nothing of the form until the trigger is tapped', () => {
    render(<Harness result={submitAccepted} />)

    expect(screen.queryByRole('button', { name: 'Generate' })).not.toBeInTheDocument()
    const trigger = screen.getByRole('button', { name: 'Create video' })
    expect(trigger).toHaveTextContent('Create video')
    expect(trigger.className).not.toContain('shadow-')
  })

  it('uses the full-width sticky mobile action from the approved studio mockup', () => {
    render(<Harness result={submitAccepted} />)

    const trigger = screen.getByRole('button', { name: 'Create video' })
    expect(trigger).toHaveClass('inset-x-4', 'justify-center', 'rounded-xl')
    expect(trigger).not.toHaveClass('right-4', 'rounded-full')
  })

  it('renders its children when open', async () => {
    render(<Harness result={submitAccepted} />)

    await userEvent.click(screen.getByRole('button', { name: 'Create video' }))

    expect(await screen.findByRole('dialog', { name: 'New video' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Generate' })).toBeInTheDocument()
  })

  it('closes on an accepted submission (R9 / AE2)', async () => {
    render(<Harness result={submitAccepted} />)

    await userEvent.click(screen.getByRole('button', { name: 'Create video' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Generate' }))

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('stays open on a refusal and renders the reason inside itself (R25 / AE6)', async () => {
    render(<Harness result={() => submitRefused('Not enough credits')} />)

    await userEvent.click(screen.getByRole('button', { name: 'Create video' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Generate' }))

    const dialog = screen.getByRole('dialog')
    expect(dialog).toBeInTheDocument()
    const alert = screen.getByRole('alert')
    expect(alert).toHaveTextContent('Not enough credits')
    // Inside the sheet, not floating over it — a toast in the corner is exactly where
    // the keyboard and the tab bar both sit.
    expect(dialog).toContainElement(alert)
  })

  it('does not auto-dismiss the refusal', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })

    render(<Harness result={() => submitRefused('Not enough credits')} />)
    await user.click(screen.getByRole('button', { name: 'Create video' }))
    await user.click(await screen.findByRole('button', { name: 'Generate' }))

    await vi.advanceTimersByTimeAsync(30_000)

    expect(screen.getByRole('alert')).toHaveTextContent('Not enough credits')
    vi.useRealTimers()
  })

  it('clears a stale refusal when the sheet is reopened', async () => {
    render(<Harness result={() => submitRefused('Not enough credits')} />)

    await userEvent.click(screen.getByRole('button', { name: 'Create video' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Generate' }))
    expect(screen.getByRole('alert')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Close' }))
    await userEvent.click(screen.getByRole('button', { name: 'Create video' }))

    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('closes on its own close control, which carries an accessible name', async () => {
    render(<Harness result={submitAccepted} />)

    await userEvent.click(screen.getByRole('button', { name: 'Create video' }))
    await screen.findByRole('dialog')

    const close = screen.getByRole('button', { name: 'Close' })
    // The primitive's default was a 16px icon's own box.
    expect(close.className).toContain('h-11')
    expect(close.className).toContain('w-11')

    await userEvent.click(close)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('caps its height and scrolls internally rather than overflowing off the top', async () => {
    render(<Harness result={submitAccepted} />)

    await userEvent.click(screen.getByRole('button', { name: 'Create video' }))
    const dialog = await screen.findByRole('dialog')

    // `Test expectation`: the pixel outcome is CSS-only and unassertable under jsdom
    // with `css: false` — the viewport sweep covers it. What is assertable is that the
    // cap and the scroll region are wired at all; without them the `bottom` variant
    // supplies position and nothing else, and a long form leaves the screen upward.
    expect(dialog.className).toContain('mobile-sheet-cap')
    expect(dialog.querySelector('.overflow-y-auto')).not.toBeNull()
  })

  it('uses the rounded, divider-free mobile drawer treatment', async () => {
    render(<Harness result={submitAccepted} />)

    await userEvent.click(screen.getByRole('button', { name: 'Create video' }))
    const dialog = await screen.findByRole('dialog')

    expect(dialog.className).toContain('rounded-t-3xl')
    expect(dialog.querySelector('.border-b')).toBeNull()
  })

  it('returns the result to the caller rather than swallowing it', async () => {
    const seen: unknown[] = []

    function Capturing() {
      const [open, setOpen] = useState(true)
      return (
        <CreationSheet
          open={open}
          onOpenChange={setOpen}
          title="New video"
          description="Describe the shot you want."
          triggerLabel="Create video"
        >
          {(submit) => (
            <button
              type="button"
              onClick={async () => {
                seen.push(await submit(async () => submitRefused('Not enough credits')))
              }}
            >
              Generate
            </button>
          )}
        </CreationSheet>
      )
    }

    render(<Capturing />)
    await userEvent.click(await screen.findByRole('button', { name: 'Generate' }))

    expect(seen).toEqual([{ accepted: false, reason: 'Not enough credits' }])
  })
})
