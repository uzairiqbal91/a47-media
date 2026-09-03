/**
 * ENG-439 U2 — the phone navigation for a client workspace.
 *
 * Release 1 shipped six tabs in a sideways-scrolling strip as an explicit stopgap. It scrolled
 * rather than squeezing, which kept the no-horizontal-page-scroll rule honest, but it buried both
 * primary destinations among six small targets. This replaces it with a two-option pill plus an
 * overflow control (R1, R2).
 *
 * `jsdom` has no CSS engine, so it cannot see that `lg:hidden` hides anything — both treatments are
 * in the tree at once. Every assertion below therefore scopes itself to one treatment's container
 * rather than searching the whole document, or it would match the other one and prove nothing.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, within, fireEvent } from '@testing-library/react'
import { WorkspaceTabs } from '../WorkspaceTabs'

let pathname = '/w/ws-1'
vi.mock('next/navigation', () => ({ usePathname: () => pathname }))

let awaitingReviewCount = 3
vi.mock('../WorkspaceProvider', () => ({
  useWorkspace: () => ({ awaitingReviewCount }),
}))

/** The pill and the overflow button live in the `lg:hidden` row; the strip in the `hidden lg:flex` one. */
function phoneRow(container: HTMLElement): HTMLElement {
  const row = container.querySelector('.lg\\:hidden')
  if (!(row instanceof HTMLElement)) throw new Error('phone row not rendered')
  return row
}
function desktopStrip(container: HTMLElement): HTMLElement {
  const strip = container.querySelector('.lg\\:flex')
  if (!(strip instanceof HTMLElement)) throw new Error('desktop strip not rendered')
  return strip
}

beforeEach(() => {
  pathname = '/w/ws-1'
  awaitingReviewCount = 3
})

describe('the phone pill — two destinations, not six (R1)', () => {
  it('offers exactly two primary links', () => {
    const { container } = render(<WorkspaceTabs workspaceId="ws-1" />)
    expect(within(phoneRow(container)).getAllByRole('link')).toHaveLength(2)
  })

  it('sends Feed to the library route, which is already unscoped (KTD11, KTD2)', () => {
    // The whole of R6 rides on this href. `/w/[id]/library` passes no `conversationId`, so
    // `ContentFeed` renders the workspace's content rather than one chat's.
    const { container } = render(<WorkspaceTabs workspaceId="ws-1" />)
    const [chat, feed] = within(phoneRow(container)).getAllByRole('link')
    expect(chat).toHaveAttribute('href', '/w/ws-1')
    expect(feed).toHaveAttribute('href', '/w/ws-1/library')
  })

  it('marks Chat current on arrival, and Feed current on the library route', () => {
    const first = render(<WorkspaceTabs workspaceId="ws-1" />)
    const [chat, feed] = within(phoneRow(first.container)).getAllByRole('link')
    expect(chat).toHaveAttribute('aria-current', 'page')
    expect(feed).not.toHaveAttribute('aria-current')

    pathname = '/w/ws-1/library'
    const second = render(<WorkspaceTabs workspaceId="ws-1" />)
    const [chat2, feed2] = within(phoneRow(second.container)).getAllByRole('link')
    expect(feed2).toHaveAttribute('aria-current', 'page')
    expect(chat2).not.toHaveAttribute('aria-current')
  })
})

describe('the awaiting-review count (R3)', () => {
  it('renders the number on the Feed segment', () => {
    const { container } = render(<WorkspaceTabs workspaceId="ws-1" />)
    expect(within(phoneRow(container)).getByText('3')).toBeInTheDocument()
  })

  it('says what the number counts, for a reader who cannot see it beside the word', () => {
    const { container } = render(<WorkspaceTabs workspaceId="ws-1" />)
    const [, feed] = within(phoneRow(container)).getAllByRole('link')
    expect(feed).toHaveAccessibleName('Feed, 3 awaiting review')
  })

  it('renders no badge at zero — an empty queue is not a "0" to look at', () => {
    awaitingReviewCount = 0
    const { container } = render(<WorkspaceTabs workspaceId="ws-1" />)
    const row = phoneRow(container)
    expect(within(row).queryByText('0')).toBeNull()
    expect(within(row).getAllByRole('link')[1]).toHaveAccessibleName('Feed')
  })

  it('survives a workspace with no stats row at all', () => {
    // The provider resolves a missing stats row to 0 before it reaches here.
    awaitingReviewCount = 0
    const { container } = render(<WorkspaceTabs workspaceId="ws-1" />)
    expect(within(phoneRow(container)).getAllByRole('link')[1]).toHaveAccessibleName('Feed')
  })
})

describe('the overflow control (R2)', () => {
  it('is not called "More", which the app bar already uses on this same screen', () => {
    // `MobileTabBar` renders its own `More` button opening a sheet titled "More" on every screen in
    // this shell. Two controls a thumb apart under one word, going to different places, is the
    // collision this label avoids.
    const { container } = render(<WorkspaceTabs workspaceId="ws-1" />)
    const button = within(phoneRow(container)).getByRole('button')
    expect(button).not.toHaveTextContent(/^More$/)
    expect(button).toHaveTextContent('Setup')
  })

  it('opens a sheet carrying the four remaining destinations', () => {
    const { container } = render(<WorkspaceTabs workspaceId="ws-1" />)
    fireEvent.click(within(phoneRow(container)).getByRole('button'))

    for (const label of ['Brand Setup', 'Automations', 'Connectors', 'Agent Config']) {
      expect(screen.getByRole('link', { name: new RegExp(label) })).toHaveAttribute(
        'href',
        expect.stringContaining('/w/ws-1/')
      )
    }
  })

  it('marks every desktop-only row as such BEFORE it is tapped — and not the one that reads on a phone', () => {
    const { container } = render(<WorkspaceTabs workspaceId="ws-1" />)
    fireEvent.click(within(phoneRow(container)).getByRole('button'))
    // ENG-481: the Brand Setup overview reads on a phone (its editors stay walled one tap
    // deeper), so it carries no mark. The other three still do.
    expect(screen.getAllByText('Desktop')).toHaveLength(3)
    const brand = screen.getByRole('link', { name: /Brand Setup/ })
    expect(within(brand).queryByText('Desktop')).toBeNull()
  })
})

describe('desktop is untouched (R5)', () => {
  it('still renders all six tabs with their desktop wording', () => {
    const { container } = render(<WorkspaceTabs workspaceId="ws-1" />)
    const strip = desktopStrip(container)
    expect(within(strip).getAllByRole('link')).toHaveLength(6)
    for (const label of [
      'Chat + Feed', 'Content Library', 'Brand Setup',
      'Automations', 'Connectors', 'Agent Config',
    ]) {
      expect(within(strip).getByRole('link', { name: label })).toBeInTheDocument()
    }
  })

  it('does not carry the pill’s phone wording', () => {
    const { container } = render(<WorkspaceTabs workspaceId="ws-1" />)
    const strip = desktopStrip(container)
    expect(within(strip).queryByRole('link', { name: 'Chat' })).toBeNull()
    expect(within(strip).queryByRole('link', { name: 'Feed' })).toBeNull()
  })
})

describe('every phone control meets the 44px floor', () => {
  it('holds for both pill segments and the overflow button', () => {
    const { container } = render(<WorkspaceTabs workspaceId="ws-1" />)
    const row = phoneRow(container)
    const controls = [...within(row).getAllByRole('link'), within(row).getByRole('button')]
    expect(controls).toHaveLength(3)
    for (const control of controls) {
      expect(control.className).toContain('min-h-[44px]')
    }
  })

  it('holds for the sheet’s rows too', () => {
    const { container } = render(<WorkspaceTabs workspaceId="ws-1" />)
    fireEvent.click(within(phoneRow(container)).getByRole('button'))
    for (const label of ['Brand Setup', 'Automations', 'Connectors', 'Agent Config']) {
      const row = screen.getByRole('link', { name: new RegExp(label) })
      expect(row.className).toContain('min-h-[44px]')
    }
  })
})

describe('one source of truth for the six destinations', () => {
  it('the desktop strip is exactly the pill’s two plus the sheet’s four', () => {
    // The wiring assertion, not a count: if a future edit adds a tab to only one treatment, the
    // totals stop agreeing here. It is the cheapest guard against the two navigations drifting.
    const { container } = render(<WorkspaceTabs workspaceId="ws-1" />)

    // Read both closed-state treatments FIRST. Radix marks the rest of the page `aria-hidden` while
    // the sheet is open, so a role query run afterwards finds neither the strip nor the pill.
    const desktopHrefs = within(desktopStrip(container))
      .getAllByRole('link')
      .map((a) => a.getAttribute('href'))
    const pillHrefs = within(phoneRow(container))
      .getAllByRole('link')
      .map((a) => a.getAttribute('href'))

    fireEvent.click(within(phoneRow(container)).getByRole('button'))
    const sheetHrefs = ['Brand Setup', 'Automations', 'Connectors', 'Agent Config'].map((label) =>
      screen.getByRole('link', { name: new RegExp(label) }).getAttribute('href')
    )

    expect(new Set(desktopHrefs)).toEqual(new Set([...pillHrefs, ...sheetHrefs]))
  })
})
