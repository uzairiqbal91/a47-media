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

function openAndStart() {
  render(<ShowcaseRunAgainDialog id="post-1" title="Test" prompt="A test clip" modelKey="seedance-2-5" currentDuration={4} />)
  fireEvent.click(screen.getByRole('button', { name: 'Run Again' }))
  fireEvent.click(screen.getByRole('button', { name: /^Start 1080p Run/ }))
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
    openAndStart()

    expect(await screen.findByText('Still checking whether BytePlus made this video. Try again in 7 min.')).toBeTruthy()
    expect(screen.getByRole('button', { name: /^Start 1080p Run/ })).toBeTruthy()
    expect(refreshCredits).not.toHaveBeenCalled()
    expect(refresh).not.toHaveBeenCalled()
  })

  it('closes and refreshes once the run starts', async () => {
    retryShowcaseGenerationAction.mockResolvedValueOnce({ ok: true })
    openAndStart()

    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1))
    expect(refreshCredits).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('button', { name: /^Start 1080p Run/ })).toBeNull()
  })
})
