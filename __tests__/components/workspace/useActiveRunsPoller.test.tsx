/**
 * ENG-625 — the one `/active-runs` client. Idle tabs poll once; in-flight tabs
 * stay on a chain (5 s while a piece is `generating` — ENG-848 — else 15 s); a wake resumes after
 * idle-skip.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'
import {
  ACTIVE_RUNS_FAST_POLL_MS,
  ACTIVE_RUNS_POLL_MS,
  useActiveRunsPoller,
} from '@/components/workspace/useActiveRunsPoller'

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

describe('useActiveRunsPoller', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers({ shouldAdvanceTime: true })
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('polls once when idle and does not continue', async () => {
    const fetchSpy = mockPolls([])
    const { result } = renderHook(() => useActiveRunsPoller({ workspaceId: 'ws-1' }))

    await waitFor(() => expect(result.current.runs).toEqual([]))
    await vi.advanceTimersByTimeAsync(ACTIVE_RUNS_POLL_MS * 3)

    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expect(String(fetchSpy.mock.calls[0]?.[0])).toContain('/api/agent/ws-1/active-runs')
  })

  it('keeps polling while a run is in flight, then stops when it lands', async () => {
    const fetchSpy = mockPolls(
      [{ id: 'run-1', status: 'generating' }],
      [{ id: 'run-1', status: 'generating' }],
      [{ id: 'run-1', status: 'completed' }],
    )
    renderHook(() => useActiveRunsPoller({ workspaceId: 'ws-1' }))

    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1))
    // ENG-848 — a piece being made is asked about every 5 s, not every 15 s.
    await vi.advanceTimersByTimeAsync(ACTIVE_RUNS_FAST_POLL_MS)
    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(2))
    await vi.advanceTimersByTimeAsync(ACTIVE_RUNS_FAST_POLL_MS)
    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(3))

    await vi.advanceTimersByTimeAsync(ACTIVE_RUNS_POLL_MS * 2)
    expect(fetchSpy).toHaveBeenCalledTimes(3)
  })

  it('keeps the 15 s cadence for a queued graphic — the render queue drains on a minute clock', async () => {
    const fetchSpy = mockPolls([{ id: 'run-q', status: 'awaiting_image' }])
    renderHook(() => useActiveRunsPoller({ workspaceId: 'ws-1' }))

    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1))
    await vi.advanceTimersByTimeAsync(ACTIVE_RUNS_FAST_POLL_MS * 2)
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })

  it('keeps polling a queued graphic (awaiting_image) — the feed still needs the landing', async () => {
    const fetchSpy = mockPolls([{ id: 'run-q', status: 'awaiting_image' }])
    renderHook(() => useActiveRunsPoller({ workspaceId: 'ws-1' }))

    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1))
    await vi.advanceTimersByTimeAsync(ACTIVE_RUNS_POLL_MS)
    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(2))
  })

  it('requestPoll resumes after idle-skip', async () => {
    const fetchSpy = mockPolls([], [{ id: 'run-2', status: 'generating' }])
    const { result } = renderHook(() => useActiveRunsPoller({ workspaceId: 'ws-1' }))

    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1))
    await vi.advanceTimersByTimeAsync(ACTIVE_RUNS_POLL_MS * 2)
    expect(fetchSpy).toHaveBeenCalledTimes(1)

    result.current.requestPoll()
    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(2))
  })

  it('keepAlive continues after an idle snapshot (chat started, run row not visible yet)', async () => {
    const fetchSpy = mockPolls([])
    renderHook(() => useActiveRunsPoller({ workspaceId: 'ws-1', keepAlive: true }))

    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1))
    await vi.advanceTimersByTimeAsync(ACTIVE_RUNS_POLL_MS)
    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(2))
  })

  it('does not poll when disabled', async () => {
    const fetchSpy = mockPolls([{ id: 'run-1', status: 'generating' }])
    renderHook(() => useActiveRunsPoller({ workspaceId: 'ws-1', enabled: false }))
    await vi.advanceTimersByTimeAsync(ACTIVE_RUNS_POLL_MS * 2)
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('retries a failed first poll a few times, then stops when idle', async () => {
    const fetchSpy = vi.fn().mockRejectedValue(new TypeError('network error'))
    vi.stubGlobal('fetch', fetchSpy)
    renderHook(() => useActiveRunsPoller({ workspaceId: 'ws-1' }))

    await waitFor(() => expect(fetchSpy).toHaveBeenCalled())
    await vi.advanceTimersByTimeAsync(ACTIVE_RUNS_POLL_MS * 6)

    expect(fetchSpy.mock.calls.length).toBeLessThanOrEqual(4)
    const callsAtStop = fetchSpy.mock.calls.length
    await vi.advanceTimersByTimeAsync(ACTIVE_RUNS_POLL_MS * 3)
    expect(fetchSpy).toHaveBeenCalledTimes(callsAtStop)
  })
})
