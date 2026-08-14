/**
 * Tests for `<EditorialGuidelineMergeDialog>` (U7).
 *
 * Coverage:
 *   - Renders all overrides (N cards visible).
 *   - Default state: every override 'pending', Apply button disabled.
 *   - Accept all → every override accepted, Apply button enabled with count N.
 *   - Reject all → every override rejected, Apply button disabled.
 *   - Edit before accept: edited value is sent to onApply (not the original
 *     proposed value).
 *   - Apply triggers exactly one call to onApply with the accepted overrides;
 *     resolving the promise closes the dialog (onClose called).
 *   - Empty overrides array → empty-state copy + Close button.
 */
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { EditorialGuidelineMergeDialog } from '@/components/clients/EditorialGuidelineMergeDialog'
import type {
  EditorialGuidelinePayload,
  FieldOverride,
} from '@/lib/clients/editorial-guideline-types'

function emptyPayload(): EditorialGuidelinePayload {
  return {
    schema_version: 1,
    sections: {},
    question_set: null,
    transcript_draft: null,
    last_extraction_at: null,
  }
}

function sampleOverrides(): FieldOverride[] {
  return [
    {
      field_key: 'section_9.correction_policy',
      proposed_value: 'Corrected inline, logged on the corrections page.',
      evidence_snippet: 'we log every correction inline and on the page',
      confidence: 'high',
    },
    {
      field_key: 'section_15.red_lines',
      proposed_value: 'Never name a minor',
      evidence_snippet: 'a child in a court story stays anonymous, always',
      confidence: 'medium',
    },
  ]
}

describe('<EditorialGuidelineMergeDialog>', () => {
  it('renders all overrides (N cards visible)', () => {
    render(
      <EditorialGuidelineMergeDialog
        open
        onClose={vi.fn()}
        overrides={sampleOverrides()}
        currentPayload={emptyPayload()}
        onApply={vi.fn()}
      />
    )
    // Section context lines surface for each override.
    expect(
      screen.getByText('§9 Sourcing & verification standards')
    ).toBeInTheDocument()
    expect(screen.getByText('§15 Standing editorial guidance — memory bootstrap')).toBeInTheDocument()

    // Evidence snippets too.
    expect(
      screen.getByText(/we log every correction inline/i)
    ).toBeInTheDocument()
    expect(
      screen.getByText(/stays anonymous, always/i)
    ).toBeInTheDocument()
  })

  it('defaults all overrides to pending and disables the Apply button', () => {
    render(
      <EditorialGuidelineMergeDialog
        open
        onClose={vi.fn()}
        overrides={sampleOverrides()}
        currentPayload={emptyPayload()}
        onApply={vi.fn()}
      />
    )
    const applyBtn = screen.getByRole('button', {
      name: /Apply 0 accepted changes/i,
    })
    expect(applyBtn).toBeDisabled()
  })

  it('Accept all → every override accepted, Apply button shows full count', () => {
    render(
      <EditorialGuidelineMergeDialog
        open
        onClose={vi.fn()}
        overrides={sampleOverrides()}
        currentPayload={emptyPayload()}
        onApply={vi.fn()}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: /accept all/i }))
    const applyBtn = screen.getByRole('button', {
      name: /Apply 2 accepted changes/i,
    })
    expect(applyBtn).not.toBeDisabled()
  })

  it('Reject all → every override rejected, Apply button disabled', () => {
    render(
      <EditorialGuidelineMergeDialog
        open
        onClose={vi.fn()}
        overrides={sampleOverrides()}
        currentPayload={emptyPayload()}
        onApply={vi.fn()}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: /reject all/i }))
    const applyBtn = screen.getByRole('button', {
      name: /Apply 0 accepted changes/i,
    })
    expect(applyBtn).toBeDisabled()
  })

  it('Edit-then-accept sends the edited value to onApply, not the original proposed value', async () => {
    const onApply = vi.fn().mockResolvedValue(undefined)
    render(
      <EditorialGuidelineMergeDialog
        open
        onClose={vi.fn()}
        overrides={[
          {
            field_key: 'section_9.correction_policy',
            proposed_value: '8-12',
            evidence_snippet: 'snippet',
          },
        ]}
        currentPayload={emptyPayload()}
        onApply={onApply}
      />
    )

    // The proposed control for correction_policy is rendered twice
    // (current=disabled, proposed=editable). The proposed one is the
    // editable input — there's only ONE editable input on the screen for
    // this field key because the current value is empty (renders "—"
    // instead of a control).
    const proposedInput = document.getElementById(
      'field-section_9-correction_policy'
    ) as HTMLInputElement
    expect(proposedInput).not.toBeNull()
    fireEvent.change(proposedInput, { target: { value: '10-14' } })

    // Accept and apply.
    const acceptBtns = screen.getAllByRole('button', { name: /^accept$/i })
    fireEvent.click(acceptBtns[0])

    fireEvent.click(
      screen.getByRole('button', { name: /Apply 1 accepted change/i })
    )

    await waitFor(() => expect(onApply).toHaveBeenCalledTimes(1))
    const accepted = onApply.mock.calls[0][0] as FieldOverride[]
    expect(accepted).toHaveLength(1)
    expect(accepted[0]).toEqual(
      expect.objectContaining({
        field_key: 'section_9.correction_policy',
        proposed_value: '10-14',
      })
    )
  })

  it('Apply fires exactly one onApply call and closes the dialog on success', async () => {
    const onApply = vi.fn().mockResolvedValue(undefined)
    const onClose = vi.fn()
    render(
      <EditorialGuidelineMergeDialog
        open
        onClose={onClose}
        overrides={sampleOverrides()}
        currentPayload={emptyPayload()}
        onApply={onApply}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: /accept all/i }))
    fireEvent.click(
      screen.getByRole('button', { name: /Apply 2 accepted changes/i })
    )

    await waitFor(() => expect(onApply).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
    const accepted = onApply.mock.calls[0][0] as FieldOverride[]
    expect(accepted).toHaveLength(2)
    expect(accepted.map(o => o.field_key).sort()).toEqual([
      'section_15.red_lines',
      'section_9.correction_policy',
    ])
  })

  // ────────────────────────────────────────────────────────────
  // B7 / test-004: UnknownFieldCard defensive guard
  //
  // The extractor is an LLM. If it hallucinates a `field_key` that isn't
  // in the spec, the dialog renders a guarded card with prose explaining
  // the field can't be applied. The Accept affordance is omitted so the
  // AM can't push an unknown key into the saver (which would drop it).
  // ────────────────────────────────────────────────────────────

  it('hallucinated field_key renders an UnknownFieldCard with no Accept affordance', () => {
    const onApply = vi.fn()
    render(
      <EditorialGuidelineMergeDialog
        open
        onClose={vi.fn()}
        overrides={[
          {
            field_key: 'section_99.nonexistent',
            proposed_value: 'garbage',
            evidence_snippet: 'transcript hallucinated this',
            confidence: 'low',
          },
        ]}
        currentPayload={emptyPayload()}
        onApply={onApply}
      />
    )

    // The guarded card surfaces the field key + a prose explanation.
    expect(screen.getByText(/unknown field/i)).toBeInTheDocument()
    expect(screen.getByText('section_99.nonexistent')).toBeInTheDocument()
    expect(
      screen.getByText(/not in the current spec/i)
    ).toBeInTheDocument()

    // Reject affordance is still present so the AM can dismiss the card.
    expect(
      screen.getByRole('button', { name: /^reject$/i })
    ).toBeInTheDocument()

    // No Accept affordance — the AM cannot opt this hallucinated key into
    // the apply set. The only Accept-like button is the bulk "Accept all"
    // (which we filter out by exact name).
    expect(
      screen.queryByRole('button', { name: /^accept$/i })
    ).toBeNull()
  })

  it('UnknownFieldCard surfaces alongside valid overrides without crashing the dialog', () => {
    // Mixed-batch test: a hallucinated key alongside a real one. The dialog
    // must render both cards. The known field shows the normal Accept/Reject;
    // the unknown shows the guarded "cannot apply" prose with Reject only.
    render(
      <EditorialGuidelineMergeDialog
        open
        onClose={vi.fn()}
        overrides={[
          {
            field_key: 'section_9.correction_policy',
            proposed_value: '8-12',
            evidence_snippet: 'evidence here',
            confidence: 'high',
          },
          {
            field_key: 'section_99.nonexistent',
            proposed_value: 'garbage',
            evidence_snippet: 'hallucinated',
            confidence: 'low',
          },
        ]}
        currentPayload={emptyPayload()}
        onApply={vi.fn()}
      />
    )

    // Real field renders the normal §-section label.
    expect(
      screen.getByText('§9 Sourcing & verification standards')
    ).toBeInTheDocument()
    // Unknown field renders the guarded card with the hallucinated key
    // visible and the "not in the current spec" prose.
    expect(screen.getByText(/unknown field/i)).toBeInTheDocument()
    expect(screen.getByText('section_99.nonexistent')).toBeInTheDocument()
    expect(
      screen.getByText(/not in the current spec/i)
    ).toBeInTheDocument()
  })

  it('empty overrides array renders the empty-state copy', () => {
    render(
      <EditorialGuidelineMergeDialog
        open
        onClose={vi.fn()}
        overrides={[]}
        currentPayload={emptyPayload()}
        onApply={vi.fn()}
      />
    )
    expect(
      screen.getByText(/No proposals from the transcript/i)
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        /The extractor could not ground any fields in the text\./i
      )
    ).toBeInTheDocument()
    // Two close affordances on screen: the dialog X close (sr-only "Close")
    // and our explicit Close button. Both are valid — we just need one.
    const closeButtons = screen.getAllByRole('button', { name: /^close$/i })
    expect(closeButtons.length).toBeGreaterThanOrEqual(1)
  })
})
