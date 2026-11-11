import { describe, expect, it, vi } from 'vitest'
import { pollVideoGenerationIds, runVideoGeneration } from './power-studio-run-video'

// ENG-1985 — the status checks ran every 5 s for up to 2 hours with no way to stop them,
// so they kept going after the person left the canvas.
function pendingFetch() {
  return vi.fn(async (url: string) => {
    if (url === '/api/v1/ai-videos') {
      return new Response(JSON.stringify({ ids: ['vid-1'] }), { status: 200 })
    }
    return new Response(JSON.stringify({ status: 'processing' }), { status: 200 })
  })
}

const statusChecks = (fetchImpl: ReturnType<typeof pendingFetch>) =>
  fetchImpl.mock.calls.filter(([url]) => String(url).startsWith('/api/v1/ai-videos/')).length

describe('video status checks stop on abort', () => {
  it('stops checking once the signal is aborted', async () => {
    const fetchImpl = pendingFetch()
    const controller = new AbortController()
    let sleeps = 0
    const sleep = vi.fn(async () => {
      sleeps += 1
      if (sleeps === 3) controller.abort()
    })

    const result = await pollVideoGenerationIds(['vid-1'], {
      fetchImpl: fetchImpl as unknown as typeof fetch,
      sleep,
      intervalMs: 1,
      maxAttempts: 1_440,
      signal: controller.signal,
    })

    expect(result).toMatchObject({ ok: false, code: 'aborted' })
    expect(statusChecks(fetchImpl)).toBe(3)
  })

  it('makes no check at all when already aborted', async () => {
    const fetchImpl = pendingFetch()
    const controller = new AbortController()
    controller.abort()
    const result = await pollVideoGenerationIds(['vid-1', 'vid-2'], {
      fetchImpl: fetchImpl as unknown as typeof fetch,
      sleep: async () => {},
      signal: controller.signal,
    })
    expect(result).toMatchObject({ ok: false, code: 'aborted' })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('ends the wait between checks early instead of sleeping it out', async () => {
    vi.useFakeTimers()
    try {
      const fetchImpl = pendingFetch()
      const controller = new AbortController()
      const done = pollVideoGenerationIds(['vid-1'], {
        fetchImpl: fetchImpl as unknown as typeof fetch,
        signal: controller.signal,
      })
      await vi.advanceTimersByTimeAsync(0)
      expect(statusChecks(fetchImpl)).toBe(1)
      controller.abort()
      await expect(done).resolves.toMatchObject({ ok: false, code: 'aborted' })
      await vi.advanceTimersByTimeAsync(60_000)
      expect(statusChecks(fetchImpl)).toBe(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('a Run that is aborted after start keeps its job ids but stops checking', async () => {
    const fetchImpl = pendingFetch()
    const controller = new AbortController()
    const onStarted = vi.fn()
    const sleep = vi.fn(async () => controller.abort())
    const result = await runVideoGeneration(
      { prompt: 'go', model: 'seedance-2-5', options: { duration: 5, resolution: '720p', quantity: 1 } },
      { fetchImpl: fetchImpl as unknown as typeof fetch, sleep, intervalMs: 1, onStarted, signal: controller.signal },
    )
    expect(onStarted).toHaveBeenCalledWith(['vid-1'])
    expect(result).toMatchObject({ ok: false, code: 'aborted' })
    expect(statusChecks(fetchImpl)).toBe(1)
  })
})
