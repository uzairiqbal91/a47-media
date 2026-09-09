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

    const submit = screen.getByRole('button', { name: 'Create edited result' })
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
    expect(submit).toBeDisabled()
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('uses a fresh request key after a successful submission', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined)
    render(
      <SeedreamTargetedEditDialog
        open
        title="Edit image"
        sourceUrl="https://example.com/source.png"
        sourceAlt="Source"
        onOpenChange={vi.fn()}
        onSubmit={onSubmit}
      />,
    )

    const submitEdit = async (instruction: string) => {
      fireEvent.click(screen.getByRole('button', { name: 'Select target' }))
      fireEvent.change(screen.getByLabelText('What should change?'), { target: { value: instruction } })
      fireEvent.click(screen.getByLabelText('Confirm targeted edit'))
      fireEvent.click(screen.getByRole('button', { name: 'Create edited result' }))
      await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(instruction === 'First edit' ? 1 : 2))
    }

    await submitEdit('First edit')
    await submitEdit('Second edit')

    expect(onSubmit.mock.calls[0][0].requestKey).not.toBe(onSubmit.mock.calls[1][0].requestKey)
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
    fireEvent.click(screen.getByRole('button', { name: 'Create edited result' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('The source was not changed')
  })
})
