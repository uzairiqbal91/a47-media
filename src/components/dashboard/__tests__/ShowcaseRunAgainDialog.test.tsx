import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'

const { retryShowcaseGenerationAction, refresh, refreshCredits } = vi.hoisted(() => ({
  retryShowcaseGenerationAction: vi.fn(),
  refresh: vi.fn(),
  refreshCredits: vi.fn(),
}))
vi.mock('@/app/dashboard/showcase-review/actions', () => ({ retryShowcaseGenerationAction }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }))
vi.mock('@/components/credits/CreditBalanceProvider', () => ({
  useCreditBalance: () => ({ balance: 10_000, refresh: refreshCredits }),
}))

import { ShowcaseRunAgainDialog } from '../ShowcaseRunAgainDialog'

// Under the full suite's load the dialog and its button settle late: every wait is generous.
const SLOW = { timeout: 5_000 }

async function openAndStart() {
  render(<ShowcaseRunAgainDialog id="post-1" title="Test" prompt="A test clip" modelKey="seedance-2-5" currentDuration={4} />)
  fireEvent.click(screen.getByRole('button', { name: 'Run Again' }))
  fireEvent.click(await screen.findByRole('button', { name: /^Start 1080p Run/ }, SLOW))
}

describe('ShowcaseRunAgainDialog (ENG-1792)', () => {
  beforeEach(() => {
    retryShowcaseGenerationAction.mockReset()
    refresh.mockReset()
    refreshCredits.mockReset()
  })

  it('shows why Run Again was refused and keeps the dialog open', async () => {
    retryShowcaseGenerationAction.mockResolvedValueOnce({
      ok: false,
      error: 'Still checking whether BytePlus made this video. Try again in 7 min.',
    })
    await openAndStart()

    expect(await screen.findByText('Still checking whether BytePlus made this video. Try again in 7 min.', {}, SLOW)).toBeTruthy()
    // The button reads "Start…" again once the refusal has settled.
    expect(await screen.findByRole('button', { name: /^Start 1080p Run/ }, SLOW)).toBeTruthy()
    expect(refreshCredits).not.toHaveBeenCalled()
    expect(refresh).not.toHaveBeenCalled()
  })

  it('closes and refreshes once the run starts', async () => {
    retryShowcaseGenerationAction.mockResolvedValueOnce({ ok: true })
    await openAndStart()

    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1), SLOW)
    expect(refreshCredits).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('button', { name: /^Start 1080p Run/ })).toBeNull()
  })
})
