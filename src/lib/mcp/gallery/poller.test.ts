import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPoller, type PollStep } from './poller'

const OPTIONS = { baseMs: 1000, maxMs: 4000, maxPolls: 50 }

function deferred() {
  let resolve!: (step: PollStep) => void
  const promise = new Promise<PollStep>((r) => { resolve = r })
  return { promise, resolve }
}

describe('createPoller (ENG-2124)', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('runs one loop and grows the wait up to the cap', async () => {
    const tick = vi.fn(async (): Promise<PollStep> => 'again')
    const poller = createPoller(tick, OPTIONS)
    poller.schedule()
    await vi.advanceTimersByTimeAsync(1000)
    expect(tick).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1249)
    expect(tick).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(tick).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(60_000)
    const callsAfterAMinute = tick.mock.calls.length
    await vi.advanceTimersByTimeAsync(4000)
    expect(tick.mock.calls.length).toBe(callsAfterAMinute + 1)
  })

  it('a second schedule replaces the pending wait instead of adding a loop', async () => {
    const tick = vi.fn(async (): Promise<PollStep> => 'done')
    const poller = createPoller(tick, OPTIONS)
    poller.schedule()
    poller.schedule()
    poller.schedule()
    await vi.advanceTimersByTimeAsync(5000)
    expect(tick).toHaveBeenCalledTimes(1)
  })

  it('a poll asked for while one is in flight joins it and runs once more, never in parallel', async () => {
    const first = deferred()
    let running = 0
    let most = 0
    const tick = vi.fn(async (): Promise<PollStep> => {
      running += 1
      most = Math.max(most, running)
      const step = tick.mock.calls.length === 1 ? await first.promise : 'done'
      running -= 1
      return step
    })
    const poller = createPoller(tick, OPTIONS)
    const a = poller.now()
    const b = poller.now()
    first.resolve('again')
    await Promise.all([a, b])
    expect(tick).toHaveBeenCalledTimes(2)
    expect(most).toBe(1)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(tick).toHaveBeenCalledTimes(2)
  })

  it('stop during an in-flight poll schedules nothing afterwards', async () => {
    const first = deferred()
    const tick = vi.fn(async () => first.promise)
    const poller = createPoller(tick, OPTIONS)
    const pending = poller.now()
    poller.stop()
    first.resolve('again')
    await pending
    await vi.advanceTimersByTimeAsync(60_000)
    expect(tick).toHaveBeenCalledTimes(1)
    await poller.now()
    poller.schedule()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(tick).toHaveBeenCalledTimes(1)
  })

  it('a rate-limited poll doubles the wait', async () => {
    const tick = vi.fn(async (): Promise<PollStep> => 'slow')
    const poller = createPoller(tick, OPTIONS)
    await poller.now()
    await vi.advanceTimersByTimeAsync(1999)
    expect(tick).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(tick).toHaveBeenCalledTimes(2)
  })

  it('gives up after maxPolls and says so', async () => {
    const onGiveUp = vi.fn()
    const tick = vi.fn(async (): Promise<PollStep> => 'again')
    const poller = createPoller(tick, { ...OPTIONS, maxPolls: 3, onGiveUp })
    await poller.now()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(tick).toHaveBeenCalledTimes(3)
    expect(onGiveUp).toHaveBeenCalledTimes(1)
  })

  it('a poll that never answers counts as "again" after its time limit, so the loop keeps going', async () => {
    const tick = vi.fn((): Promise<PollStep> => (tick.mock.calls.length === 1 ? new Promise(() => {}) : Promise.resolve('done')))
    const poller = createPoller(tick, { ...OPTIONS, tickTimeoutMs: 5000 })
    void poller.now()
    await vi.advanceTimersByTimeAsync(5000)
    await vi.advanceTimersByTimeAsync(1250)
    expect(tick).toHaveBeenCalledTimes(2)
  })

  it('a poll asked for after giving up starts a fresh budget instead of giving up again at once', async () => {
    const onGiveUp = vi.fn()
    const tick = vi.fn(async (): Promise<PollStep> => 'again')
    const poller = createPoller(tick, { ...OPTIONS, maxPolls: 2, onGiveUp })
    await poller.now()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(tick).toHaveBeenCalledTimes(2)
    expect(onGiveUp).toHaveBeenCalledTimes(1)
    await poller.now()
    expect(onGiveUp).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(tick).toHaveBeenCalledTimes(4)
    expect(onGiveUp).toHaveBeenCalledTimes(2)
  })

  it('a thrown poll counts as "again", and reset starts the count over', async () => {
    const onGiveUp = vi.fn()
    const tick = vi.fn(async (): Promise<PollStep> => { throw new Error('offline') })
    const poller = createPoller(tick, { ...OPTIONS, maxPolls: 2, onGiveUp })
    await poller.now()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(tick).toHaveBeenCalledTimes(2)
    expect(onGiveUp).toHaveBeenCalledTimes(1)
    poller.reset()
    poller.schedule()
    await vi.advanceTimersByTimeAsync(1000)
    expect(tick).toHaveBeenCalledTimes(3)
  })
})
