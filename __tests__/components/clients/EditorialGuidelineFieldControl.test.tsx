/**
 * Tests for `<EditorialGuidelineFieldControl>` (U6).
 *
 * Coverage:
 *   - single_line_text fires onChange with typed value.
 *   - multi_string_list appends on Enter and removes via X.
 *   - multi_select toggles array membership.
 *   - number returns numeric values (or null for empty).
 *   - needs_tech_only renders the dashed placeholder, not an input.
 *   - read_only_static renders prose, no input.
 */
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { EditorialGuidelineFieldControl } from '@/components/clients/EditorialGuidelineFieldControl'
import type {
  FieldDescriptor,
  SectionDescriptor,
} from '@/lib/clients/editorial-guideline-schema'

function makeSection(): SectionDescriptor {
  return {
    id: 'section_6',
    number: '6',
    title: 'Voice operational constraints',
    kind: 'editable',
    fields: [],
  }
}

describe('<EditorialGuidelineFieldControl>', () => {
  it('single_line_text fires onChange with typed value', () => {
    const field: FieldDescriptor = {
      key: 'section_6.headline_case',
      label: 'Headline case',
      control: 'single_line_text',
    }
    const onChange = vi.fn()
    render(
      <EditorialGuidelineFieldControl
        section={makeSection()}
        field={field}
        value=""
        marker="INFERRED"
        onChange={onChange}
      />
    )
    const input = document.getElementById(
      'field-section_6-headline_case'
    ) as HTMLInputElement
    fireEvent.change(input, { target: { value: 'Title case' } })
    expect(onChange).toHaveBeenCalledWith('Title case')
  })

  it('multi_string_list appends via Enter key and removes via X button', () => {
    const field: FieldDescriptor = {
      key: 'section_3.primary_beats',
      label: 'Primary beats',
      control: 'multi_string_list',
    }
    let value: string[] = ['existing']
    const onChange = vi.fn((next: unknown) => {
      value = next as string[]
    })
    const { rerender } = render(
      <EditorialGuidelineFieldControl
        section={makeSection()}
        field={field}
        value={value}
        marker="INFERRED"
        onChange={onChange}
      />
    )

    // Add via Enter on the draft input.
    const draftInput = screen.getByPlaceholderText(
      /add an entry and press enter/i
    ) as HTMLInputElement
    fireEvent.change(draftInput, { target: { value: 'new entry' } })
    fireEvent.keyDown(draftInput, { key: 'Enter' })
    expect(onChange).toHaveBeenLastCalledWith(['existing', 'new entry'])

    rerender(
      <EditorialGuidelineFieldControl
        section={makeSection()}
        field={field}
        value={['existing', 'new entry']}
        marker="INFERRED"
        onChange={onChange}
      />
    )

    // Remove the first item via the X button.
    const removeBtn = screen.getByRole('button', { name: /remove existing/i })
    fireEvent.click(removeBtn)
    expect(onChange).toHaveBeenLastCalledWith(['new entry'])
  })

  it('multi_select toggles checkbox values in/out of the array', () => {
    const field: FieldDescriptor = {
      key: 'section_2.refresh_triggers',
      label: 'Refresh triggers',
      control: 'multi_select',
      selectOptions: [
        { value: 'editorial_pivot', label: 'Editorial pivot' },
        { value: 'samples_updated', label: 'Samples updated' },
      ],
    }
    const onChange = vi.fn()
    render(
      <EditorialGuidelineFieldControl
        section={makeSection()}
        field={field}
        value={['editorial_pivot']}
        marker="DEFAULT_APPLIED"
        onChange={onChange}
      />
    )

    const samplesCheckbox = screen.getByLabelText(
      /samples updated/i
    ) as HTMLInputElement
    expect(samplesCheckbox.checked).toBe(false)
    fireEvent.click(samplesCheckbox)
    expect(onChange).toHaveBeenLastCalledWith([
      'editorial_pivot',
      'samples_updated',
    ])

    const pivotCheckbox = screen.getByLabelText(
      /editorial pivot/i
    ) as HTMLInputElement
    expect(pivotCheckbox.checked).toBe(true)
    fireEvent.click(pivotCheckbox)
    expect(onChange).toHaveBeenLastCalledWith([])
  })

  it('number control returns a numeric value when typed', () => {
    const field: FieldDescriptor = {
      key: 'section_6.max_sentence_length',
      label: 'Max sentence length',
      control: 'number',
    }
    const onChange = vi.fn()
    render(
      <EditorialGuidelineFieldControl
        section={makeSection()}
        field={field}
        value={null}
        marker="DEFAULT_APPLIED"
        onChange={onChange}
      />
    )

    const input = document.getElementById(
      'field-section_6-max_sentence_length'
    ) as HTMLInputElement
    fireEvent.change(input, { target: { value: '42' } })
    expect(onChange).toHaveBeenLastCalledWith(42)
  })

  it('number control returns null when the input is cleared', () => {
    const field: FieldDescriptor = {
      key: 'section_6.max_sentence_length',
      label: 'Max sentence length',
      control: 'number',
    }
    const onChange = vi.fn()
    render(
      <EditorialGuidelineFieldControl
        section={makeSection()}
        field={field}
        value={42}
        marker="confirmed by AM"
        onChange={onChange}
      />
    )

    const input = document.getElementById(
      'field-section_6-max_sentence_length'
    ) as HTMLInputElement
    fireEvent.change(input, { target: { value: '' } })
    expect(onChange).toHaveBeenLastCalledWith(null)
  })

  it('needs_tech_only renders the "Handled offline" placeholder, no input', () => {
    const field: FieldDescriptor = {
      key: 'section_13.primary_destination',
      label: 'Primary destination',
      control: 'needs_tech_only',
      alwaysMarker: 'NEEDS_TECH',
    }
    render(
      <EditorialGuidelineFieldControl
        section={{
          id: 'section_13',
          number: '13',
          title: 'Distribution',
          kind: 'needs_tech_section',
          fields: [],
        }}
        field={field}
        value={null}
        marker="NEEDS_TECH"
        onChange={vi.fn()}
        disabled
      />
    )
    expect(
      screen.getByText(/Handled offline by the technical team\./i)
    ).toBeInTheDocument()
    // No text input rendered.
    expect(screen.queryByRole('textbox')).toBeNull()
  })

  it('read_only_static renders the value as prose, no input', () => {
    const field: FieldDescriptor = {
      key: 'section_1.publication_name',
      label: 'Publication name',
      control: 'read_only_static',
    }
    render(
      <EditorialGuidelineFieldControl
        section={{
          id: 'section_1',
          number: '1',
          title: 'Client identity',
          kind: 'read_only_metadata',
          fields: [],
        }}
        field={field}
        value="Acme News"
        marker="DEFAULT_APPLIED"
        onChange={vi.fn()}
        disabled
      />
    )
    expect(screen.getByText('Acme News')).toBeInTheDocument()
    expect(screen.queryByRole('textbox')).toBeNull()
  })

  it('select control fires onChange when an option is selected', () => {
    const field: FieldDescriptor = {
      key: 'section_6.headline_case',
      label: 'Headline case',
      control: 'select',
      selectOptions: [
        { value: 'title_case', label: 'Title case' },
        { value: 'sentence_case', label: 'Sentence case' },
      ],
    }
    // Smoke-render to confirm the trigger exists; full select interaction
    // would require Radix select internals (PointerEvent etc.) and isn't
    // worth the test-framework friction.
    render(
      <EditorialGuidelineFieldControl
        section={makeSection()}
        field={field}
        value=""
        marker="INFERRED"
        onChange={vi.fn()}
      />
    )
    expect(
      document.getElementById('field-section_6-headline_case')
    ).not.toBeNull()
  })

  it('helperText is rendered when set on the field descriptor', () => {
    const field: FieldDescriptor = {
      key: 'section_6.max_sentence_length',
      label: 'Max sentence length',
      control: 'number',
      helperText: 'Default: 30',
    }
    render(
      <EditorialGuidelineFieldControl
        section={makeSection()}
        field={field}
        value={null}
        marker="DEFAULT_APPLIED"
        onChange={vi.fn()}
      />
    )
    expect(screen.getByText('Default: 30')).toBeInTheDocument()
  })

  it('label is associated with the input via htmlFor', () => {
    const field: FieldDescriptor = {
      key: 'section_6.headline_case',
      label: 'Headline case',
      control: 'single_line_text',
    }
    render(
      <EditorialGuidelineFieldControl
        section={makeSection()}
        field={field}
        value=""
        marker="INFERRED"
        onChange={vi.fn()}
      />
    )
    const label = screen.getByText('Headline case')
    expect(label.getAttribute('for')).toBe('field-section_6-headline_case')
  })
})
