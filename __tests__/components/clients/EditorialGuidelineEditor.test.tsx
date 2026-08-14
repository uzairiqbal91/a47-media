/**
 * Tests for `<EditorialGuidelineEditor>` (U6).
 *
 * Coverage:
 *   - Renders one accordion trigger per spec entry (derived from the spec's own length).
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
    // ENG-241: seven sections, down from 23. The operator form shrinking IS the deliverable, so
    // this number is asserted rather than derived — `editorial-guideline-schema.test.ts` owns
    // which eight, this owns "the editor renders exactly what the spec declares, no more".
    expect(EDITORIAL_GUIDELINE_SECTION_SPEC.length).toBe(7)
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
    // First, last, and one from the middle — the numbering is GAPPED (3, 4, 9, 10, 14, 15, 17)
    // because section ids are embedded in every stored payload and may never be renumbered.
    expect(
      screen.getByRole('button', { name: /3\. Beats — operational priorities/i })
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: /10\. Commercial & political guardrails/i })
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: /17\. Competitive landscape/i })
    ).toBeInTheDocument()
  })

  // REMOVED by ENG-241: '§13 fields render the "Handled offline" placeholder, not an input'.
  // §13 was the only `needs_tech_only` section and it was deleted, so the placeholder branch has
  // no field to render and the test could only pass by finding nothing. The branch itself is kept
  // (re-adding an offline-handled field should be a spec-only edit) and is exercised against an
  // injected spec in `editorial-guideline-markdown-renderer.test.ts` and
  // `editorial-guideline-saver-needs-tech-guard.test.ts`.

  it('NEEDS_INTERVIEW count badge surfaces when section has > 0 NEEDS_INTERVIEW fields', () => {
    // §15 defaults 3 of its 4 fields to NEEDS_INTERVIEW per the spec (things_we_always_do is
    // INFERRED_NEEDS_VALIDATION). With an empty payload we'll hit the defaultMarker fallback.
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
      screen.getByRole('button', { name: /15\. Standing editorial guidance/i })
    ).toBeInTheDocument()
    // §10 and §15 both show "3 needs interview", so assert on count rather than a unique match.
    expect(screen.getAllByText(/3 needs interview/i).length).toBeGreaterThanOrEqual(2)
  })

  it('shows a recovery message instead of crashing when a stored payload lacks sections', () => {
    render(
      <EditorialGuidelineEditor
        workspaceId="w1"
        guidelineId="g1"
        payload={{ schema_version: 1 } as EditorialGuidelinePayload}
        version={1}
        onPatch={vi.fn()}
        onError={vi.fn()}
      />,
    )

    expect(screen.getByRole('alert')).toHaveTextContent(
      /could not be loaded because its saved data is invalid/i,
    )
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
    expandSection(/9\. Sourcing & verification standards/i)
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
    expandSection(/9\. Sourcing & verification standards/i)
    // Pick a free_text input (§9 correction policy).
    const input = document.getElementById(
      'field-section_9-correction_policy'
    ) as HTMLInputElement
    fireEvent.change(input, { target: { value: 'Inline edit plus a log entry' } })

    expect(onPatch).not.toHaveBeenCalled()

    await act(async () => {
      vi.advanceTimersByTime(1000)
    })

    expect(onPatch).toHaveBeenCalledTimes(1)
    const [patch, source] = onPatch.mock.calls[0]
    expect(source).toBe('am_inline')
    expect(patch).toEqual({
      section_9: {
        fields: {
          'section_9.correction_policy': { value: 'Inline edit plus a log entry' },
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
    expandSection(/9\. Sourcing & verification standards/i)
    const targetInput = document.getElementById(
      'field-section_9-correction_policy'
    ) as HTMLInputElement
    fireEvent.change(targetInput, { target: { value: 'Inline edit plus a log entry' } })
    await act(async () => {
      vi.advanceTimersByTime(400)
    })

    const maxInput = document.getElementById(
      'field-section_9-anonymous_source_policy'
    ) as HTMLInputElement
    fireEvent.change(maxInput, { target: { value: 'Editor signs off' } })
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
      section_9: {
        fields: {
          'section_9.correction_policy': { value: 'Inline edit plus a log entry' },
          'section_9.anonymous_source_policy': { value: 'Editor signs off' },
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
    expandSection(/9\. Sourcing & verification standards/i)
    const input = document.getElementById(
      'field-section_9-correction_policy'
    ) as HTMLInputElement
    fireEvent.change(input, { target: { value: 'Inline edit plus a log entry' } })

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
      section_9: {
        fields: {
          'section_9.correction_policy': { value: 'Inline edit plus a log entry' },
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
    expandSection(/9\. Sourcing & verification standards/i)
    const input = document.getElementById(
      'field-section_9-correction_policy'
    ) as HTMLInputElement
    fireEvent.change(input, { target: { value: 'Inline edit plus a log entry' } })

    await act(async () => {
      vi.advanceTimersByTime(500)
    })

    expect(onError).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'stale' })
    )
  })

  // ────────────────────────────────────────────────────────────
  // U16 (ENG-258 · R47): dropped keys surface as a visible warning
  // ────────────────────────────────────────────────────────────

  it('U16 (R47): a save reporting droppedKeys renders a visible warning naming exactly those keys', async () => {
    const onPatch = vi.fn().mockResolvedValue({
      version: 2,
      payload: emptyPayload(),
      droppedKeys: [{ key: 'section_3.fields.section_3.bogus_key', reason: 'unknown' }],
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
      />
    )
    // No warning before any save.
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()

    expandSection(/9\. Sourcing & verification standards/i)
    const input = document.getElementById(
      'field-section_9-correction_policy'
    ) as HTMLInputElement
    fireEvent.change(input, { target: { value: 'Inline edit plus a log entry' } })
    await act(async () => {
      vi.advanceTimersByTime(500)
    })

    const alert = screen.getByRole('alert')
    // Names the dropped key literally — the operator must see WHICH edit never persisted.
    expect(alert.textContent).toContain('section_3.fields.section_3.bogus_key')
    expect(alert.textContent).toMatch(/could not be saved/i)
  })

  it('U16 (R47): a later fully-recognized save clears the warning; a clean save never shows one', async () => {
    const onPatch = vi
      .fn()
      // First save: one key dropped.
      .mockResolvedValueOnce({
        version: 2,
        payload: emptyPayload(),
        droppedKeys: [{ key: 'evil_pollution', reason: 'unknown' }],
      })
      // Second save: everything recognized.
      .mockResolvedValueOnce({
        version: 3,
        payload: emptyPayload(),
        droppedKeys: [],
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
      />
    )
    expandSection(/9\. Sourcing & verification standards/i)
    const input = document.getElementById(
      'field-section_9-correction_policy'
    ) as HTMLInputElement

    fireEvent.change(input, { target: { value: 'first' } })
    await act(async () => {
      vi.advanceTimersByTime(500)
    })
    expect(screen.getByRole('alert').textContent).toContain('evil_pollution')

    fireEvent.change(input, { target: { value: 'second' } })
    await act(async () => {
      vi.advanceTimersByTime(500)
    })
    expect(onPatch).toHaveBeenCalledTimes(2)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('U16 (R47) finding 10: a read_only-only drop never alarms — a recognized echo is not data loss', async () => {
    const onPatch = vi.fn().mockResolvedValue({
      version: 2,
      payload: emptyPayload(),
      droppedKeys: [{ key: 'schema_version', reason: 'read_only' }],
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
      />
    )
    expandSection(/9\. Sourcing & verification standards/i)
    const input = document.getElementById(
      'field-section_9-correction_policy'
    ) as HTMLInputElement
    fireEvent.change(input, { target: { value: 'Inline edit plus a log entry' } })
    await act(async () => {
      vi.advanceTimersByTime(500)
    })
    expect(onPatch).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('U16 (R47) finding 9: a server re-fetch (version prop bump) clears the banner with the rest of the save-cycle state', async () => {
    const onPatch = vi.fn().mockResolvedValue({
      version: 2,
      payload: emptyPayload(),
      droppedKeys: [{ key: 'section_3.fields.section_3.bogus_key', reason: 'unknown' }],
    })
    const { rerender } = render(
      <EditorialGuidelineEditor
        workspaceId="w1"
        guidelineId="g1"
        payload={emptyPayload()}
        version={1}
        onPatch={onPatch}
        onError={vi.fn()}
        debounceMs={500}
      />
    )
    expandSection(/9\. Sourcing & verification standards/i)
    const input = document.getElementById(
      'field-section_9-correction_policy'
    ) as HTMLInputElement
    fireEvent.change(input, { target: { value: 'Inline edit plus a log entry' } })
    await act(async () => {
      vi.advanceTimersByTime(500)
    })
    expect(screen.getByRole('alert')).toBeInTheDocument()

    // Parent re-fetch replaces the payload wholesale (version 2 → 5) — the banner would now be
    // describing drops from a payload that no longer exists.
    await act(async () => {
      rerender(
        <EditorialGuidelineEditor
          workspaceId="w1"
          guidelineId="g1"
          payload={emptyPayload()}
          version={5}
          onPatch={onPatch}
          onError={vi.fn()}
          debounceMs={500}
        />
      )
    })
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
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

    expandSection(/9\. Sourcing & verification standards/i)
    const firstInput = document.getElementById(
      'field-section_9-correction_policy',
    ) as HTMLTextAreaElement
    fireEvent.change(firstInput, { target: { value: 'Inline edit plus a log entry' } })

    // Fire the first debounced save; it hangs on the unresolved promise.
    await act(async () => {
      vi.advanceTimersByTime(500)
    })
    expect(onPatch).toHaveBeenCalledTimes(1)
    const firstCallPatch = onPatch.mock.calls[0][0]
    // Field keys in the patch shape are full dot-notation (sectionId.fieldKey)
    // per handleFieldChange — NOT the bare field name.
    expect(firstCallPatch).toMatchObject({
      section_9: {
        fields: expect.objectContaining({
          'section_9.correction_policy': { value: 'Inline edit plus a log entry' },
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

    // Type into a field in a DIFFERENT section — the next save must include BOTH the re-armed
    // snapshot AND the new keystroke, which is only visible if the two live in separate sections.
    expandSection(/15\. Standing editorial guidance/i)
    const secondInput = document.getElementById(
      'field-section_15-red_lines',
    ) as HTMLTextAreaElement
    fireEvent.change(secondInput, { target: { value: 'Never name a minor' } })

    await act(async () => {
      vi.advanceTimersByTime(500)
    })

    expect(onPatch).toHaveBeenCalledTimes(2)
    const secondCallPatch = onPatch.mock.calls[1][0]
    // The original field's typing must still be there (re-armed) alongside
    // the newly-typed field.
    expect(secondCallPatch).toMatchObject({
      section_9: {
        fields: expect.objectContaining({
          'section_9.correction_policy': { value: 'Inline edit plus a log entry' },
        }),
      },
      section_15: {
        fields: expect.objectContaining({
          'section_15.red_lines': { value: 'Never name a minor' },
        }),
      },
    })
  })
})
