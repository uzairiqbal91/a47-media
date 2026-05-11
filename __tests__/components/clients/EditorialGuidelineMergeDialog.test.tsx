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
      field_key: 'section_6.headline_word_count_target',
      proposed_value: '8-12',
      evidence_snippet: 'we aim for eight to twelve word headlines',
      confidence: 'high',
    },
    {
      field_key: 'section_7.holiday_calendar',
      proposed_value: 'India',
      evidence_snippet: 'we observe Indian public holidays',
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
      screen.getByText('§6 Voice operational constraints')
    ).toBeInTheDocument()
    expect(screen.getByText('§7 Cadence & timing')).toBeInTheDocument()

    // Evidence snippets too.
    expect(
      screen.getByText(/eight to twelve word headlines/i)
    ).toBeInTheDocument()
    expect(
      screen.getByText(/Indian public holidays/i)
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
            field_key: 'section_6.headline_word_count_target',
            proposed_value: '8-12',
            evidence_snippet: 'snippet',
          },
        ]}
        currentPayload={emptyPayload()}
        onApply={onApply}
      />
    )

    // The proposed control for headline_word_count_target is rendered twice
    // (current=disabled, proposed=editable). The proposed one is the
    // editable input — there's only ONE editable input on the screen for
    // this field key because the current value is empty (renders "—"
    // instead of a control).
    const proposedInput = document.getElementById(
      'field-section_6-headline_word_count_target'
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
        field_key: 'section_6.headline_word_count_target',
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
      'section_6.headline_word_count_target',
      'section_7.holiday_calendar',
    ])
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
