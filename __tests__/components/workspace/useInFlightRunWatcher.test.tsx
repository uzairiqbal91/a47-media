/**
 * Tests for `useInFlightRunWatcher` — the recovery path for a generation that
 * was already running when the page loaded.
 *
 * ENG-625: this hook does not fetch. It reacts to shared `/active-runs`
 * snapshots from `useActiveRunsPoller`.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'
import { useInFlightRunWatcher } from '@/components/workspace/useInFlightRunWatcher'
import type { ActiveRun } from '@/components/workspace/useActiveRunsPoller'

const { toastSpy } = vi.hoisted(() => ({
  toastSpy: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}))
vi.mock('sonner', () => ({ toast: toastSpy }))

function run(id: string, status: string): ActiveRun {
  return { id, status, createdAt: new Date().toISOString() }
}

function render(
  initialRuns: ActiveRun[] | null = null,
  overrides: Partial<Parameters<typeof useInFlightRunWatcher>[0]> = {},
) {
  const onGenerationLanded = vi.fn()
  const setPendingGeneration = vi.fn()
  const utils = renderHook(
    ({ runs }) =>
      useInFlightRunWatcher({
        runs,
        onGenerationLanded,
        setPendingGeneration,
        ...overrides,
      }),
    { initialProps: { runs: initialRuns } },
  )
  return { onGenerationLanded, setPendingGeneration, ...utils }
}

describe('useInFlightRunWatcher', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers({ shouldAdvanceTime: true })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('refreshes the feed and notifies when an adopted run completes', async () => {
    const { onGenerationLanded, setPendingGeneration, rerender } = render([run('run-1', 'generating')])

    await waitFor(() => expect(setPendingGeneration).toHaveBeenCalledWith(true))

    rerender({ runs: [run('run-1', 'completed')] })

    await waitFor(() => expect(onGenerationLanded).toHaveBeenCalledTimes(1))
    expect(toastSpy.success).toHaveBeenCalledWith("Content ready — it's in the Content Library.")
    expect(setPendingGeneration).toHaveBeenLastCalledWith(false)
  })

  it('gives up after 15 minutes while an adopted run stays generating', async () => {
    const { setPendingGeneration } = render([run('run-1', 'generating')])

    await waitFor(() => expect(setPendingGeneration).toHaveBeenCalledWith(true))
    await vi.advanceTimersByTimeAsync(16 * 60 * 1000)

    expect(toastSpy.error).toHaveBeenCalledWith(
      'Still generating after 15 minutes — reload to check on it.',
    )
    expect(setPendingGeneration).toHaveBeenLastCalledWith(false)
  })

  it('does nothing when no run is in flight at first snapshot (the common case)', async () => {
    const { onGenerationLanded, setPendingGeneration, rerender } = render([run('run-1', 'completed')])

    await vi.advanceTimersByTimeAsync(20_000)
    rerender({ runs: [run('run-2', 'generating')] })
    await vi.advanceTimersByTimeAsync(20_000)

    expect(setPendingGeneration).not.toHaveBeenCalledWith(true)
    expect(onGenerationLanded).not.toHaveBeenCalled()
    expect(toastSpy.success).not.toHaveBeenCalled()
  })

  it('does not adopt a run that starts AFTER the first snapshot (chat stream owns it)', async () => {
    const { onGenerationLanded, setPendingGeneration, rerender } = render([])

    await vi.advanceTimersByTimeAsync(20_000)
    rerender({ runs: [run('run-2', 'generating')] })
    await vi.advanceTimersByTimeAsync(20_000)

    expect(setPendingGeneration).not.toHaveBeenCalledWith(true)
    expect(onGenerationLanded).not.toHaveBeenCalled()
  })

  it('surfaces a failed run as an error, not a success', async () => {
    const { onGenerationLanded, setPendingGeneration, rerender } = render([run('run-1', 'generating')])

    await waitFor(() => expect(setPendingGeneration).toHaveBeenCalledWith(true))
    rerender({ runs: [run('run-1', 'failed')] })

    await waitFor(() => expect(toastSpy.error).toHaveBeenCalledTimes(1))
    expect(toastSpy.success).not.toHaveBeenCalled()
    expect(onGenerationLanded).not.toHaveBeenCalled()
    expect(setPendingGeneration).toHaveBeenLastCalledWith(false)
  })

  it('reports a stranded run that ages out of the server window', async () => {
    const { onGenerationLanded, setPendingGeneration, rerender } = render([run('run-1', 'generating')])

    await waitFor(() => expect(setPendingGeneration).toHaveBeenCalledWith(true))
    rerender({ runs: [] })

    await waitFor(() =>
      expect(toastSpy.error).toHaveBeenCalledWith(
        'That generation stalled and never finished. You can ask the agent to try again.',
      ),
    )
    expect(onGenerationLanded).not.toHaveBeenCalled()
    expect(setPendingGeneration).toHaveBeenLastCalledWith(false)
  })

  it('treats the legacy `complete` spelling as terminal', async () => {
    const { onGenerationLanded, rerender } = render([run('run-1', 'generating')])

    rerender({ runs: [run('run-1', 'complete')] })
    await waitFor(() => expect(onGenerationLanded).toHaveBeenCalledTimes(1))
  })

  it('does not adopt when disabled', async () => {
    const { setPendingGeneration } = render([run('run-1', 'generating')], { enabled: false })
    await vi.advanceTimersByTimeAsync(20_000)
    expect(setPendingGeneration).not.toHaveBeenCalledWith(true)
  })

  /**
   * ── What this hook must NOT adopt (ENG-179) ──
   *
   * Both of these landed as behavioural fixes with no test, so a revert of either passed the whole
   * suite. They are the same mistake in two costumes: adopting a run whose clock this hook does not
   * own, and then reporting healthy work as stalled 15 minutes later.
   */
  describe('adoption boundaries', () => {
    it('ignores a parked `draft` storyboard — nothing is running, so nothing should spin', async () => {
      const { setPendingGeneration } = render([run('run-draft', 'draft')])

      await vi.advanceTimersByTimeAsync(20_000)

      expect(setPendingGeneration).not.toHaveBeenCalledWith(true)
      expect(toastSpy.error).not.toHaveBeenCalled()
    })

    it('ignores a graphic already queued for its image at first snapshot — the cron owns that clock', async () => {
      const { setPendingGeneration } = render([run('run-q', 'awaiting_image')])

      await vi.advanceTimersByTimeAsync(16 * 60 * 1000)

      expect(setPendingGeneration).not.toHaveBeenCalledWith(true)
      expect(toastSpy.error).not.toHaveBeenCalled()
    })

    it('hands off — does not strand — a run that reaches the image queue while being watched', async () => {
      const { onGenerationLanded, rerender } = render([run('run-1', 'generating')])

      rerender({ runs: [run('run-1', 'awaiting_image')] })
      await waitFor(() => expect(onGenerationLanded).toHaveBeenCalledTimes(1))

      await vi.advanceTimersByTimeAsync(16 * 60 * 1000)
      expect(toastSpy.error).not.toHaveBeenCalled()
    })
  })
})
