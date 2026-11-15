/**
 * ENG-436 U5 — the four fold rows.
 *
 * The behaviours worth pinning are the ones a passing render test would miss:
 *
 *  1. Folds start CLOSED on the server and on the first client render, and only then adopt the
 *     remembered state. Reading storage during render is a hydration mismatch, not a preference.
 *  2. "12 need you" in the health line has to open this fold from OUTSIDE, overriding a remembered
 *     closed state, and persist that.
 *  3. Platform alerts is absent at zero, and its header count comes from LIVE panel state — a header
 *     wired to the load-time total keeps saying "1" after the operator resolves the last alert in
 *     front of them.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import { LaunchpadFolds } from '@/components/mission-control/launchpad/LaunchpadFolds'
import type { LaunchpadClient, NeedsYouModel } from '@/lib/mission-control/launchpad'
import type { OpsAlertList } from '@/lib/mission-control/ops-alerts'

const USER = 'user-1'
const KEY = `a47.missionControl.folds.${USER}`

function installStorage(seed?: Record<string, string>) {
  const store = new Map<string, string>(Object.entries(seed ?? {}))
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
  })
  return store
}

const NO_ALERTS: OpsAlertList = { alerts: [], totals: { open: 0, acked: 0, resolved: 0 }, partial: false }

function client(overrides: Partial<LaunchpadClient> & { id: string }): LaunchpadClient {
  return {
    name: `Client ${overrides.id}`,
    amName: 'Asad',
    lastActivity: '2026-08-01T00:00:00Z',
    counts: { draft: 0, awaitingReview: 0, approved: 0, published: 0 },
    produced: 0,
    isTest: false,
    onboardingStatus: 'onboarding',
    compliance: { status: 'unknown' },
    ...overrides,
  }
}

const EMPTY_NEEDS: NeedsYouModel = { groups: [], shown: 0, total: 0, partial: false }

function needsYou(overrides: Partial<NeedsYouModel> = {}): NeedsYouModel {
  return { ...EMPTY_NEEDS, ...overrides }
}

function renderFolds(props: Partial<Parameters<typeof LaunchpadFolds>[0]> = {}) {
  return render(
    <LaunchpadFolds
      userId={USER}
      needsYou={EMPTY_NEEDS}
      onboarding={[]}
      testClients={[]}
      opsAlerts={NO_ALERTS}
      {...props}
    />,
  )
}

beforeEach(() => {
  installStorage()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('<LaunchpadFolds /> — the four rows', () => {
  it('renders Needs you, Onboarding and Test clients, all collapsed', () => {
    renderFolds()
    for (const title of ['Needs you', 'Onboarding', 'Test clients']) {
      const trigger = screen.getByRole('button', { name: new RegExp(title) })
      expect(trigger.getAttribute('data-state')).toBe('closed')
    }
  })

  it('ENG-2109: Self-serve brands has its own row only when there are any', () => {
    const { unmount } = renderFolds()
    expect(screen.queryByRole('button', { name: /Self-serve brands/ })).toBeNull()
    unmount()
    renderFolds({ selfServeBrands: [client({ id: 's1' }), client({ id: 's2' })] })
    expect(screen.getByRole('button', { name: /Self-serve brands\s*2/ })).toBeTruthy()
  })

  it('shows a count in each header', () => {
    renderFolds({
      needsYou: needsYou({ total: 12 }),
      onboarding: [client({ id: 'a' }), client({ id: 'b' })],
      testClients: [client({ id: 't' })],
    })
    expect(screen.getByRole('button', { name: /Needs you\s*12/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: /Onboarding\s*2/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: /Test clients\s*1/ })).toBeTruthy()
  })

  it('renders no count at all when Needs you could not be counted', () => {
    // A number here would be a confident wrong one. The health line says "can't count" instead.
    renderFolds({ needsYou: needsYou({ total: 5, partial: true }) })
    const trigger = screen.getByRole('button', { name: /Needs you/ })
    expect(trigger.textContent).toBe('Needs you')
  })
})

describe('<LaunchpadFolds /> — remembered state (AE10)', () => {
  it('adopts the stored open folds after mount', async () => {
    installStorage({ [KEY]: JSON.stringify(['needs-you']) })
    renderFolds()

    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: /Needs you/ }).getAttribute('data-state'),
      ).toBe('open'),
    )
    // The others stay closed — the stored set is the whole answer, not a hint.
    expect(screen.getByRole('button', { name: /Onboarding/ }).getAttribute('data-state')).toBe(
      'closed',
    )
  })

  it('does not adopt another person\'s stored state', async () => {
    installStorage({ 'a47.missionControl.folds.someone-else': JSON.stringify(['needs-you']) })
    renderFolds()
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: /Needs you/ }).getAttribute('data-state'),
      ).toBe('closed'),
    )
  })

  it('persists a fold the person opens by hand', async () => {
    const store = installStorage()
    renderFolds()

    await userEvent.click(screen.getByRole('button', { name: /Onboarding/ }))

    await waitFor(() => expect(JSON.parse(store.get(KEY)!)).toContain('onboarding'))
  })

  it('renders with everything closed when storage is unreadable', async () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('SecurityError')
      },
      setItem: () => {},
    })
    expect(() => renderFolds()).not.toThrow()
    expect(screen.getByRole('button', { name: /Needs you/ }).getAttribute('data-state')).toBe(
      'closed',
    )
  })
})

describe('<LaunchpadFolds /> — opening Needs you from the health line (AE14)', () => {
  it('opens the fold, persists it, and scrolls to it after it expands', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const scrollIntoView = vi.fn()
    Element.prototype.scrollIntoView = scrollIntoView

    const store = installStorage({ [KEY]: JSON.stringify([]) })
    let open: (() => void) | null = null
    renderFolds({
      needsYou: needsYou({ total: 12 }),
      registerOpenNeedsYou: (fn) => {
        open = fn
      },
    })

    await waitFor(() => expect(open).not.toBeNull())
    open!()

    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: /Needs you/ }).getAttribute('data-state'),
      ).toBe('open'),
    )
    expect(JSON.parse(store.get(KEY)!)).toContain('needs-you')

    // The scroll is deferred until the accordion has expanded — scrolling in the same tick lands on
    // the collapsed header and the content then pushes the page out from under the reader.
    expect(scrollIntoView).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(300)
    expect(scrollIntoView).toHaveBeenCalled()

    vi.useRealTimers()
  })

  it('still scrolls when the fold is ALREADY open, and leaves it open', async () => {
    // R7 says the link takes you to the fold — every time, not only the first. The deferred scroll
    // hangs off an `open` CHANGE, which never fires in this case, so this path scrolls immediately.
    const scrollIntoView = vi.fn()
    Element.prototype.scrollIntoView = scrollIntoView

    installStorage({ [KEY]: JSON.stringify(['needs-you']) })
    let open: (() => void) | null = null
    renderFolds({ needsYou: needsYou({ total: 3 }), registerOpenNeedsYou: (fn) => (open = fn) })

    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: /Needs you/ }).getAttribute('data-state'),
      ).toBe('open'),
    )
    scrollIntoView.mockClear()
    open!()

    await waitFor(() => expect(scrollIntoView).toHaveBeenCalled())
    expect(screen.getByRole('button', { name: /Needs you/ }).getAttribute('data-state')).toBe('open')
  })
})

function alert(id: string, status: 'open' | 'acked' | 'resolved' = 'open') {
  return {
    id,
    kind: 'refund_failed',
    dedupeKey: `refund_failed:${id}`,
    message: 'A refund did not go through.',
    context: {},
    occurrenceCount: 1,
    firstSeenAt: '2026-08-01T00:00:00Z',
    lastSeenAt: '2026-08-01T00:00:00Z',
    status,
    resolvedBy: null,
    resolvedAt: null,
  }
}

describe('<LaunchpadFolds /> — Platform alerts (AE4)', () => {
  it('renders no row at all when nothing is open or acked', () => {
    renderFolds({ opsAlerts: NO_ALERTS })
    expect(screen.queryByRole('button', { name: /Platform alerts/ })).toBeNull()
  })

  it('renders the row with a count when an alert is open', () => {
    renderFolds({
      opsAlerts: { alerts: [alert('a1')], totals: { open: 1, acked: 0, resolved: 0 }, partial: false },
    })
    expect(screen.getByRole('button', { name: /Platform alerts\s*1/ })).toBeTruthy()
  })

  it('AE4 — resolving the LAST alert takes the count to zero and removes the whole fold', async () => {
    // The one place in this page where a component's own state update unmounts it: the panel
    // reports its new count up, the fold renders the panel only above zero, so reporting zero
    // removes the reporter. Verified end to end rather than reasoned about, and the console is
    // asserted clean so a setState-after-unmount warning cannot pass silently.
    const errors: unknown[][] = []
    const spy = vi.spyOn(console, 'error').mockImplementation((...args) => void errors.push(args))
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ status: 'resolved' }), { status: 200 })),
    )

    renderFolds({
      opsAlerts: { alerts: [alert('a1')], totals: { open: 1, acked: 0, resolved: 0 }, partial: false },
    })

    await userEvent.click(screen.getByRole('button', { name: /Platform alerts/ }))
    await userEvent.click(screen.getByRole('button', { name: /Resolve/ }))

    await waitFor(() =>
      expect(screen.queryByRole('button', { name: /Platform alerts/ })).toBeNull(),
    )
    expect(screen.queryByText(/Ops alerts/)).toBeNull()
    expect(errors).toEqual([])
    spy.mockRestore()
  })

  it('keeps the fold when one of two alerts is resolved, and drops the count by one', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ status: 'resolved' }), { status: 200 })),
    )

    renderFolds({
      opsAlerts: {
        alerts: [alert('a1'), alert('a2')],
        totals: { open: 2, acked: 0, resolved: 0 },
        partial: false,
      },
    })

    await userEvent.click(screen.getByRole('button', { name: /Platform alerts\s*2/ }))
    await userEvent.click(screen.getAllByRole('button', { name: /Resolve/ })[0])

    await waitFor(() =>
      expect(screen.getByRole('button', { name: /Platform alerts\s*1/ })).toBeTruthy(),
    )
  })

  it('keeps a resolved alert resolved across a collapse and reopen', async () => {
    // Radix unmounts closed accordion content. With the alert list inside the panel, collapsing this
    // fold threw the operator's work away and re-seeded from the page-load snapshot — reopening it
    // showed the alert they had just resolved as Open again, and the header count bounced back up.
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ status: 'resolved' }), { status: 200 })),
    )

    renderFolds({
      opsAlerts: {
        alerts: [alert('a1'), alert('a2')],
        totals: { open: 2, acked: 0, resolved: 0 },
        partial: false,
      },
    })

    await userEvent.click(screen.getByRole('button', { name: /Platform alerts\s*2/ }))
    await userEvent.click(screen.getAllByRole('button', { name: /Resolve/ })[0])
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /Platform alerts\s*1/ })).toBeTruthy(),
    )

    // Collapse…
    await userEvent.click(screen.getByRole('button', { name: /Platform alerts/ }))
    // …and reopen.
    await userEvent.click(screen.getByRole('button', { name: /Platform alerts/ }))

    // The count did not bounce back, and only ONE alert still offers a Resolve button.
    expect(screen.getByRole('button', { name: /Platform alerts\s*1/ })).toBeTruthy()
    await waitFor(() =>
      expect(screen.getAllByRole('button', { name: /Resolve/ })).toHaveLength(1),
    )
  })

  it('shows the row with NO number when the alerts could not be read', () => {
    // A failed read is not zero alerts. Before this, an ops-alerts outage rendered exactly like a
    // healthy platform — the fold simply vanished — which is the same "calm during an incident"
    // shape the exception queue's `partial` flag exists to prevent.
    renderFolds({
      opsAlerts: { alerts: [], totals: { open: 0, acked: 0, resolved: 0 }, partial: true },
    })
    const trigger = screen.getByRole('button', { name: /Platform alerts/ })
    expect(trigger.textContent).toBe('Platform alerts')
  })

  it('says so inside the fold rather than rendering an empty panel', async () => {
    renderFolds({
      opsAlerts: { alerts: [], totals: { open: 0, acked: 0, resolved: 0 }, partial: true },
    })
    await userEvent.click(screen.getByRole('button', { name: /Platform alerts/ }))
    expect(screen.getByText(/could not be loaded. This is not the same as none/i)).toBeTruthy()
  })

  it('counts alerts BEYOND the loaded page, so a capped panel does not undercount', () => {
    // `listOpsAlerts` caps at 50 per status. The header must count what the panel cannot see, or
    // resolving the one visible alert would hide a fold that still has 49 behind it.
    renderFolds({
      opsAlerts: { alerts: [alert('a1')], totals: { open: 50, acked: 0, resolved: 0 }, partial: false },
    })
    expect(screen.getByRole('button', { name: /Platform alerts\s*50/ })).toBeTruthy()
  })
})

describe('<LaunchpadFolds /> — the folds render their content', () => {
  it('lists onboarding clients with a row that opens their onboarding board', async () => {
    renderFolds({ onboarding: [client({ id: 'onb', name: 'Half Built' })] })
    await userEvent.click(screen.getByRole('button', { name: /Onboarding/ }))

    const link = screen.getByRole('link', { name: 'Half Built' }) as HTMLAnchorElement
    // NOT /w/onb — the workspace layout would bounce a locked client straight back.
    expect(link.getAttribute('href')).toBe('/mission-control/onboard/onb')
  })

  it('AE1 — a live test client sits under Test clients and opens its workspace', async () => {
    renderFolds({
      testClients: [client({ id: 'sandbox', name: 'Sandbox', onboardingStatus: 'onboarded', isTest: true })],
    })
    await userEvent.click(screen.getByRole('button', { name: /Test clients/ }))

    const link = screen.getByRole('link', { name: 'Sandbox' }) as HTMLAnchorElement
    expect(link.getAttribute('href')).toBe('/w/sandbox')
  })

  it('an onboarding test client opens its onboarding board, not its workspace', async () => {
    renderFolds({
      testClients: [client({ id: 'half', name: 'Half Sandbox', onboardingStatus: 'onboarding', isTest: true })],
    })
    await userEvent.click(screen.getByRole('button', { name: /Test clients/ }))

    const link = screen.getByRole('link', { name: 'Half Sandbox' }) as HTMLAnchorElement
    expect(link.getAttribute('href')).toBe('/mission-control/onboard/half')
  })

  it('AE3 — says how many of the total are shown when the cap bit', async () => {
    renderFolds({
      needsYou: needsYou({
        shown: 149,
        total: 224,
        groups: [
          {
            workspaceId: 'a',
            workspaceName: 'Alpha',
            isTest: false,
            count: 149,
            breakdown: [{ kind: 'content_review', count: 149, label: '149 awaiting review' }],
            items: [],
          },
        ],
      }),
    })
    await userEvent.click(screen.getByRole('button', { name: /Needs you/ }))

    expect(screen.getByText(/showing the 149 oldest of 224/)).toBeTruthy()
  })

  it('renders a client group with its kind breakdown, and reveals items on expand', async () => {
    renderFolds({
      needsYou: needsYou({
        shown: 2,
        total: 2,
        groups: [
          {
            workspaceId: 'a',
            workspaceName: 'Alpha',
            isTest: false,
            count: 2,
            breakdown: [
              { kind: 'content_review', count: 1, label: '1 awaiting review' },
              { kind: 'failed_run', count: 1, label: '1 failed run' },
            ],
            items: [
              {
                id: 'i1',
                kind: 'content_review',
                workspaceId: 'a',
                workspaceName: 'Alpha',
                title: 'Content awaiting review',
                detail: 'd',
                href: '/w/a',
                createdAt: '2026-08-01T00:00:00Z',
              },
            ],
          },
        ],
      }),
    })

    await userEvent.click(screen.getByRole('button', { name: /Needs you/ }))
    expect(screen.getByText('1 awaiting review · 1 failed run')).toBeTruthy()

    // The items are one more tap in — the grouping hides them, it does not lose them.
    expect(screen.queryByRole('link', { name: /Content awaiting review/ })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: /Alpha/ }))
    const item = screen.getByRole('link', { name: /Content awaiting review/ }) as HTMLAnchorElement
    expect(item.getAttribute('href')).toBe('/w/a')
  })
})
