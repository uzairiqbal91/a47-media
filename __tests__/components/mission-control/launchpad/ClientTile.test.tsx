/**
 * ENG-436 U4 — the client tile.
 *
 * Two things here are load-bearing beyond "it renders":
 *
 *  1. The MARKUP SHAPE. The overflow menu sits inside the tile, so the tile cannot be an <a>: nested
 *     interactive content is invalid HTML that crashes hydration in Next 16 (PR #218). The hydration
 *     guard below asserts the shape directly rather than trusting a comment to hold.
 *  2. The overflow control must be REACHABLE ON A PHONE. A control that only appears on hover does
 *     not exist on a touch screen, and the tile's whole job is to be usable with a thumb.
 */
import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import { ClientTile, formatRelativeActivity } from '@/components/mission-control/launchpad/ClientTile'
import type { LaunchpadClient } from '@/lib/mission-control/launchpad'

function client(overrides: Partial<LaunchpadClient> = {}): LaunchpadClient {
  return {
    id: 'ws-1',
    name: 'Daman Markets',
    amName: 'Asad',
    lastActivity: '2026-08-28T00:00:00Z',
    counts: { draft: 1, awaitingReview: 2, approved: 3, published: 4 },
    produced: 10,
    isTest: false,
    onboardingStatus: 'onboarded',
    compliance: { status: 'unknown' },
    ...overrides,
  }
}

describe('<ClientTile />', () => {
  it('links the client name to their workspace', () => {
    render(<ClientTile client={client()} />)
    const link = screen.getByRole('link', { name: /Daman Markets/ }) as HTMLAnchorElement
    expect(link.getAttribute('href')).toBe('/w/ws-1')
  })

  it('AE5 — renders "No AM" when nobody is assigned', () => {
    render(<ClientTile client={client({ amName: null })} />)
    expect(screen.getByText(/No AM/)).toBeTruthy()
  })

  it('shows the AM name and the relative activity on one line', () => {
    render(<ClientTile client={client()} />)
    expect(screen.getByText(/Asad · Active/)).toBeTruthy()
  })

  it('shows the produced total', () => {
    render(<ClientTile client={client({ produced: 42 })} />)
    expect(screen.getByText('42')).toBeTruthy()
  })

  it('carries the four counts as text, not colour alone (§12)', () => {
    render(<ClientTile client={client()} />)
    expect(
      screen.getByText(/1 draft, 2 awaiting review, 3 approved, 4 published/),
    ).toBeTruthy()
  })

  it('ENG-288 — warns when a regulated client has NO approvers', () => {
    // A live client is the only kind that can publish, so it is the only kind where "regulated with
    // nobody able to approve" is an active problem. It was discovered at publish time once.
    render(
      <ClientTile
        client={client({ compliance: { status: 'regulated', approvers: 0, jurisdiction: 'AE-CMA' } })}
      />,
    )
    expect(screen.getByText('No approvers')).toBeTruthy()
  })

  it('warns when a regulated client is BELOW the approver minimum but not at zero', () => {
    render(
      <ClientTile
        client={client({ compliance: { status: 'regulated', approvers: 1, jurisdiction: 'AE-CMA' } })}
      />,
    )
    expect(screen.getByText('Needs approvers')).toBeTruthy()
  })

  it('stays quiet for a healthy regulated client, an unregulated one, and an unknown read', () => {
    // The badge has to be RARE or it is not a warning. `unknown` in particular renders nothing: a
    // failed compliance read licenses no claim in either direction.
    for (const compliance of [
      { status: 'regulated' as const, approvers: 2, jurisdiction: 'AE-CMA' },
      { status: 'not_regulated' as const },
      { status: 'unknown' as const },
    ]) {
      const { unmount } = render(<ClientTile client={client({ compliance })} />)
      expect(screen.queryByText(/approvers/i)).toBeNull()
      unmount()
    }
  })

  it('hydration guard: no button or nested link sits inside the name link', () => {
    // The reason the tile is a div with a stretched link rather than a <Link> wrapper. A regression
    // here does not fail the build — it crashes at hydration, in the browser, for everyone.
    const { container } = render(<ClientTile client={client()} />)
    const nameLink = container.querySelector('a[href="/w/ws-1"]')!
    expect(nameLink.querySelector('button')).toBeNull()
    expect(nameLink.querySelector('a')).toBeNull()
  })

  it('AE7 — the overflow control opens a menu without navigating', async () => {
    render(<ClientTile client={client()} />)
    await userEvent.click(screen.getByRole('button', { name: /Actions for Daman Markets/ }))

    expect(screen.getByRole('menuitem', { name: /Brand Book/ })).toBeTruthy()
    expect(screen.getByRole('menuitem', { name: /Edit client/ })).toBeTruthy()
    expect(screen.getByRole('menuitem', { name: /Archive/ })).toBeTruthy()
  })

  it('AE7 — choosing Archive opens an in-page confirmation, not a browser popup', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm')
    render(<ClientTile client={client()} />)

    await userEvent.click(screen.getByRole('button', { name: /Actions for Daman Markets/ }))
    await userEvent.click(screen.getByRole('menuitem', { name: /Archive/ }))

    expect(screen.getByRole('alertdialog')).toBeTruthy()
    expect(screen.getByText(/Archive Daman Markets\?/)).toBeTruthy()
    // window.confirm blocks the browser thread and is unstyled on a phone. It must not come back.
    expect(confirmSpy).not.toHaveBeenCalled()
  })

  it('the overflow control is visible without hover, so it exists on a touch screen', () => {
    render(<ClientTile client={client()} />)
    const control = screen.getByRole('button', { name: /Actions for Daman Markets/ })
    const wrapper = control.closest('div')!
    // Hidden only from `lg` up, where hover exists. `opacity-0` without an `lg:` prefix would make
    // the menu unreachable on the phone this page was rebuilt for.
    expect(wrapper.className).toContain('opacity-100')
    expect(wrapper.className).toContain('lg:opacity-0')
  })

  it('R20 — the overflow control is a 44px tap target on touch, 32px from lg', () => {
    // `h-8 w-8` alone is 32px: a comfortable icon button for a pointer, an unreliable one for a
    // thumb. The unprefixed size is the one a phone gets, so it has to be the large one.
    render(<ClientTile client={client()} />)
    const control = screen.getByRole('button', { name: /Actions for Daman Markets/ })
    expect(control.className).toContain('h-11')
    expect(control.className).toContain('w-11')
    expect(control.className).toContain('lg:h-8')
  })

  it('R25 — no segment of the production bar is rust', () => {
    // Rust is reserved for the one "needs you" signal on this page. A rust segment
    // here would put rust on every tile, which is rust nowhere.
    const { container } = render(<ClientTile client={client()} />)
    const bar = container.querySelector('[aria-hidden="true"].flex.h-1\\.5')
    const classes = bar ? [...bar.children].map((c) => c.className).join(' ') : ''
    expect(classes).not.toContain('bg-primary')
    // …and it still distinguishes the four states, from the sanctioned status palette (§3.3).
    expect(classes).toContain('bg-amber-500')
    expect(classes).toContain('bg-editorial-teal')
    expect(classes).toContain('bg-editorial-ink')
  })

  it('ENG-954 — a small mark on the mapped client, nothing on a coworker client', () => {
    const { rerender } = render(<ClientTile client={client()} isOwnClient />)
    expect(screen.getByText('Your client')).toBeTruthy()
    expect(screen.queryByText('Yours')).toBeNull()
    expect(screen.queryByText('Company')).toBeNull()
    rerender(<ClientTile client={client()} />)
    expect(screen.queryByText('Your client')).toBeNull()
  })
})

describe('formatRelativeActivity', () => {
  const now = new Date('2026-08-28T12:00:00Z')

  it('says so plainly when there is no activity at all', () => {
    expect(formatRelativeActivity(null, now)).toBe('No activity yet')
    expect(formatRelativeActivity('not-a-date', now)).toBe('No activity yet')
  })

  it('collapses anything under an hour to "just now"', () => {
    // Deliberately coarse: a minute-level label is the one that can differ between the server render
    // and hydration.
    expect(formatRelativeActivity('2026-08-28T11:30:00Z', now)).toBe('Active just now')
  })

  it('counts hours, then days, then months, then years', () => {
    expect(formatRelativeActivity('2026-08-28T10:00:00Z', now)).toBe('Active 2h ago')
    expect(formatRelativeActivity('2026-08-25T12:00:00Z', now)).toBe('Active 3d ago')
    expect(formatRelativeActivity('2026-06-01T12:00:00Z', now)).toBe('Active 2mo ago')
    expect(formatRelativeActivity('2024-06-01T12:00:00Z', now)).toBe('Active 2y ago')
  })

  it('does not render a negative age for a clock-skewed future timestamp', () => {
    expect(formatRelativeActivity('2026-08-29T12:00:00Z', now)).toBe('Active just now')
  })
})
