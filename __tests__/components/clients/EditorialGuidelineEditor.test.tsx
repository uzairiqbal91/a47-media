/**
 * Tests for `<EditorialGuidelineEditor>` (U6).
 *
 * Coverage:
 *   - Renders one accordion trigger per spec entry (19 — 15 sections + 4 appendices).
 *   - §13 fields render the "Handled offline" dashed placeholder.
 *   - readOnly disables every interactive control.
 *   - NEEDS_INTERVIEW counts surface as section badges when > 0.
 *   - Debounced save: typing in one field calls onPatch once after the window.
 *   - Debounced save: typing in two fields within the window batches into one call.
 *
 * Mounting note: the editor wraps every field in an Accordion, so we
 * need to expand the accordion items we want to interact with via the
 * trigger click. Radix Accordion in jsdom expands synchronously.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, act } from '@testing-library/react'
import { EditorialGuidelineEditor } from '@/components/clients/EditorialGuidelineEditor'
import { EDITORIAL_GUIDELINE_SECTION_SPEC } from '@/lib/clients/editorial-guideline-schema'
import type { EditorialGuidelinePayload } from '@/lib/clients/editorial-guideline-types'

// Minimal valid payload — empty sections, no question_set, no transcript.
function emptyPayload(): EditorialGuidelinePayload {
  return {
    schema_version: 1,
    sections: {},
    question_set: null,
    transcript_draft: null,
    last_extraction_at: null,
  }
}

function expandSection(sectionTitle: RegExp) {
  const trigger = screen.getByRole('button', { name: sectionTitle })
  fireEvent.click(trigger)
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('<EditorialGuidelineEditor>', () => {
  it('renders one accordion trigger per spec entry — including the four research sections', () => {
    render(
      <EditorialGuidelineEditor
        workspaceId="w1"
        guidelineId="g1"
        payload={emptyPayload()}
        version={1}
        onPatch={vi.fn()}
        onError={vi.fn()}
      />
    )
    // Radix Accordion triggers are role=button.
    const triggers = screen.getAllByRole('button')
    // Plus any Add buttons inside expanded sections — but nothing is
    // expanded yet, so trigger count == spec length.
    expect(triggers.length).toBe(EDITORIAL_GUIDELINE_SECTION_SPEC.length)
    // 15 original + §16–§19 (brand research, U17) + 4 appendices.
    expect(EDITORIAL_GUIDELINE_SECTION_SPEC.length).toBe(23)
  })

  it('renders the section number + title in each trigger', () => {
    render(
      <EditorialGuidelineEditor
        workspaceId="w1"
        guidelineId="g1"
        payload={emptyPayload()}
        version={1}
        onPatch={vi.fn()}
        onError={vi.fn()}
      />
    )
    expect(
      screen.getByRole('button', { name: /1\. Client identity/i })
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: /13\. Distribution/i })
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: /A\. What A47 commits to/i })
    ).toBeInTheDocument()
  })

  it('§13 fields render the "Handled offline" placeholder, not an input', () => {
    render(
      <EditorialGuidelineEditor
        workspaceId="w1"
        guidelineId="g1"
        payload={emptyPayload()}
        version={1}
        onPatch={vi.fn()}
        onError={vi.fn()}
      />
    )
    expandSection(/13\. Distribution/i)
    // Five §13 fields all rendered as the same "handled offline" prose.
    const placeholders = screen.getAllByText(
      /Handled offline by the technical team\./i
    )
    expect(placeholders.length).toBeGreaterThanOrEqual(5)
  })

  it('NEEDS_INTERVIEW count badge surfaces when section has > 0 NEEDS_INTERVIEW fields', () => {
    // §8 (Breaking news rules) defaults 5 fields to NEEDS_INTERVIEW per the
    // spec. With an empty payload we'll hit the defaultMarker fallback.
    render(
      <EditorialGuidelineEditor
        workspaceId="w1"
        guidelineId="g1"
        payload={emptyPayload()}
        version={1}
        onPatch={vi.fn()}
        onError={vi.fn()}
      />
    )
    // Search by partial — Radix concatenates label + chip text.
    expect(
      screen.getByRole('button', { name: /8\. Breaking news rules/i })
    ).toBeInTheDocument()
    // The badge text "5 needs interview" should be in the trigger.
    expect(screen.getByText(/5 needs interview/i)).toBeInTheDocument()
  })

  it('readOnly disables every interactive control in editable sections', () => {
    render(
      <EditorialGuidelineEditor
        workspaceId="w1"
        guidelineId="g1"
        payload={emptyPayload()}
        version={1}
        onPatch={vi.fn()}
        onError={vi.fn()}
        readOnly
      />
    )
    expandSection(/6\. Voice operational constraints/i)
    const inputs = screen
      .getAllByRole('textbox')
      .concat(screen.queryAllByRole('spinbutton'))
    for (const el of inputs) {
      expect(el).toBeDisabled()
    }
  })

  it('debounced save: one field touch → one onPatch call after the window', async () => {
    const onPatch = vi
      .fn()
      .mockResolvedValue({ version: 2, payload: emptyPayload() })
    render(
      <EditorialGuidelineEditor
        workspaceId="w1"
        guidelineId="g1"
        payload={emptyPayload()}
        version={1}
        onPatch={onPatch}
        onError={vi.fn()}
        debounceMs={1000}
      />
    )
    expandSection(/6\. Voice operational constraints/i)
    // Pick the first single_line_text input (§6 headline word count target).
    const input = document.getElementById(
      'field-section_6-headline_word_count_target'
    ) as HTMLInputElement
    fireEvent.change(input, { target: { value: '8-12' } })

    expect(onPatch).not.toHaveBeenCalled()

    await act(async () => {
      vi.advanceTimersByTime(1000)
    })

    expect(onPatch).toHaveBeenCalledTimes(1)
    const [patch, source] = onPatch.mock.calls[0]
    expect(source).toBe('am_inline')
    expect(patch).toEqual({
      section_6: {
        fields: {
          'section_6.headline_word_count_target': { value: '8-12' },
        },
      },
    })
  })

  it('debounced save: two field touches within the window batch into one call', async () => {
    const onPatch = vi
      .fn()
      .mockResolvedValue({ version: 2, payload: emptyPayload() })
    render(
      <EditorialGuidelineEditor
        workspaceId="w1"
        guidelineId="g1"
        payload={emptyPayload()}
        version={1}
        onPatch={onPatch}
        onError={vi.fn()}
        debounceMs={1000}
      />
    )
    expandSection(/6\. Voice operational constraints/i)
    const targetInput = document.getElementById(
      'field-section_6-headline_word_count_target'
    ) as HTMLInputElement
    fireEvent.change(targetInput, { target: { value: '8-12' } })
    await act(async () => {
      vi.advanceTimersByTime(400)
    })

    const maxInput = document.getElementById(
      'field-section_6-headline_word_count_max'
    ) as HTMLInputElement
    fireEvent.change(maxInput, { target: { value: '14' } })
    await act(async () => {
      vi.advanceTimersByTime(400)
    })

    // 800 ms total — still inside the window. No call yet.
    expect(onPatch).not.toHaveBeenCalled()

    await act(async () => {
      vi.advanceTimersByTime(1000)
    })

    expect(onPatch).toHaveBeenCalledTimes(1)
    const [patch] = onPatch.mock.calls[0]
    expect(patch).toEqual({
      section_6: {
        fields: {
          'section_6.headline_word_count_target': { value: '8-12' },
          'section_6.headline_word_count_max': { value: 14 },
        },
      },
    })
  })

  it('flush-on-unmount: fires the pending patch when the user navigates mid-debounce (B4 / rel-006)', async () => {
    const onPatch = vi
      .fn()
      .mockResolvedValue({ version: 2, payload: emptyPayload() })
    const { unmount } = render(
      <EditorialGuidelineEditor
        workspaceId="w1"
        guidelineId="g1"
        payload={emptyPayload()}
        version={1}
        onPatch={onPatch}
        onError={vi.fn()}
        debounceMs={1000}
      />
    )
    expandSection(/6\. Voice operational constraints/i)
    const input = document.getElementById(
      'field-section_6-headline_word_count_target'
    ) as HTMLInputElement
    fireEvent.change(input, { target: { value: '8-12' } })

    // Mid-debounce — saver hasn't fired yet
    await act(async () => {
      vi.advanceTimersByTime(200)
    })
    expect(onPatch).not.toHaveBeenCalled()

    // Unmount during the debounce window — flush should fire the patch
    unmount()
    expect(onPatch).toHaveBeenCalledTimes(1)
    const [patch, source] = onPatch.mock.calls[0]
    expect(source).toBe('am_inline')
    expect(patch).toEqual({
      section_6: {
        fields: {
          'section_6.headline_word_count_target': { value: '8-12' },
        },
      },
    })
  })

  it('flush-on-unmount: no fire when there is no pending patch', async () => {
    const onPatch = vi.fn()
    const { unmount } = render(
      <EditorialGuidelineEditor
        workspaceId="w1"
        guidelineId="g1"
        payload={emptyPayload()}
        version={1}
        onPatch={onPatch}
        onError={vi.fn()}
        debounceMs={1000}
      />
    )
    unmount()
    expect(onPatch).not.toHaveBeenCalled()
  })

  it('409 stale response routes to onError({type: "stale"})', async () => {
    const onPatch = vi.fn().mockResolvedValue({ stale: true, currentVersion: 5 })
    const onError = vi.fn()
    render(
      <EditorialGuidelineEditor
        workspaceId="w1"
        guidelineId="g1"
        payload={emptyPayload()}
        version={1}
        onPatch={onPatch}
        onError={onError}
        debounceMs={500}
      />
    )
    expandSection(/6\. Voice operational constraints/i)
    const input = document.getElementById(
      'field-section_6-headline_word_count_target'
    ) as HTMLInputElement
    fireEvent.change(input, { target: { value: '8-12' } })

    await act(async () => {
      vi.advanceTimersByTime(500)
    })

    expect(onError).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'stale' })
    )
  })

  it("adv-02: stale response re-arms pending patch so user's typing isn't lost", async () => {
    // Regression test for adv-02. The original flushSave drained
    // pendingPatchRef before the await; on stale the snapshot was lost
    // and a follow-up Reload wiped the AM's typing. The fix re-arms the
    // snapshot back into pendingPatchRef so the next flush re-sends it.
    let resolveFirst: ((v: { stale: true; currentVersion: number }) => void) | null = null
    const onPatch = vi
      .fn()
      // First call: hang until we manually resolve with stale.
      .mockImplementationOnce(
        () =>
          new Promise<{ stale: true; currentVersion: number }>(resolve => {
            resolveFirst = resolve
          }),
      )
      // Second call: succeed cleanly so the test can assert what was sent.
      .mockResolvedValueOnce({
        stale: false,
        version: 2,
        payload: emptyPayload(),
      })

    render(
      <EditorialGuidelineEditor
        workspaceId="w1"
        guidelineId="g1"
        payload={emptyPayload()}
        version={1}
        onPatch={onPatch}
        onError={vi.fn()}
        debounceMs={500}
      />,
    )

    expandSection(/6\. Voice operational constraints/i)
    const firstInput = document.getElementById(
      'field-section_6-headline_word_count_target',
    ) as HTMLInputElement
    fireEvent.change(firstInput, { target: { value: '8-12' } })

    // Fire the first debounced save; it hangs on the unresolved promise.
    await act(async () => {
      vi.advanceTimersByTime(500)
    })
    expect(onPatch).toHaveBeenCalledTimes(1)
    const firstCallPatch = onPatch.mock.calls[0][0]
    // Field keys in the patch shape are full dot-notation (sectionId.fieldKey)
    // per handleFieldChange — NOT the bare field name.
    expect(firstCallPatch).toMatchObject({
      section_6: {
        fields: expect.objectContaining({
          'section_6.headline_word_count_target': { value: '8-12' },
        }),
      },
    })

    // Now resolve with stale. The fix should re-arm the snapshot into
    // pendingPatchRef so the next debounce fire picks it back up.
    await act(async () => {
      if (resolveFirst) resolveFirst({ stale: true, currentVersion: 5 })
      // Flush microtasks so the awaited stale-handling code runs.
      await Promise.resolve()
    })

    // Type into a different field — the next save should include BOTH the
    // re-armed snapshot AND the new keystroke. section_2 is used because
    // its fields are editable single_line_text (section_1 is read-only
    // metadata).
    expandSection(/2\. Lens onboarding audit trail/i)
    const secondInput = document.getElementById(
      'field-section_2-onboarding_interview_duration',
    ) as HTMLInputElement
    fireEvent.change(secondInput, { target: { value: '45 minutes' } })

    await act(async () => {
      vi.advanceTimersByTime(500)
    })

    expect(onPatch).toHaveBeenCalledTimes(2)
    const secondCallPatch = onPatch.mock.calls[1][0]
    // The original field's typing must still be there (re-armed) alongside
    // the newly-typed field.
    expect(secondCallPatch).toMatchObject({
      section_6: {
        fields: expect.objectContaining({
          'section_6.headline_word_count_target': { value: '8-12' },
        }),
      },
      section_2: {
        fields: expect.objectContaining({
          'section_2.onboarding_interview_duration': { value: '45 minutes' },
        }),
      },
    })
  })
})
