/**
 * ENG-1059 — the "Delete morning editorial" control.
 *
 * What it must hold: nothing is sent until the client has opened the confirm AND typed the workspace
 * name exactly; the request carries what they typed; success hands control back; a refusal (a piece
 * being posted) is shown in words and nothing moves.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'

import { DeleteRoutineSection } from '@/components/editorial/DeleteRoutineSection'

const WS = 'ws-1'
const NAME = 'andre-trungphan (test)'
const fetchMock = vi.fn()

beforeEach(() => {
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => vi.unstubAllGlobals())

function open(onDeleted = vi.fn()) {
  render(<DeleteRoutineSection workspaceId={WS} workspaceName={NAME} onDeleted={onDeleted} />)
  fireEvent.click(screen.getByRole('button', { name: 'Delete morning editorial' }))
  return onDeleted
}

describe('DeleteRoutineSection', () => {
  it('spells out what is lost before asking for the name', () => {
    open()
    expect(screen.getByText(/every past morning card/)).toBeTruthy()
    expect(screen.getByText(/Pieces already made stay in your Content Library/)).toBeTruthy()
  })

  it('keeps the delete disabled until the name matches exactly', () => {
    open()
    const button = screen.getByRole('button', { name: 'Delete everything' }) as HTMLButtonElement
    expect(button.disabled).toBe(true)
    fireEvent.change(screen.getByLabelText(/to confirm/), { target: { value: 'andre-trungphan' } })
    expect(button.disabled).toBe(true)
    fireEvent.click(button)
    expect(fetchMock).not.toHaveBeenCalled()
    fireEvent.change(screen.getByLabelText(/to confirm/), { target: { value: NAME } })
    expect(button.disabled).toBe(false)
  })

  it('sends DELETE with the typed name and hands control back on success', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ deleted: true }), { status: 200 }))
    const onDeleted = open()
    fireEvent.change(screen.getByLabelText(/to confirm/), { target: { value: NAME } })
    fireEvent.click(screen.getByRole('button', { name: 'Delete everything' }))
    await waitFor(() => expect(onDeleted).toHaveBeenCalledTimes(1))
    expect(fetchMock).toHaveBeenCalledWith(`/api/w/${WS}/routine`, expect.objectContaining({ method: 'DELETE' }))
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ confirm_name: NAME })
  })

  it('shows the server’s reason when it refuses, and does not hand control back', async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ error: 'A piece from your morning card is being made or posted right now.' }), {
        status: 409,
      }),
    )
    const onDeleted = open()
    fireEvent.change(screen.getByLabelText(/to confirm/), { target: { value: NAME } })
    fireEvent.click(screen.getByRole('button', { name: 'Delete everything' }))
    expect(await screen.findByRole('alert')).toBeTruthy()
    expect(screen.getByText(/being made or posted right now/)).toBeTruthy()
    expect(onDeleted).not.toHaveBeenCalled()
  })

  it('"Keep it" closes the confirm and forgets what was typed', () => {
    open()
    fireEvent.change(screen.getByLabelText(/to confirm/), { target: { value: NAME } })
    fireEvent.click(screen.getByRole('button', { name: 'Keep it' }))
    fireEvent.click(screen.getByRole('button', { name: 'Delete morning editorial' }))
    expect((screen.getByLabelText(/to confirm/) as HTMLInputElement).value).toBe('')
  })
})
