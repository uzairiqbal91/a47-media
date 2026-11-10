/**
 * ENG-2009 — "Reject & fix it" in the Reject box, and what the Library card says about the fix.
 */
import { describe, it, expect, vi } from 'vitest'
import { render, screen, waitFor, fireEvent } from '@testing-library/react'

import { RejectDialog } from '../RejectDialog'
import { fixLine, isFixing } from '../PieceFixLine'
import { applyFixAnswers, fixingIdsKey } from '../useFixStatusPoll'
import type { FeedItem } from '../ContentFeedItem'
import { submitAccepted } from '@/lib/dashboard/submit-result'
import type { PieceFixCard } from '@/lib/content/staff-fix-rules'

const CONV = '66666666-6666-4666-8666-666666666666'

describe('the Reject box', () => {
  it('offers Just reject and Reject & fix it to the team, with the same note', async () => {
    const onConfirm = vi.fn(async () => submitAccepted())
    render(<RejectDialog open onOpenChange={vi.fn()} onConfirm={onConfirm} fixOption={{ usedUp: false }} />)
    expect(screen.queryByRole('button', { name: /reject piece/i })).not.toBeInTheDocument()
    expect(screen.getByTestId('reject-fix-hint')).toHaveTextContent(/keeps the story/i)

    fireEvent.click(screen.getByRole('button', { name: 'Something else' }))
    fireEvent.change(screen.getByLabelText(/say a little more/i), { target: { value: 'Headline is wrong' } })
    fireEvent.click(screen.getByRole('button', { name: 'Reject & fix it' }))
    await waitFor(() => expect(onConfirm).toHaveBeenCalledWith('Headline is wrong', { fix: true }))
  })

  it('Just reject sends no fix', async () => {
    const onConfirm = vi.fn(async () => submitAccepted())
    render(<RejectDialog open onOpenChange={vi.fn()} onConfirm={onConfirm} fixOption={{ usedUp: false }} />)
    fireEvent.click(screen.getByRole('button', { name: 'Wrong angle' }))
    fireEvent.click(screen.getByRole('button', { name: 'Just reject' }))
    await waitFor(() => expect(onConfirm).toHaveBeenCalledWith('Wrong angle', { fix: false }))
  })

  it('greys the fix out after three, and says to use chat', () => {
    render(<RejectDialog open onOpenChange={vi.fn()} onConfirm={vi.fn(async () => submitAccepted())} fixOption={{ usedUp: true }} />)
    fireEvent.click(screen.getByRole('button', { name: 'Wrong angle' }))
    expect(screen.getByRole('button', { name: 'Reject & fix it' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Just reject' })).toBeEnabled()
    expect(screen.getByTestId('reject-fix-hint')).toHaveTextContent(/try chat/i)
  })

  it('without the option it is the one Reject button, as before', async () => {
    const onConfirm = vi.fn(async () => submitAccepted())
    render(<RejectDialog open onOpenChange={vi.fn()} onConfirm={onConfirm} />)
    expect(screen.queryByRole('button', { name: 'Reject & fix it' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Too long' }))
    fireEvent.click(screen.getByRole('button', { name: /reject piece/i }))
    await waitFor(() => expect(onConfirm).toHaveBeenCalledWith('Too long'))
  })
})

const card = (fix: Partial<PieceFixCard> | null, reviewStatus: string) => ({
  reviewStatus,
  fix: fix ? { state: 'fixing' as const, note: 'Headline is wrong', reply: null, conversationId: CONV, count: 1, ...fix } : null,
})

describe('the card line', () => {
  it('says Fixing with the note while it runs', () => {
    expect(isFixing(card({}, 'rejected'))).toBe(true)
    // The agent's render leaves the piece draft mid-fix: still fixing.
    expect(isFixing(card({}, 'draft'))).toBe(true)
    expect(isFixing(card({}, 'approved'))).toBe(false)
    expect(fixLine(card({}, 'rejected'))).toBe('Fixing — your note: “Headline is wrong”')
  })

  it('says what came of it once back in review', () => {
    expect(fixLine(card({ state: 'changed', reply: 'I changed the headline.' }, 'pending_review'))).toBe('Fixed from your note. I changed the headline.')
    expect(fixLine(card({ state: 'unchanged', reply: 'No licensed photo exists.' }, 'pending_review'))).toBe('Not changed yet — the AI says: No licensed photo exists.')
    expect(fixLine(card({ state: 'unchanged' }, 'pending_review'))).toBe('Couldn’t fix it: nothing was changed.')
  })

  it('goes quiet once the piece is decided again', () => {
    expect(fixLine(card({ state: 'changed' }, 'approved'))).toBeNull()
    expect(fixLine(card({ state: 'changed' }, 'rejected'))).toBeNull()
    expect(fixLine(card(null, 'pending_review'))).toBeNull()
  })
})

describe('the fix poll', () => {
  const item = (id: string, fix: PieceFixCard | null, reviewStatus = 'rejected') => ({ id, reviewStatus, rejectionReason: 'x', fix } as unknown as FeedItem)
  const running: PieceFixCard = { state: 'fixing', note: 'n', reply: null, conversationId: CONV, count: 1 }

  it('asks only about cards being fixed', () => {
    expect(fixingIdsKey([item('b', running), item('a', running), item('c', null), item('d', running, 'approved')])).toBe('a,b')
  })

  it('patches answered cards, but not one the viewer decided on meanwhile', () => {
    const done: PieceFixCard = { ...running, state: 'changed' }
    const next = applyFixAnswers(
      [item('a', running), item('b', running)],
      { a: { fix: done, reviewStatus: 'pending_review', rejectionReason: null }, b: { fix: done, reviewStatus: 'pending_review', rejectionReason: null } },
      (id) => id === 'b',
    )
    expect(next[0]).toMatchObject({ reviewStatus: 'pending_review', rejectionReason: null, fix: done })
    expect(next[1]).toMatchObject({ reviewStatus: 'rejected', fix: running })
  })
})
