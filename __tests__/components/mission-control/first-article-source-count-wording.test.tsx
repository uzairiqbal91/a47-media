import { render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() } }))

import { OnboardingFirstArticle } from '@/components/mission-control/OnboardingFirstArticle'

/**
 * ENG-513 — the count on a topic card is the WRITER'S count, and the words say so.
 *
 * The card once said "{n} sources found", from a ranking search with no date filter and no quality
 * floor; the writer searched the same topic with both and, on the production run of 2026-09-02, a
 * topic advertising **8** was refused at **1**, seconds after go-live, with the client watching.
 * The first fix (ENG-477) kept the broader search and softened the words. ENG-513 (Andre,
 * 2026-09-18) converged the search instead: `first-topics.ts` now runs the writer's own rung and
 * counts distinct independent outlets, so the number is what the writer will find — an upper
 * bound, since each page is still fetched and verified when the piece is written.
 *
 * These tests pin the words, because "sources found" is the kind of phrase that creeps back.
 */

const PROPS = {
  workspaceId: '11111111-1111-1111-1111-111111111111',
  workspaceName: 'Fintech Futures',
} as const

function mockTopics(body: unknown) {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue({ ok: true, json: async () => body }),
  )
}

beforeEach(() => {
  vi.clearAllMocks()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('the topic card says what its number is (ENG-513: the writer\'s own count)', () => {
  it('names independent sources, never "sources found"', async () => {
    mockTopics({
      status: 'ok',
      verified: true,
      topics: [{ topic: 'Stablecoin capital rules', reason: 'On their beat.', sourceCount: 3 }],
    })

    render(<OnboardingFirstArticle {...(PROPS as never)} />)

    await waitFor(() => expect(screen.getByText(/3 independent sources/i)).toBeInTheDocument())
    expect(screen.queryByText(/sources found/i)).not.toBeInTheDocument()
  })

  it('says the count is the writer\'s, and that pages are still verified when written', async () => {
    mockTopics({
      status: 'ok',
      verified: true,
      topics: [{ topic: 'Stablecoin capital rules', reason: 'On their beat.', sourceCount: 3 }],
    })

    render(<OnboardingFirstArticle {...(PROPS as never)} />)

    await waitFor(() =>
      expect(screen.getByText(/counted the way the writer counts; each page is still verified when we write it/i)).toBeInTheDocument(),
    )
  })

  it('counts one source in the singular', async () => {
    // Reachable only for a client whose CONFIRMED §9 minimum is one (`readConfirmedSourceMinimum`);
    // the default floor is two. The words must still be right for that client.
    mockTopics({
      status: 'ok',
      verified: true,
      topics: [{ topic: 'A thin story', reason: 'On their beat.', sourceCount: 1 }],
    })

    render(<OnboardingFirstArticle {...(PROPS as never)} />)

    await waitFor(() => expect(screen.getByText(/1 independent source$/i)).toBeInTheDocument())
  })

  it('admits when the check could not run at all', async () => {
    // `verified: false` is the search-outage path: the angles are offered, but nothing was checked.
    // Rendering nothing there — which is what it used to do, since sourceCount is 0 — is the same
    // silence that let "8 sources found" read as a guarantee.
    mockTopics({
      status: 'ok',
      verified: false,
      topics: [{ topic: 'Stablecoin capital rules', reason: 'On their beat.', sourceCount: 0 }],
    })

    render(<OnboardingFirstArticle {...(PROPS as never)} />)

    await waitFor(() => expect(screen.getByText(/not checked yet/i)).toBeInTheDocument())
  })
})
