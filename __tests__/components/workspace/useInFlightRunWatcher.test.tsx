/**
 * Tests for `useInFlightRunWatcher` — the recovery path for a generation that
 * was already running when the page loaded.
 *
 * The bug it fixes: the feed only refetches when the chat's SSE stream emits
 * `done`. Reloading mid-run kills that stream, so the content lands in the DB
 * but the feed never updates and nothing notifies the operator.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'
import { useInFlightRunWatcher } from '@/components/workspace/useInFlightRunWatcher'

const { toastSpy } = vi.hoisted(() => ({
  toastSpy: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}))
vi.mock('sonner', () => ({ toast: toastSpy }))

const WS = 'ws-1'

/** Queue one `runs` payload per poll, in order. */
function mockPolls(...payloads: Array<Array<{ id: string; status: string }>>) {
  const fetchSpy = vi.fn()
  payloads.forEach((runs) => {
    fetchSpy.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        runs: runs.map((r) => ({ ...r, createdAt: new Date().toISOString() })),
      }),
    })
  })
  // Any further polls repeat the last payload.
  const last = payloads[payloads.length - 1] ?? []
  fetchSpy.mockResolvedValue({
    ok: true,
    json: async () => ({
      runs: last.map((r) => ({ ...r, createdAt: new Date().toISOString() })),
    }),
  })
  vi.stubGlobal('fetch', fetchSpy)
  return fetchSpy
}

function render(overrides: Partial<Parameters<typeof useInFlightRunWatcher>[0]> = {}) {
  const onGenerationLanded = vi.fn()
  const setPendingGeneration = vi.fn()
  const utils = renderHook(() =>
    useInFlightRunWatcher({
      workspaceId: WS,
      onGenerationLanded,
      setPendingGeneration,
      ...overrides,
    }),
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
    vi.unstubAllGlobals()
  })

  it('refreshes the feed and notifies when an adopted run completes', async () => {
    mockPolls(
      [{ id: 'run-1', status: 'generating' }], // already in flight at mount
      [{ id: 'run-1', status: 'completed' }],
    )
    const { onGenerationLanded, setPendingGeneration } = render()

    await waitFor(() => expect(setPendingGeneration).toHaveBeenCalledWith(true))

    await vi.advanceTimersByTimeAsync(15_000)

    await waitFor(() => expect(onGenerationLanded).toHaveBeenCalledTimes(1))
    expect(toastSpy.success).toHaveBeenCalledWith("Content ready — it's in the Content Library.")
    expect(setPendingGeneration).toHaveBeenLastCalledWith(false)
  })

  it('REGRESSION — stops polling at the give-up bound when the endpoint keeps failing', async () => {
    // The poll's catch rescheduled unconditionally, and its own comment claimed "the give-up bound
    // below ends it" — but that bound sits after the success path, so an endpoint that fails for
    // the whole page's life was polled every POLL_MS forever with no bound and no notification.
    const fetchSpy = vi.fn().mockRejectedValue(new TypeError('network error'))
    vi.stubGlobal('fetch', fetchSpy)
    render()

    await waitFor(() => expect(fetchSpy).toHaveBeenCalled())
    await vi.advanceTimersByTimeAsync(16 * 60 * 1000) // past GIVE_UP_MS (15 min)

    expect(toastSpy.error).toHaveBeenCalledWith(
      'Still generating after 15 minutes — reload to check on it.',
    )
    // And it really stopped — no further polls after the bound fired.
    const callsAtGiveUp = fetchSpy.mock.calls.length
    await vi.advanceTimersByTimeAsync(60 * 1000)
    expect(fetchSpy).toHaveBeenCalledTimes(callsAtGiveUp)
  })

  it('does nothing when no run is in flight at mount (the common case)', async () => {
    const fetchSpy = mockPolls([{ id: 'run-1', status: 'completed' }])
    const { onGenerationLanded, setPendingGeneration } = render()

    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1))
    await vi.advanceTimersByTimeAsync(20000)

    // No adoption -> no spinner, no toast, and crucially no further polling.
    expect(setPendingGeneration).not.toHaveBeenCalledWith(true)
    expect(onGenerationLanded).not.toHaveBeenCalled()
    expect(toastSpy.success).not.toHaveBeenCalled()
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })

  it('does not adopt a run that starts AFTER mount (chat stream owns it)', async () => {
    // First poll is empty -> nothing adopted. A run appearing later must be
    // ignored, or every live generation would double-notify alongside ChatPanel.
    const fetchSpy = mockPolls([], [{ id: 'run-2', status: 'generating' }])
    const { onGenerationLanded, setPendingGeneration } = render()

    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1))
    await vi.advanceTimersByTimeAsync(20000)

    expect(setPendingGeneration).not.toHaveBeenCalledWith(true)
    expect(onGenerationLanded).not.toHaveBeenCalled()
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })

  it('surfaces a failed run as an error, not a success', async () => {
    mockPolls(
      [{ id: 'run-1', status: 'generating' }],
      [{ id: 'run-1', status: 'failed' }],
    )
    const { onGenerationLanded, setPendingGeneration } = render()

    await waitFor(() => expect(setPendingGeneration).toHaveBeenCalledWith(true))
    await vi.advanceTimersByTimeAsync(15_000)

    await waitFor(() => expect(toastSpy.error).toHaveBeenCalledTimes(1))
    expect(toastSpy.success).not.toHaveBeenCalled()
    expect(onGenerationLanded).not.toHaveBeenCalled()
    expect(setPendingGeneration).toHaveBeenLastCalledWith(false)
  })

  it('reports a stranded run that ages out of the server window', async () => {
    // The automation path writes its output then never flips the run; such rows
    // fall out of the 30-min window. The spinner must not just vanish silently.
    mockPolls([{ id: 'run-1', status: 'generating' }], [])
    const { onGenerationLanded, setPendingGeneration } = render()

    await waitFor(() => expect(setPendingGeneration).toHaveBeenCalledWith(true))
    await vi.advanceTimersByTimeAsync(15_000)

    await waitFor(() =>
      expect(toastSpy.error).toHaveBeenCalledWith(
        'That generation stalled and never finished. You can ask the agent to try again.',
      ),
    )
    expect(onGenerationLanded).not.toHaveBeenCalled()
    expect(setPendingGeneration).toHaveBeenLastCalledWith(false)
  })

  it('treats the legacy `complete` spelling as terminal', async () => {
    mockPolls(
      [{ id: 'run-1', status: 'generating' }],
      [{ id: 'run-1', status: 'complete' }],
    )
    const { onGenerationLanded } = render()

    await vi.advanceTimersByTimeAsync(15_000)
    await waitFor(() => expect(onGenerationLanded).toHaveBeenCalledTimes(1))
  })

  it('keeps polling through a transient fetch failure', async () => {
    const fetchSpy = vi.fn()
    fetchSpy.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ runs: [{ id: 'run-1', status: 'generating', createdAt: '' }] }),
    })
    fetchSpy.mockRejectedValueOnce(new Error('network'))
    fetchSpy.mockResolvedValue({
      ok: true,
      json: async () => ({ runs: [{ id: 'run-1', status: 'completed', createdAt: '' }] }),
    })
    vi.stubGlobal('fetch', fetchSpy)

    const { onGenerationLanded } = render()
    await vi.advanceTimersByTimeAsync(15_000) // the failing poll
    await vi.advanceTimersByTimeAsync(15_000) // the recovery poll

    await waitFor(() => expect(onGenerationLanded).toHaveBeenCalledTimes(1))
  })

  it('does not poll at all when disabled', async () => {
    const fetchSpy = mockPolls([{ id: 'run-1', status: 'generating' }])
    render({ enabled: false })
    await vi.advanceTimersByTimeAsync(20000)
    expect(fetchSpy).not.toHaveBeenCalled()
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
      mockPolls([{ id: 'run-draft', status: 'draft' }])
      const { setPendingGeneration } = render()

      await vi.advanceTimersByTimeAsync(20000)

      // Never adopted → never announced as pending, and never toasted about.
      expect(setPendingGeneration).not.toHaveBeenCalledWith(true)
      expect(toastSpy.error).not.toHaveBeenCalled()
    })

    it('ignores a graphic already queued for its image at mount — the cron owns that clock', async () => {
      mockPolls([{ id: 'run-q', status: 'awaiting_image' }])
      const { setPendingGeneration } = render()

      // Well past GIVE_UP_MS. A queued graphic drains at one render per minute globally, so it can
      // honestly sit here this long; the old code adopted it and then called it stalled.
      await vi.advanceTimersByTimeAsync(16 * 60 * 1000)

      expect(setPendingGeneration).not.toHaveBeenCalledWith(true)
      expect(toastSpy.error).not.toHaveBeenCalled()
    })

    it('hands off — does not strand — a run that reaches the image queue while being watched', async () => {
      mockPolls(
        [{ id: 'run-1', status: 'generating' }], // adopted at mount: its copy is being written
        [{ id: 'run-1', status: 'awaiting_image' }], // copy landed; the picture is now the cron's job
      )
      const { onGenerationLanded } = render()

      await vi.advanceTimersByTimeAsync(15_000)
      // The copy IS a landing — the row exists and the feed should refetch to show it.
      await waitFor(() => expect(onGenerationLanded).toHaveBeenCalledTimes(1))

      // And the watch is released, so the 15-minute give-up cannot fire against the queue's clock.
      await vi.advanceTimersByTimeAsync(16 * 60 * 1000)
      expect(toastSpy.error).not.toHaveBeenCalled()
    })
  })
})
