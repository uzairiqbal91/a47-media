/**
 * ENG-539 (ENG-529 U8) — the weekly review section.
 *
 * Drives the REAL data path: the component fetches `GET /today/review`, and the fetch is stubbed at
 * the network boundary rather than the hook being replaced. A test that mocked out the read would
 * prove the JSX renders a shape the production route may never produce.
 *
 * The report objects below go through `weeklyReviewReportSchema` rather than being hand-typed, for
 * the same reason: a fixture spelled the way the reader guesses checks nothing.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor, fireEvent } from '@testing-library/react'

import { weeklyReviewReportSchema, type WeeklyReviewReport } from '@/lib/editorial/types'
import type { WeeklyReviewView } from '@/lib/editorial/weekly-review'

import { TodayWeeklyReview } from '../TodayWeeklyReview'

const WS = 'ws-1'

const fetchMock = vi.fn()

function report(overrides: Record<string, unknown> = {}): WeeklyReviewReport {
  return weeklyReviewReportSchema.parse({
    week_start: '2026-08-31',
    week_end: '2026-09-06',
    routine_started_on: '2026-08-10',
    week: {
      from: '2026-08-31',
      to: '2026-09-06',
      days_planned: 7,
      days_proposed: 5,
      days_empty: 1,
      days_failed: 1,
      days_confirmed_by_human: 3,
      days_confirmed_by_silence: 2,
      median_minutes_to_confirm: 60,
      pieces_planned: 10,
      pieces_published: 9,
      pieces_held: 1,
      held_reasons: [{ key: 'risk_flagged_on_silence', count: 1 }],
      by_bucket: [{ key: 'daily_brief', planned: 8, published: 7 }],
      rejection_gates: [{ key: 'G2', count: 5 }],
      cost: { credits: 12, vendor_usd: 1.2, vendor_calls: 4, ledger_usd: 0, ledger_rows: 0, runs_counted: 40, partial: false },
    },
    cumulative: {
      from: '2026-08-10',
      to: '2026-09-06',
      days_confirmed_by_human: 12,
      days_confirmed_by_silence: 9,
      pieces_published: 61,
    },
    published_pieces: [
      {
        plan_date: '2026-09-01',
        headline: 'UAE banks told to publish fee tables in full',
        format: 'carousel',
        published_url: 'https://instagram.test/p/1',
        published_at: '2026-09-01T09:00:00.000Z',
      },
    ],
    ...overrides,
  })
}

function view(overrides: Partial<WeeklyReviewView & { canGenerate: boolean }> = {}) {
  return {
    hasRoutine: true,
    weekStart: '2026-08-31',
    generatedAt: '2026-09-06T04:00:00.000Z',
    report: report(),
    availableWeeks: ['2026-08-31', '2026-08-24'],
    timezone: 'Asia/Dubai',
    canGenerate: false,
    ...overrides,
  }
}

function serve(payload: unknown, posts: string[] = []) {
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    if (init?.method === 'POST') {
      posts.push(url)
      return { ok: true, status: 200, json: async () => ({ status: 'replaced', notified: false }) }
    }
    return { ok: true, status: 200, json: async () => payload }
  })
  return posts
}

beforeEach(() => {
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
  vi.unstubAllGlobals()
})

describe('the one number leads, and says what it is out of', () => {
  it('prints the unread count on its own, with the denominator in the sentence under it', async () => {
    serve(view())
    render(<TodayWeeklyReview workspaceId={WS} week={null} />)

    const lead = await screen.findByTestId('weekly-review-lead-number')
    expect(lead).toHaveTextContent('2')
    // Not "2 of 7": a day the routine never planned did not go out unread.
    expect(await screen.findByText(/of the 5 days that went out went out without anyone looking/)).toBeInTheDocument()
  })

  it('shows the cumulative line right underneath, never behind a control', async () => {
    serve(view())
    render(<TodayWeeklyReview workspaceId={WS} week={null} />)

    // The playbook's rule: never a week in isolation. A toggle would let a reader skip it.
    expect(await screen.findByText(/Since 10 August 2026/)).toBeInTheDocument()
    expect(screen.getByText(/61 pieces have been published/)).toBeInTheDocument()
  })
})

describe('the detail is sentences, not tiles', () => {
  it('says what ran, what was held, and what it cost', async () => {
    serve(view())
    render(<TodayWeeklyReview workspaceId={WS} week={null} />)

    expect(await screen.findByText(/7 days were planned/)).toBeInTheDocument()
    expect(screen.getByText(/1 piece was held because nobody answered and we had flagged them/)).toBeInTheDocument()
    expect(screen.getByText(/\$0\.12 of usage/)).toBeInTheDocument()
  })

  it('lists the week’s published pieces with a link to the post', async () => {
    serve(view())
    render(<TodayWeeklyReview workspaceId={WS} week={null} />)

    expect(await screen.findByText('UAE banks told to publish fee tables in full')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Open the post' })).toHaveAttribute(
      'href',
      'https://instagram.test/p/1',
    )
  })

  it('prints the report’s own reason for having no reach, rather than a number', async () => {
    serve(view())
    render(<TodayWeeklyReview workspaceId={WS} week={null} />)

    const reach = await screen.findByTestId('weekly-review-reach')
    expect(reach).toHaveTextContent(/Post for Me exposes no analytics/)
    // An omitted reach reads as reach of ZERO, which would teach the team the account is dead.
    expect(screen.queryByText(/impressions:/i)).not.toBeInTheDocument()
    expect(screen.getByText(/Best and worst are left out until reach exists/)).toBeInTheDocument()
  })

  it('links earlier weeks, and not the week already on screen', async () => {
    serve(view())
    render(<TodayWeeklyReview workspaceId={WS} week={null} />)

    await screen.findByTestId('weekly-review-lead-number')
    const links = screen.getAllByRole('link').filter((el) => el.getAttribute('href')?.includes('review='))
    expect(links).toHaveLength(1)
    expect(links[0]).toHaveAttribute('href', `/w/${WS}/today?review=2026-08-24`)
  })

  it('says a routine that started mid-week did not own the whole week', async () => {
    serve(view({ report: report({ partial_week: true, routine_started_on: '2026-09-03' }) }))
    render(<TodayWeeklyReview workspaceId={WS} week={null} />)

    expect(await screen.findByText(/started on 3 September 2026, part-way through the week/)).toBeInTheDocument()
  })
})

describe('the states that are not a report', () => {
  it('asks the route for the week it was given, under the route’s own param name', async () => {
    serve(view())
    render(<TodayWeeklyReview workspaceId={WS} week="2026-08-24" />)

    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    // The page's deep link is `?review=`; the route's param is `?week=`. This is the hand-off where
    // a hand-built URL would send the wrong name and silently get the latest report back.
    expect(fetchMock.mock.calls[0][0]).toBe(`/api/w/${WS}/today/review?week=2026-08-24`)
  })

  it('renders NOTHING when the workspace has no routine', async () => {
    serve(view({ hasRoutine: false, report: null }))
    const { container } = render(<TodayWeeklyReview workspaceId={WS} week={null} />)

    // The card above already shows "set up my newsroom". A second empty state under it would answer
    // a question nobody asked.
    await waitFor(() => expect(container.querySelector('section')).toBeNull())
  })

  it('explains that the first review lands on Sunday, rather than showing an empty report', async () => {
    serve(view({ report: null, availableWeeks: [] }))
    render(<TodayWeeklyReview workspaceId={WS} week={null} />)

    expect(await screen.findByText(/first review lands on Sunday morning/)).toBeInTheDocument()
    expect(screen.queryByTestId('weekly-review-lead-number')).not.toBeInTheDocument()
  })

  it('shows the read’s own failure rather than an empty week', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 500, json: async () => ({ error: 'Could not load the weekly review.' }) })
    render(<TodayWeeklyReview workspaceId={WS} week={null} />)

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load the weekly review.')
  })
})

describe('the staff button', () => {
  it('is not drawn for a client', async () => {
    serve(view({ canGenerate: false }))
    render(<TodayWeeklyReview workspaceId={WS} week={null} />)

    await screen.findByTestId('weekly-review-lead-number')
    // A control that answers 403 is worse than one that is not there.
    expect(screen.queryByTestId('weekly-review-run-now')).not.toBeInTheDocument()
  })

  it('posts to run-now and re-reads the report', async () => {
    const posts = serve(view({ canGenerate: true }))
    render(<TodayWeeklyReview workspaceId={WS} week={null} />)

    const button = await screen.findByTestId('weekly-review-run-now')
    fireEvent.click(button)

    await waitFor(() => expect(posts).toEqual([`/api/w/${WS}/today/review/run-now`]))
    // Two GETs: the first paint, and the re-read after the rebuild. A button that wrote and left the
    // old report on screen would look like it had done nothing.
    await waitFor(() =>
      expect(fetchMock.mock.calls.filter((call) => call[1]?.method !== 'POST')).toHaveLength(2),
    )
  })

  it('reports a refusal from run-now instead of leaving the button spinning', async () => {
    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        return { ok: false, status: 403, json: async () => ({ error: 'Workspace not found or access denied' }) }
      }
      return { ok: true, status: 200, json: async () => view({ canGenerate: true }) }
    })
    render(<TodayWeeklyReview workspaceId={WS} week={null} />)

    fireEvent.click(await screen.findByTestId('weekly-review-run-now'))

    expect(await screen.findByRole('alert')).toHaveTextContent('Workspace not found or access denied')
    expect(screen.getByTestId('weekly-review-run-now')).not.toBeDisabled()
  })
})
