import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { SeedreamTargetedEditDialog } from './SeedreamTargetedEditDialog'

vi.mock('./SeedreamSelectionCanvas', () => ({
  SeedreamSelectionCanvas: ({ onAreaAdd, onWholeImageChange }: {
    onAreaAdd: (area: { type: 'point'; x: number; y: number } | { type: 'bbox'; x1: number; y1: number; x2: number; y2: number }) => void
    onWholeImageChange: (wholeImage: boolean) => void
  }) => (
    <>
      <button type="button" onClick={() => onAreaAdd({ type: 'point', x: 500, y: 250 })}>Select target</button>
      <button type="button" onClick={() => onAreaAdd({ type: 'bbox', x1: 10, y1: 20, x2: 300, y2: 400 })}>Select box</button>
      <button type="button" onClick={() => onWholeImageChange(true)}>Pick whole</button>
    </>
  ),
}))

describe('SeedreamTargetedEditDialog', () => {
  it('requires a target, instruction, and explicit cost confirmation', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined)
    const onOpenChange = vi.fn()
    render(
      <SeedreamTargetedEditDialog
        open
        title="Edit slide 1"
        sourceUrl="https://example.com/source.png"
        sourceAlt="Source"
        onOpenChange={onOpenChange}
        onSubmit={onSubmit}
      />,
    )

    const submit = screen.getByRole('button', { name: 'Create edit' })
    expect(submit).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Select target' }))
    fireEvent.change(screen.getByLabelText('Area 1 · Point'), { target: { value: 'Add a crown' } })
    expect(submit).toBeDisabled()
    fireEvent.click(screen.getByLabelText('Confirm targeted edit'))
    expect(submit).toBeEnabled()
    fireEvent.click(submit)

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({
      instruction: 'Add a crown',
      selection: { type: 'point', x: 500, y: 250 },
      protectedAreas: [],
      requestKey: expect.stringMatching(/^[0-9a-f-]{36}$/i),
    }))
    expect(await screen.findByText('Edit queued…')).toBeInTheDocument()
    expect(screen.getByText('Add a crown')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Close and continue in background' })).toBeInTheDocument()
    expect(onOpenChange).not.toHaveBeenCalled()
  })

  it('uses a fresh request key when the editor is closed and reopened', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined)
    const onOpenChange = vi.fn()
    const { rerender } = render(
      <SeedreamTargetedEditDialog
        open
        title="Edit image"
        sourceUrl="https://example.com/source.png"
        sourceAlt="Source"
        onOpenChange={onOpenChange}
        onSubmit={onSubmit}
      />,
    )

    const submitEdit = async (instruction: string) => {
      fireEvent.click(screen.getByRole('button', { name: 'Select target' }))
      fireEvent.change(screen.getByLabelText('Area 1 · Point'), { target: { value: instruction } })
      fireEvent.click(screen.getByLabelText('Confirm targeted edit'))
      fireEvent.click(screen.getByRole('button', { name: 'Create edit' }))
      await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(instruction === 'First edit' ? 1 : 2))
    }

    await submitEdit('First edit')
    rerender(
      <SeedreamTargetedEditDialog
        open={false}
        title="Edit image"
        sourceUrl="https://example.com/source.png"
        sourceAlt="Source"
        onOpenChange={onOpenChange}
        onSubmit={onSubmit}
      />,
    )
    rerender(
      <SeedreamTargetedEditDialog
        open
        title="Edit image"
        sourceUrl="https://example.com/source.png"
        sourceAlt="Source"
        onOpenChange={onOpenChange}
        onSubmit={onSubmit}
      />,
    )
    await submitEdit('Second edit')

    expect(onSubmit.mock.calls[0][0].requestKey).not.toBe(onSubmit.mock.calls[1][0].requestKey)
  })

  it('reopens a ready edit with an original/result comparison and explicit result action', async () => {
    const onUseResult = vi.fn().mockResolvedValue(undefined)
    render(
      <SeedreamTargetedEditDialog
        open
        title="Edit image"
        sourceUrl="https://example.com/source.png"
        sourceAlt="Source"
        job={{
          id: 'edit-1',
          status: 'ready',
          instruction: 'Replace the selected chart',
          selection: { type: 'bbox', x1: 100, y1: 200, x2: 700, y2: 800 },
          protectedAreas: [{ type: 'bbox', x1: 20, y1: 30, x2: 90, y2: 120 }],
          resultUrl: 'https://example.com/result.png',
        }}
        onOpenChange={vi.fn()}
        onSubmit={vi.fn()}
        onUseResult={onUseResult}
        resultActionLabel="Open edited image"
      />,
    )

    expect(screen.getByText('Edited result ready')).toBeInTheDocument()
    expect(screen.getByText('Original · unchanged')).toBeInTheDocument()
    expect(screen.getByAltText('Edited result for Source')).toHaveAttribute('src', 'https://example.com/result.png')
    expect(screen.getByText('Box · 100, 200 → 700, 800')).toBeInTheDocument()
    expect(screen.getByText('1 keep-unchanged area requested as best effort.')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Open edited image' }))
    await waitFor(() => expect(onUseResult).toHaveBeenCalledOnce())
  })

  it('keeps the dialog open and displays safe queue errors', async () => {
    render(
      <SeedreamTargetedEditDialog
        open
        title="Edit image"
        sourceUrl="https://example.com/source.png"
        sourceAlt="Source"
        onOpenChange={vi.fn()}
        onSubmit={vi.fn().mockRejectedValue(new Error('BytePlus blocked this edit. The source was not changed.'))}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Select target' }))
    fireEvent.change(screen.getByLabelText('Area 1 · Point'), { target: { value: 'Remove the sign' } })
    fireEvent.click(screen.getByLabelText('Confirm targeted edit'))
    fireEvent.click(screen.getByRole('button', { name: 'Create edit' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('The source was not changed')
  })

  const openEditor = (onSubmit = vi.fn().mockResolvedValue(undefined)) => {
    render(
      <SeedreamTargetedEditDialog
        open
        title="Edit slide 1"
        wholeLabel="Whole slide"
        sourceUrl="https://example.com/source.png"
        sourceAlt="Source"
        onOpenChange={vi.fn()}
        onSubmit={onSubmit}
      />,
    )
    return onSubmit
  }

  it('sends several marked areas, each with its own note, as one edit (ENG-2012)', async () => {
    const onSubmit = openEditor()
    fireEvent.click(screen.getByRole('button', { name: 'Select box' }))
    fireEvent.click(screen.getByRole('button', { name: 'Select target' }))
    expect(screen.getByText('Areas to change · 2/5')).toBeInTheDocument()
    expect(screen.getByText('0/1,000 across all notes')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Area 1 · Box'), { target: { value: 'Remove the dark box behind the logo' } })
    fireEvent.click(screen.getByLabelText('Confirm targeted edit'))
    const submit = screen.getByRole('button', { name: 'Create edit' })
    expect(submit).toBeDisabled()
    fireEvent.change(screen.getByLabelText('Area 2 · Point'), { target: { value: ' Remove the dark panel behind the text ' } })
    expect(submit).toBeEnabled()
    fireEvent.click(submit)

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    expect(onSubmit.mock.calls[0][0]).toMatchObject({
      instruction: '1. Remove the dark box behind the logo\n2. Remove the dark panel behind the text',
      selection: {
        type: 'areas',
        areas: [
          { target: { type: 'bbox', x1: 10, y1: 20, x2: 300, y2: 400 }, note: 'Remove the dark box behind the logo' },
          { target: { type: 'point', x: 500, y: 250 }, note: 'Remove the dark panel behind the text' },
        ],
      },
    })
    expect(await screen.findByText('2 areas')).toBeInTheDocument()
  })

  it('removes one area and keeps the others with their notes', () => {
    openEditor()
    fireEvent.click(screen.getByRole('button', { name: 'Select box' }))
    fireEvent.click(screen.getByRole('button', { name: 'Select target' }))
    fireEvent.change(screen.getByLabelText('Area 2 · Point'), { target: { value: 'Keep this note' } })
    fireEvent.click(screen.getByRole('button', { name: 'Remove area 1' }))
    expect(screen.getByText('Areas to change · 1/5')).toBeInTheDocument()
    expect(screen.getByLabelText('Area 1 · Point')).toHaveValue('Keep this note')
  })

  it('stops at five areas', () => {
    openEditor()
    for (let index = 0; index < 7; index += 1) fireEvent.click(screen.getByRole('button', { name: 'Select target' }))
    expect(screen.getByText('Areas to change · 5/5')).toBeInTheDocument()
    expect(screen.queryByLabelText('Area 6 · Point')).not.toBeInTheDocument()
  })

  it('says marked areas are set aside while Whole slide is on', () => {
    openEditor()
    fireEvent.click(screen.getByRole('button', { name: 'Select target' }))
    fireEvent.click(screen.getByRole('button', { name: 'Pick whole' }))
    expect(screen.getByText(/Your 1 marked area is set aside/)).toBeInTheDocument()
  })

  it('explains when the notes together are too long', () => {
    openEditor()
    fireEvent.click(screen.getByRole('button', { name: 'Select target' }))
    fireEvent.click(screen.getByRole('button', { name: 'Select target' }))
    fireEvent.change(screen.getByLabelText('Area 1 · Point'), { target: { value: 'x'.repeat(600) } })
    fireEvent.change(screen.getByLabelText('Area 2 · Point'), { target: { value: 'y'.repeat(600) } })
    fireEvent.click(screen.getByLabelText('Confirm targeted edit'))
    expect(screen.getByText(/The notes are too long together/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Create edit' })).toBeDisabled()
  })

  it('edits the whole slide with one note and no area', async () => {
    const onSubmit = openEditor()
    fireEvent.click(screen.getByRole('button', { name: 'Pick whole' }))
    fireEvent.change(screen.getByLabelText('What should change?'), { target: { value: 'Make the colours warmer' } })
    fireEvent.click(screen.getByLabelText('Confirm targeted edit'))
    fireEvent.click(screen.getByRole('button', { name: 'Create edit' }))
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    expect(onSubmit.mock.calls[0][0]).toMatchObject({ instruction: 'Make the colours warmer', selection: { type: 'whole' } })
    expect(await screen.findByText('Whole slide')).toBeInTheDocument()
  })
})
