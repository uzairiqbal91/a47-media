/**
 * ENG-1504 (C12) — "What worked?" beside Approve: optional chips and a short note, sent with the
 * approval. Approving without one sends exactly what it always did.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'

import { PieceDecisionRow, approvalNoteFrom } from '../PieceDecisionRow'
import { setPhone } from './fixtures/viewport'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const DETAIL = { id: 'piece-1', reviewStatus: 'pending_review' }

function mockFetch() {
  const fetchMock = vi.fn(async () => new Response(JSON.stringify({ contentOutput: {} }), { status: 200 }))
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

afterEach(() => vi.unstubAllGlobals())

describe('approvalNoteFrom', () => {
  it('names the chips picked, then the words typed; empty when neither', () => {
    expect(approvalNoteFrom(['Copy', 'Photos'], ' Great hook ')).toBe('Worked: copy, photos. Great hook')
    expect(approvalNoteFrom([], 'Great hook')).toBe('Great hook')
    expect(approvalNoteFrom([], '  ')).toBe('')
  })
})

describe('PieceDecisionRow — What worked?', () => {
  it('sends the note with the approval', async () => {
    setPhone(false)
    const fetchMock = mockFetch()
    render(<PieceDecisionRow detail={DETAIL} workspaceId="ws" onApproved={() => undefined} />)
    fireEvent.click(screen.getByRole('button', { name: 'Design' }))
    expect(screen.getByRole('button', { name: 'Design' }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.change(screen.getByLabelText('What worked (optional)'), { target: { value: 'The cover photo' } })
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    const body = JSON.parse(((fetchMock.mock.calls[0] as unknown) as [string, RequestInit])[1].body as string)
    expect(body).toEqual({ action: 'approve', approval_note: 'Worked: design. The cover photo' })
  })

  it('approving without a note sends only the approval', async () => {
    setPhone(false)
    const fetchMock = mockFetch()
    render(<PieceDecisionRow detail={DETAIL} workspaceId="ws" onApproved={() => undefined} />)
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(JSON.parse(((fetchMock.mock.calls[0] as unknown) as [string, RequestInit])[1].body as string)).toEqual({ action: 'approve' })
  })
})
