/**
 * ENG-436 U4 — the health-check line.
 *
 * The whole reason this component has three states instead of two: until now the page could not tell
 * "nothing needs a human" apart from "we could not find out". A failed count contributed zero and
 * rendered as the most reassuring sentence on the page, produced by an outage.
 */
import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { HealthLine } from '@/components/mission-control/launchpad/HealthLine'

const base = {
  liveClients: 3,
  needsYou: 12,
  partial: false,
  produced: 1204,
  onOpenNeedsYou: () => {},
}

describe('<HealthLine />', () => {
  it('reads "N live clients · M need you · P pieces produced"', () => {
    render(<HealthLine {...base} />)
    expect(screen.getByText('3')).toBeTruthy()
    expect(screen.getByText(/live clients/)).toBeTruthy()
    expect(screen.getByText('12 need you')).toBeTruthy()
    expect(screen.getByText('1,204')).toBeTruthy()
    expect(screen.getByText(/pieces produced/)).toBeTruthy()
  })

  it('singularises one client and one piece', () => {
    // The line is stitched from several spans, so read the whole sentence rather than a fragment.
    const { container } = render(<HealthLine {...base} liveClients={1} produced={1} />)
    const line = container.textContent ?? ''
    expect(line).toContain('1 live client ')
    expect(line).not.toContain('live clients')
    expect(line).toContain('1 piece produced')
    expect(line).not.toContain('pieces produced')
  })

  it('AE2 — with zero and every count loaded, it reads "nothing needs you" and is NOT a link', () => {
    render(<HealthLine {...base} needsYou={0} />)
    expect(screen.getByText(/nothing needs you/)).toBeTruthy()
    // Nothing to open, so nothing to click.
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('keeps a space between a large count and "need you"', () => {
    const { container } = render(<HealthLine {...base} needsYou={754} />)
    expect(container.textContent).toContain('754 need you')
    expect(container.textContent).not.toContain('754need you')
    expect(screen.getByRole('button', { name: '754 need you' })).toBeTruthy()
  })

  it('makes "M need you" rust and clickable when M > 0', async () => {
    const onOpen = vi.fn()
    render(<HealthLine {...base} needsYou={12} onOpenNeedsYou={onOpen} />)

    const trigger = screen.getByRole('button', { name: /12 need you/ })
    expect(trigger.className).toContain('text-primary')

    await userEvent.click(trigger)
    expect(onOpen).toHaveBeenCalledTimes(1)
  })

  it('AE11 — a partial count reads "can\'t count what needs you" and STILL links to the fold', async () => {
    const onOpen = vi.fn()
    render(<HealthLine {...base} needsYou={0} partial onOpenNeedsYou={onOpen} />)

    const trigger = screen.getByRole('button', { name: /can’t count what needs you/ })
    // Muted, not rust: this is an unknown, not an alarm. Rust is reserved for a real count.
    expect(trigger.className).not.toContain('text-primary')

    // Whatever did load is still worth opening.
    await userEvent.click(trigger)
    expect(onOpen).toHaveBeenCalledTimes(1)
    expect(screen.queryByText(/nothing needs you/)).toBeNull()
  })

  it('a partial count wins over a non-zero number — it is a floor, not a total', () => {
    // Reporting "5 need you" when a lane failed would be a confident wrong number.
    render(<HealthLine {...base} needsYou={5} partial />)
    expect(screen.getByRole('button', { name: /can’t count what needs you/ })).toBeTruthy()
    expect(screen.queryByText(/5 need you/)).toBeNull()
  })
})
