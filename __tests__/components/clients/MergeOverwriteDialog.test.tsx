/**
 * Tests for `<MergeOverwriteDialog>` (U10).
 *
 * The dialog is the safety net for AE3: when Extract would overwrite filled
 * fields, the AM has to explicitly opt in per-field. Defaults to "keep
 * current content" — Apply with no checkboxes ticked passes an empty array
 * upstream.
 */
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { MergeOverwriteDialog } from '@/components/clients/MergeOverwriteDialog'

function makeFields() {
  return [
    {
      key: 'brand_voice',
      label: 'Brand Voice & Personality',
      currentWords: 12,
      extractedWords: 30,
    },
    {
      key: 'target_audience',
      label: 'Target Audience',
      currentWords: 5,
      extractedWords: 18,
    },
  ]
}

describe('<MergeOverwriteDialog>', () => {
  it('renders the title, description, and one row per affected field', () => {
    render(
      <MergeOverwriteDialog
        open
        onClose={() => {}}
        fieldsWithContent={makeFields()}
        onConfirm={() => {}}
      />
    )
    expect(
      screen.getByText(/some fields already have content/i)
    ).toBeInTheDocument()
    expect(
      screen.getByText(/empty fields will always be populated/i)
    ).toBeInTheDocument()
    expect(screen.getByText('Brand Voice & Personality')).toBeInTheDocument()
    expect(screen.getByText('Target Audience')).toBeInTheDocument()
  })

  it('shows word-count previews so the AM can gauge the change', () => {
    render(
      <MergeOverwriteDialog
        open
        onClose={() => {}}
        fieldsWithContent={makeFields()}
        onConfirm={() => {}}
      />
    )
    expect(screen.getByText(/12 words → Extracted: 30 words/i)).toBeInTheDocument()
    expect(screen.getByText(/5 words → Extracted: 18 words/i)).toBeInTheDocument()
  })

  it('defaults all checkboxes to unchecked — safe default keeps current content', () => {
    render(
      <MergeOverwriteDialog
        open
        onClose={() => {}}
        fieldsWithContent={makeFields()}
        onConfirm={() => {}}
      />
    )
    const boxes = screen.getAllByRole('checkbox')
    expect(boxes).toHaveLength(2)
    boxes.forEach(box => expect(box).not.toBeChecked())
  })

  it('Apply with no boxes checked calls onConfirm with an empty array', () => {
    const onConfirm = vi.fn()
    render(
      <MergeOverwriteDialog
        open
        onClose={() => {}}
        fieldsWithContent={makeFields()}
        onConfirm={onConfirm}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: /^apply$/i }))
    expect(onConfirm).toHaveBeenCalledWith([])
  })

  it('Apply with selected boxes passes only the checked keys', () => {
    const onConfirm = vi.fn()
    render(
      <MergeOverwriteDialog
        open
        onClose={() => {}}
        fieldsWithContent={makeFields()}
        onConfirm={onConfirm}
      />
    )
    const brandVoiceBox = screen.getByLabelText(/brand voice & personality/i)
    fireEvent.click(brandVoiceBox)
    fireEvent.click(screen.getByRole('button', { name: /apply \(1\)/i }))
    expect(onConfirm).toHaveBeenCalledWith(['brand_voice'])
  })

  it('Cancel calls onClose without calling onConfirm', () => {
    const onClose = vi.fn()
    const onConfirm = vi.fn()
    render(
      <MergeOverwriteDialog
        open
        onClose={onClose}
        fieldsWithContent={makeFields()}
        onConfirm={onConfirm}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: /cancel/i }))
    expect(onClose).toHaveBeenCalled()
    expect(onConfirm).not.toHaveBeenCalled()
  })
})
