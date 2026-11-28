/**
 * ENG-533 (ENG-529 U3) — the morning card on a phone.
 *
 * Playwright is not set up in this repo, so the phone contract is asserted here and then hand-checked
 * at 390×844 in a browser (described in the PR). Everything below is a rule that a real device would
 * make obvious and that jsdom can still pin: ONE primary control, where it lives, the 44px floor,
 * and the two ways this page could return nothing on a desktop.
 *
 * `jsdom` has no CSS engine — `lg:hidden` hides nothing and `above-mobile-nav-flush` positions
 * nothing — so every assertion is about the MARKUP that would produce the layout, not about pixels
 * the runtime cannot measure. That is the same honest limit `WorkspaceTabs-phone.test.tsx` works
 * inside, and it is why the hand-check is not optional.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'

import { TodayCard, FALLBACK_CLEARANCE_PX } from '../TodayCard'
import { WORKSPACE_ID, plan, view } from './today-fixtures'
import type { TodayView } from '@/lib/editorial/today-view'

let viewport = { isPhone: true, isResolved: true }
vi.mock('@/hooks/useIsPhoneViewport', () => ({
  useViewport: () => viewport,
  useIsPhoneViewport: () => viewport.isPhone,
}))

const fetchMock = vi.fn()

function serve(payload: TodayView) {
  fetchMock.mockImplementation(async (_url: string, init?: RequestInit) => {
    if (!init || init.method !== 'POST') {
      return { ok: true, status: 200, json: async () => payload }
    }
    return { ok: true, status: 200, json: async () => ({ ok: true }) }
  })
}

beforeEach(() => {
  viewport = { isPhone: true, isResolved: true }
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => vi.unstubAllGlobals())

async function renderPhone(payload: TodayView = view()) {
  serve(payload)
  const utils = render(<TodayCard workspaceId={WORKSPACE_ID} date={null} />)
  await waitFor(() => expect(fetchMock).toHaveBeenCalled())
  return utils
}

/** The sticky bar, by the test id the component stamps on it. */
function confirmBar(container: HTMLElement): HTMLElement {
  const bar = container.querySelector('[data-testid="today-confirm-bar"]')
  if (!(bar instanceof HTMLElement)) throw new Error('the confirm bar is not rendered')
  return bar
}

describe('exactly one primary control, and it is in the sticky bar', () => {
  it('renders ONE Confirm button on the whole screen', async () => {
    const { container } = await renderPhone()
    await screen.findByRole('button', { name: /Confirm today’s plan/ })

    // Not "at least one". Two Approve buttons on one phone screen — one pinned, one scrolled away
    // — is the failure `PhoneDecisionBar` was written to remove, and nothing in the markup says
    // which one is the real one.
    expect(screen.getAllByRole('button', { name: /Confirm today’s plan/ })).toHaveLength(1)
    expect(confirmBar(container).contains(screen.getByRole('button', { name: /Confirm today’s plan/ }))).toBe(true)
  })

  it('each pick fills at most one button, the answer that is on; Confirm is in the bar', async () => {
    const { container } = await renderPhone()
    await screen.findByRole('button', { name: /Confirm today’s plan/ })

    // ENG-1486 (Fish, 23 Oct, layout A) — Keep / Swap / Drop are accent buttons now, so a pick card
    // does fill one: the answer that is on, which is how the card shows what was decided. Never
    // more than one per card, so the card still reads as one answer, and the day's decision stays
    // the bar's.
    const isFilled = (button: Element) => button.className.split(/\s+/).includes('bg-primary')
    for (const group of screen.getAllByRole('group', { name: /What to do with/ })) {
      expect([...group.querySelectorAll('button')].filter(isFilled).length).toBeLessThanOrEqual(1)
    }
    const confirm = screen.getByRole('button', { name: /Confirm today’s plan/ })
    expect(isFilled(confirm)).toBe(true)
    expect(confirmBar(container).contains(confirm)).toBe(true)
  })

  it('pins the bar above the tab bar rather than a strip above it', async () => {
    // `above-mobile-nav-flush` sets `bottom` to `tab-bar-h + safe-bottom`, so the bar sits ON TOP
    // of the tab bar. `safe-bottom-inset` must NOT also be here: the tab bar is the element flush
    // with the screen edge and carries the inset, and adding it twice leaves ~34px of dead space
    // inside the bar on a notched iPhone.
    const { container } = await renderPhone()
    await screen.findByRole('button', { name: /Confirm today’s plan/ })

    const bar = confirmBar(container)
    expect(bar.className).toContain('fixed')
    expect(bar.className).toContain('above-mobile-nav-flush')
    expect(bar.className).not.toContain('safe-bottom-inset')
  })

  it('reserves MEASURED clearance above the bar so the last control is reachable', async () => {
    // The bar is `fixed`, so it takes no space in flow. Without a spacer the pause switch below the
    // history strip sits under it with no way to scroll it out — which is exactly what a fixed
    // `h-24` (96px) did on a real 390x844 phone, where the occluded band measures ~153px.
    //
    // jsdom gives every rect zeros but DOES report an `innerHeight`, so the effect runs and writes
    // a measured pixel height — which is the property under test. The number it lands on here is
    // meaningless; that it is an INLINE MEASURED height rather than a Tailwind constant is not.
    const { container } = await renderPhone()
    await screen.findByRole('button', { name: /Confirm today’s plan/ })

    const spacer = container.querySelector('[data-testid="today-confirm-clearance"]')
    expect(spacer).toBeTruthy()
    expect(spacer).toHaveAttribute('aria-hidden')
    expect((spacer as HTMLElement).style.height).toMatch(/^\d+px$/)
    // A `h-*` utility here is precisely what shipped the bug.
    expect((spacer as HTMLElement).className).not.toMatch(/\bh-\d/)
  })

  it('keeps the pre-measurement fallback at least as tall as a real phone’s occluded band', async () => {
    // Imported from production, not retyped: 153px is what a 390x844 iPhone measured (an 89px
    // two-line bar sitting 64px up on `above-mobile-nav-flush`). Anyone lowering this constant back
    // toward the old 96 re-traps the pause switch on the first frame and on any browser without
    // ResizeObserver.
    expect(FALLBACK_CLEARANCE_PX).toBeGreaterThanOrEqual(153)
  })

  it('renders no clearance spacer on a desktop, where the bar is sticky and takes its own space', async () => {
    viewport = { isPhone: false, isResolved: true }
    const { container } = await renderPhone()
    await screen.findByRole('button', { name: /Confirm today’s plan/ })

    expect(container.querySelector('[data-testid="today-confirm-clearance"]')).toBeNull()
  })
})

describe('every phone control meets the 44px floor', () => {
  it('holds for the Confirm button, the decision segments and the pause switch', async () => {
    const { container } = await renderPhone()
    await screen.findByRole('button', { name: /Confirm today’s plan/ })

    const controls = [...container.querySelectorAll('button, a')]
    expect(controls.length).toBeGreaterThan(5)
    for (const control of controls) {
      // Source links are inline inside a sentence and are exempt: an inline link cannot be 44px
      // tall without breaking the paragraph it sits in, which is why they are not the tap target
      // for anything a decision depends on.
      if (control.tagName === 'A' && control.getAttribute('target') === '_blank') continue
      expect(control.className).toContain('min-h-[44px]')
    }
  })
})

describe('the page never returns nothing on a desktop', () => {
  it('renders a spacer, not null, in the frame before the viewport is measured', () => {
    // The page column is `empty:hidden`. A page that returns null collapses the column and the chat panel
    // silently takes the whole width — a layout bug that looks like the page failing to load.
    viewport = { isPhone: false, isResolved: false }
    const { container } = render(<TodayCard workspaceId={WORKSPACE_ID} date={null} />)

    expect(container.firstElementChild).not.toBeNull()
    expect(container.firstElementChild!.className).toContain('hidden lg:block')
  })

  it('renders something for every plan status the card can be handed', async () => {
    // Each of these is a real state the card is reached in. Any one of them rendering nothing
    // collapses the page column, so this is a wiring assertion, not a copy one.
    for (const status of ['planning', 'proposed', 'confirmed', 'executing', 'completed', 'cancelled', 'empty', 'failed'] as const) {
      fetchMock.mockReset()
      const payload = view({
        today: { plan: plan({ status }), items: [], events: [] },
        preview: null,
      })
      const { container, unmount } = await renderPhone(payload)
      await waitFor(() => expect(container.textContent?.trim().length ?? 0).toBeGreaterThan(0))
      unmount()
    }
  })

  it('renders something when the workspace has no routine at all', async () => {
    const { container } = await renderPhone(
      view({ routine: null, today: null, preview: null, planDate: null }),
    )
    await screen.findByText('No newsroom set up yet')
    expect(container.textContent?.trim().length ?? 0).toBeGreaterThan(0)
  })
})

describe('the desktop-only destination is marked before the tap', () => {
  it('says the connectors page needs a bigger screen, on a phone', async () => {
    // R2's rule: a row that looks ordinary and then refuses reads as broken; one that says so
    // first reads as honest.
    await renderPhone(view({ instagramConnected: false }))
    expect(
      await screen.findByRole('link', { name: /Connect Instagram \(needs a bigger screen\)/ }),
    ).toBeInTheDocument()
  })

  it('drops the note on a desktop, where the page opens fine', async () => {
    viewport = { isPhone: false, isResolved: true }
    await renderPhone(view({ instagramConnected: false }))

    const link = await screen.findByRole('link', { name: /Connect Instagram/ })
    expect(link).not.toHaveAccessibleName(/bigger screen/)
  })
})
