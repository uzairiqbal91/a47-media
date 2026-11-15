/**
 * ENG-436 — `MissionControlDashboard`'s three top-level branches: staff gate, failed query, and the
 * ordinary render with nothing to show.
 *
 * Named for the component rather than for one of its states (it was `DashboardEmptyState.test.tsx`),
 * because a reviewer reading the file list concluded this component had no test at all.
 *
 * Those two are the point of this file. "No clients" and "the query failed" produce almost the same
 * screen if you are not careful — an empty grid and four zeros — and one of them is a lie. This page
 * has shipped that lie before: a select naming a column production did not have returned a PostgREST
 * 400, the code read `data` only, and Mission Control rendered as a calm, working, empty product.
 *
 * The non-staff case is here too, for a related reason: the old empty state gave a non-staff visitor
 * a working-looking "Add client" button that 403s.
 */
import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}))

import { MissionControlDashboard } from '@/components/mission-control/MissionControlDashboard'
import type { LaunchpadModel } from '@/lib/mission-control/launchpad'

const EMPTY_MODEL: LaunchpadModel = {
  queryFailed: false,
  live: [],
  onboarding: [],
  test: [],
  selfServe: [],
  totals: { draft: 0, awaitingReview: 0, approved: 0, published: 0, produced: 0, clients: 0 },
  needsYou: { groups: [], shown: 0, total: 0, partial: false },
}

const USER = 'user-1'

describe('<MissionControlDashboard /> — no clients yet', () => {
  it('offers Add client and says a client appears once it goes live', () => {
    render(<MissionControlDashboard isStaff userId={USER} model={EMPTY_MODEL} />)

    expect(screen.getByRole('button', { name: /Add client/i })).toBeTruthy()
    expect(screen.getAllByText(/No clients are live yet/i).length).toBeGreaterThan(0)
    // The folds still render — an empty grid does not mean an empty page.
    expect(screen.getByText('Needs you')).toBeTruthy()
    expect(screen.getByText('Onboarding')).toBeTruthy()
    expect(screen.getByText('Test clients')).toBeTruthy()
  })

  it('reads "nothing needs you", not a zero, when every count loaded', () => {
    render(<MissionControlDashboard isStaff userId={USER} model={EMPTY_MODEL} />)
    expect(screen.getByText(/nothing needs you/i)).toBeTruthy()
  })

  it('keeps the retired /dashboard/clients path off the page', () => {
    render(<MissionControlDashboard isStaff userId={USER} model={EMPTY_MODEL} />)
    const links = screen.queryAllByRole('link') as HTMLAnchorElement[]
    expect(links.every((a) => a.getAttribute('href') !== '/dashboard/clients')).toBe(true)
  })
})

describe('<MissionControlDashboard /> — the query failed (R26 / AE16)', () => {
  const failed: LaunchpadModel = { ...EMPTY_MODEL, queryFailed: true }

  it('says it could not load clients, and offers Retry', () => {
    render(<MissionControlDashboard isStaff userId={USER} model={failed} />)
    expect(screen.getByText(/Couldn’t load clients/i)).toBeTruthy()
    expect(screen.getByRole('button', { name: /Retry/i })).toBeTruthy()
  })

  it('renders no tiles, no health line and no numbers — those all come from the failed query', () => {
    render(<MissionControlDashboard isStaff userId={USER} model={failed} />)
    expect(screen.queryByRole('button', { name: /Add client/i })).toBeNull()
    expect(screen.queryByText(/nothing needs you/i)).toBeNull()
    expect(screen.queryByText(/By the numbers/i)).toBeNull()
  })

  it('STILL renders the folds — the exception stream is a different query', () => {
    // The client query failing must not hide the work queue. `listExceptions` and `listOpsAlerts`
    // are independent loads, and the Needs you grouping takes its client names from the exception
    // rows, not from the query that broke. Hiding everything would mean one failed query costs an
    // operator the one thing they open this page to find.
    render(
      <MissionControlDashboard
        isStaff
        userId={USER}
        model={{
          ...failed,
          needsYou: {
            groups: [
              {
                workspaceId: 'a',
                workspaceName: 'Alpha',
                isTest: false,
                count: 3,
                breakdown: [{ kind: 'content_review', count: 3, label: '3 awaiting review' }],
                items: [],
              },
            ],
            shown: 3,
            total: 3,
            partial: false,
          },
        }}
      />,
    )
    expect(screen.getByText(/Couldn’t load clients/i)).toBeTruthy()
    expect(screen.getByRole('button', { name: /Needs you\s*3/ })).toBeTruthy()
  })

  it('treats a missing model the same as a failed one, never as an empty page', () => {
    // A caller that forgot to pass the model must not silently render zeros.
    render(<MissionControlDashboard isStaff userId={USER} />)
    expect(screen.getByText(/Couldn’t load clients/i)).toBeTruthy()
    // …and still no health line claiming zero of anything.
    expect(screen.queryByText(/nothing needs you/i)).toBeNull()
  })
})

describe('<MissionControlDashboard /> — non-staff (R23 / AE9)', () => {
  it('shows the unmapped external placeholder and a dashboard link', () => {
    render(<MissionControlDashboard isStaff={false} isMcPlaceholder userId={USER} />)
    expect(screen.getByText(/Nothing here for your account yet/i)).toBeTruthy()
    expect(screen.getByRole('link', { name: /dashboard/i })).toBeTruthy()
  })

  it('renders no tiles, no folds, no counts and no Add client control', () => {
    render(<MissionControlDashboard isStaff={false} userId={USER} />)
    expect(screen.queryByRole('button', { name: /Add client/i })).toBeNull()
    expect(screen.queryByText('Needs you')).toBeNull()
    expect(screen.queryByText(/By the numbers/i)).toBeNull()
  })
})

function liveClient(id: string, name: string) {
  return {
    id,
    name,
    amName: null,
    lastActivity: null,
    counts: { draft: 0, awaitingReview: 0, approved: 0, published: 0 },
    produced: 0,
    isTest: false,
    onboardingStatus: 'onboarded' as const,
    compliance: { status: 'unknown' as const },
  }
}

const TWO_CLIENTS: LaunchpadModel = {
  ...EMPTY_MODEL,
  live: [liveClient('w-company', 'Torchlight 10'), liveClient('w-mine', 'Preview Smoke Test')],
  totals: { ...EMPTY_MODEL.totals, clients: 2 },
}

describe('<MissionControlDashboard /> — own vs company marks (ENG-954)', () => {
  it('does not mark staff tiles', () => {
    render(<MissionControlDashboard isStaff userId={USER} model={TWO_CLIENTS} />)
    expect(screen.queryByText('Your client')).toBeNull()
    expect(screen.queryByText('Company')).toBeNull()
    expect(screen.getByRole('button', { name: /Add client/i })).toBeTruthy()
  })

  it('does not mark an exact-email allowlist user (Gmail / one mapped client)', () => {
    render(
      <MissionControlDashboard
        isStaff={false}
        isExternal
        userId={USER}
        model={{ ...EMPTY_MODEL, live: [liveClient('w-mine', 'Preview Smoke Test')], totals: { ...EMPTY_MODEL.totals, clients: 1 } }}
        reviewableWorkspaceIds={['w-mine']}
        ownWorkspaceIds={['w-mine']}
      />,
    )
    expect(screen.getByText(/You only see your own workspace/i)).toBeTruthy()
    expect(screen.queryByText('Your client')).toBeNull()
    expect(screen.queryByRole('button', { name: /Add client/i })).toBeNull()
  })

  it('marks only the mapped client and leaves coworker tiles plain', () => {
    render(
      <MissionControlDashboard
        isStaff={false}
        isExternal
        userId={USER}
        model={TWO_CLIENTS}
        reviewableWorkspaceIds={['w-mine', 'w-company']}
        ownWorkspaceIds={['w-mine']}
      />,
    )
    expect(screen.getByText('Your client')).toBeTruthy()
    expect(screen.queryByText('Yours')).toBeNull()
    expect(screen.queryByText('Company')).toBeNull()
    const names = screen.getAllByRole('link').map((el) => el.textContent)
    expect(names.indexOf('Preview Smoke Test')).toBeLessThan(names.indexOf('Torchlight 10'))
    expect(screen.queryByRole('button', { name: /Add client/i })).toBeNull()
  })
})

describe('<MissionControlDashboard /> — Abuse watch link (ENG-1412)', () => {
  it('links to Abuse watch for a named reviewer', () => {
    render(<MissionControlDashboard isStaff userId={USER} model={EMPTY_MODEL} abuseWatch />)
    expect(screen.getByRole('link', { name: 'Abuse watch' })).toHaveAttribute('href', '/mission-control/abuse-watch')
  })

  it('hides it from staff who are not on the named list', () => {
    render(<MissionControlDashboard isStaff userId={USER} model={EMPTY_MODEL} />)
    expect(screen.queryByRole('link', { name: 'Abuse watch' })).toBeNull()
  })
})
