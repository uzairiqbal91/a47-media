import { render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() } }))

import { OnboardingFirstArticle } from '@/components/mission-control/OnboardingFirstArticle'

/**
 * ENG-477 — the count on a topic card is a RESULT count, not a promise about sourcing.
 *
 * The card said "{n} sources found". The number comes from a ranking search with no date filter and
 * no quality floor (`first-topics.ts`); the writer searches the same topic WITH both
 * (`research-topic.ts`) and then holds the piece to the client's own minimum. The two disagree, and
 * on the production run (2026-09-02) a topic advertising **8** was refused by the writer at **1**,
 * seconds after go-live, with the client watching.
 *
 * Andre chose to keep the broader search — it offers more angles — and fix the words. So these
 * tests pin the words, because "sources found" is the kind of phrase that creeps back.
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

describe('the topic card does not promise sourcing it has not checked', () => {
  it('never says "sources found"', async () => {
    mockTopics({
      status: 'ok',
      verified: true,
      topics: [{ topic: 'Stablecoin capital rules', reason: 'On their beat.', sourceCount: 8 }],
    })

    render(<OnboardingFirstArticle {...(PROPS as never)} />)

    await waitFor(() => expect(screen.getByText(/8 results/i)).toBeInTheDocument())
    expect(screen.queryByText(/sources found/i)).not.toBeInTheDocument()
  })

  it('says when the sourcing is actually decided', async () => {
    mockTopics({
      status: 'ok',
      verified: true,
      topics: [{ topic: 'Stablecoin capital rules', reason: 'On their beat.', sourceCount: 8 }],
    })

    render(<OnboardingFirstArticle {...(PROPS as never)} />)

    await waitFor(() =>
      expect(screen.getByText(/sourcing checked when we write it/i)).toBeInTheDocument(),
    )
  })

  it('counts one result in the singular', async () => {
    mockTopics({
      status: 'ok',
      verified: true,
      topics: [{ topic: 'A thin story', reason: 'On their beat.', sourceCount: 1 }],
    })

    render(<OnboardingFirstArticle {...(PROPS as never)} />)

    await waitFor(() => expect(screen.getByText(/1 result$/i)).toBeInTheDocument())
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
