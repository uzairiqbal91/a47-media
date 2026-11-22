/**
 * ENG-2224: with the sidebar open, a row whose label is cut off ("Website showc…") shows its full name in
 * the same tooltip the closed sidebar uses, on hover or keyboard focus. A label that fits shows nothing.
 * jsdom has no layout, so each test sets the label's scrollWidth / clientWidth by hand.
 */
import { describe, it, expect, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { Sidebar, isLabelCutOff } from '../sidebar'
import { ClientsNav } from '@/components/mission-control/ClientsNav'

vi.mock('next/navigation', () => ({ usePathname: () => '/dashboard' }))

const WEEK = {
  plan: 'creator' as const,
  weeklyLimitCents: 375,
  usedCents: 150,
  resetsAt: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString(),
  extraCents: 0,
  isStaff: false,
}

/** Gives a row's label the widths it would have in a browser: 143 px of text in a 131 px column. */
function sizeLabel(link: HTMLElement, { text, box }: { text: number; box: number }) {
  const label = link.querySelector<HTMLElement>('.shell-nav-label')
  if (!label) throw new Error('row has no .shell-nav-label')
  Object.defineProperty(label, 'scrollWidth', { configurable: true, value: text })
  Object.defineProperty(label, 'clientWidth', { configurable: true, value: box })
}

function focusRow(name: string) {
  const link = screen.getByRole('link', { name })
  act(() => {
    link.focus()
    fireEvent.focus(link)
  })
  return link
}

describe('isLabelCutOff', () => {
  it('is true only when the label is wider than its column', () => {
    const row = document.createElement('a')
    const label = document.createElement('span')
    label.className = 'shell-nav-label'
    row.appendChild(label)
    Object.defineProperty(label, 'clientWidth', { configurable: true, value: 131 })
    Object.defineProperty(label, 'scrollWidth', { configurable: true, value: 143, writable: true })
    expect(isLabelCutOff(row)).toBe(true)
    Object.defineProperty(label, 'scrollWidth', { configurable: true, value: 119 })
    expect(isLabelCutOff(row)).toBe(false)
    expect(isLabelCutOff(document.createElement('div'))).toBe(false)
    expect(isLabelCutOff(null)).toBe(false)
  })
})

describe('Sidebar open: full name for a cut-off label', () => {
  it('shows "Website showcase" when its label is cut off', async () => {
    render(<Sidebar usage={WEEK} isStaff showcaseReview open />)
    sizeLabel(screen.getByRole('link', { name: 'Website showcase' }), { text: 143, box: 131 })
    focusRow('Website showcase')
    expect(await screen.findByRole('tooltip', { name: 'Website showcase' })).toBeInTheDocument()
  })

  it('shows nothing for a label that fits', () => {
    render(<Sidebar usage={WEEK} isStaff showcaseReview open />)
    sizeLabel(screen.getByRole('link', { name: 'Mission Control' }), { text: 119, box: 131 })
    focusRow('Mission Control')
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
  })
})

describe('Sidebar closed: every row keeps its tooltip', () => {
  it('shows the name whether or not the label would fit', async () => {
    render(<Sidebar usage={WEEK} isStaff showcaseReview open={false} />)
    focusRow('Home')
    expect(await screen.findByRole('tooltip', { name: 'Home' })).toBeInTheDocument()
  })
})

describe('Mission Control rows (ClientsNav)', () => {
  const renderMc = (open: boolean) =>
    render(
      <Sidebar
        usage={WEEK}
        isStaff
        product="mission-control"
        open={open}
        renderExtra={({ open: o }) => (
          <ClientsNav open={o} isStaff clients={[{ id: 'p', name: 'Pandan Lane Coffee Roasters' }]} />
        )}
      />,
    )

  it('shows a cut-off client name in full when the sidebar is open', async () => {
    renderMc(true)
    sizeLabel(screen.getByRole('link', { name: 'Pandan Lane Coffee Roasters' }), { text: 210, box: 131 })
    focusRow('Pandan Lane Coffee Roasters')
    expect(await screen.findByRole('tooltip', { name: 'Pandan Lane Coffee Roasters' })).toBeInTheDocument()
  })

  it('shows the row name when the sidebar is closed (the row now passes the tooltip props to its link)', async () => {
    renderMc(false)
    focusRow('Dashboard')
    expect(await screen.findByRole('tooltip', { name: 'Dashboard' })).toBeInTheDocument()
  })
})
