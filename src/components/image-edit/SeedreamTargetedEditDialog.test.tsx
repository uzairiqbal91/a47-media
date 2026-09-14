import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { SeedreamTargetedEditDialog } from './SeedreamTargetedEditDialog'

vi.mock('@/components/shared/PreviewDialogShell', () => ({
  PreviewDialogShell: ({ open, media, details }: { open: boolean; media: React.ReactNode; details: React.ReactNode }) => (
    open ? <div>{media}{details}</div> : null
  ),
}))

vi.mock('./SeedreamSelectionCanvas', () => ({
  SeedreamSelectionCanvas: ({ onSelectionChange }: {
    onSelectionChange: (selection: { type: 'point'; x: number; y: number }) => void
  }) => (
    <button type="button" onClick={() => onSelectionChange({ type: 'point', x: 500, y: 250 })}>
      Select target
    </button>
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
    fireEvent.change(screen.getByLabelText('What should change?'), { target: { value: 'Add a crown' } })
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
      fireEvent.change(screen.getByLabelText('What should change?'), { target: { value: instruction } })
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
    fireEvent.change(screen.getByLabelText('What should change?'), { target: { value: 'Remove the sign' } })
    fireEvent.click(screen.getByLabelText('Confirm targeted edit'))
    fireEvent.click(screen.getByRole('button', { name: 'Create edit' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('The source was not changed')
  })
})
