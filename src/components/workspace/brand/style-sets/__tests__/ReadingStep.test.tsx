/**
 * What we read: the engine lists every piece of the example's text as its own leave-out. They show
 * as one row that flips them all (Fish, 28 Oct); Paint still sends every id.
 */
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent, within } from '@testing-library/react'
import { ReadingStep } from '../ReadingStep'
import type { StyleRound } from '@/lib/brand/style-set-generator'

const words = Array.from({ length: 26 }, (_, i) => ({ id: `leave:words:${i + 1}:0`, text: `Line ${i + 1}`, why: "The example's words. The preview uses an approved piece instead.", checked: true }))

function round(): StyleRound {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    kind: 'image_carousel',
    mode: 'make_it_mine',
    status: 'running',
    stage: 'awaiting_approval',
    approved: false,
    error: null,
    reference: null,
    brand: null,
    reading: {
      keep: [{ id: 'keep:1', text: 'Cover: headline, body, photo.', checked: true }],
      leaveOut: [
        ...words,
        { id: 'leave:logo', text: "The example's logo", why: 'Your logo file is placed on top after painting.', checked: true },
        { id: 'leave:colour:ffaec3', text: '#ffaec3', why: 'This colour is not in the brand.', checked: true },
      ],
    },
    quote: { usageCents: 265, minutes: 3, roundsLeftThisWeek: 2 },
    eta: null,
    story: null,
    variations: [],
  } as StyleRound
}

describe('ReadingStep leave-out', () => {
  it('shows no Paint form for a reading that approved itself (ENG-1766)', () => {
    render(<ReadingStep round={{ ...round(), stage: 'reading', approved: true }} busy={false} onBack={() => {}} onApprove={() => {}} />)
    expect(screen.getByTestId('style-set-reading-wait')).toBeInTheDocument()
    expect(screen.queryByTestId('reading-paint')).toBeNull()
  })

  it('shows the example words as one row, with the pieces behind Show them', () => {
    render(<ReadingStep round={round()} busy={false} onBack={() => {}} onApprove={() => {}} />)
    const out = screen.getByTestId('reading-leave-out')
    expect(within(out).getAllByRole('button', { pressed: false })).toHaveLength(3)
    expect(within(out).getByText('3 of 3')).toBeInTheDocument()
    expect(within(out).getByTestId('reading-words')).toHaveTextContent('26 pieces of text')
    expect(within(out).queryByText('Line 1')).toBeNull()
    fireEvent.click(within(out).getByRole('button', { name: /Show them/ }))
    expect(within(out).getByTestId('reading-words-list').querySelectorAll('li')).toHaveLength(26)
  })

  it('flips every word at once and still sends each id on Paint', () => {
    const onApprove = vi.fn()
    render(<ReadingStep round={round()} busy={false} onBack={() => {}} onApprove={onApprove} />)
    fireEvent.click(screen.getByTestId('reading-paint'))
    expect(onApprove.mock.calls[0][0].leaveOut).toHaveLength(28)
    fireEvent.click(screen.getByTestId('reading-words'))
    expect(screen.getByTestId('reading-words')).toHaveAttribute('aria-pressed', 'true')
    expect(within(screen.getByTestId('reading-leave-out')).getByText('2 of 3')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('reading-paint'))
    expect(onApprove.mock.calls[1][0].leaveOut).toEqual(['leave:logo', 'leave:colour:ffaec3'])
  })
})
