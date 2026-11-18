/**
 * ENG-2124: the one status loop a gallery card runs. Only one poll is in flight and one wait is
 * pending at a time, so a Cancel tap never starts a second loop. The wait grows after each poll,
 * doubles when the server says "Too many", and stops after `maxPolls`. `stop()` ends it for good,
 * so a poll that was still in flight when the card closed schedules nothing. A poll that never
 * answers counts as "again" after `tickTimeoutMs`, so one lost call cannot freeze the loop.
 */

/** What one poll found: keep going, keep going but slower (rate-limited), or finished. */
export type PollStep = 'again' | 'slow' | 'done'

export type PollerOptions = {
  baseMs: number
  maxMs: number
  maxPolls: number
  /** Called when `maxPolls` is reached with the job still running. A later `now()` starts over. */
  onGiveUp?: () => void
  /** How long one poll may take before it counts as "again". Defaults to 30 s. */
  tickTimeoutMs?: number
}

export type Poller = {
  /** Wait, then poll. Replaces a wait already pending. */
  schedule: () => void
  /** Poll now. A poll already in flight is joined and followed by one more. */
  now: () => Promise<void>
  /** Clear the pending wait and start the count and the wait length again, for a new job. */
  reset: () => void
  /** End the loop for good (the card closed). */
  stop: () => void
}

const GROWTH = 1.25
const TICK_TIMEOUT_MS = 30_000

export function createPoller(tick: () => Promise<PollStep>, options: PollerOptions): Poller {
  let timer: ReturnType<typeof setTimeout> | null = null
  let inFlight: Promise<void> | null = null
  let rerun = false
  let stopped = false
  let polls = 0
  let delay = options.baseMs
  let gaveUp = false

  function clearWait() {
    if (timer !== null) clearTimeout(timer)
    timer = null
  }

  function wait() {
    clearWait()
    if (stopped) return
    timer = setTimeout(() => {
      timer = null
      void run()
    }, delay)
  }

  function after(step: PollStep) {
    if (stopped || step === 'done') return
    if (polls >= options.maxPolls) {
      gaveUp = true
      options.onGiveUp?.()
      return
    }
    delay = Math.min(options.maxMs, Math.round(delay * (step === 'slow' ? 2 : GROWTH)))
    wait()
  }

  function run(): Promise<void> {
    if (stopped) return Promise.resolve()
    if (inFlight) {
      rerun = true
      return inFlight
    }
    clearWait()
    if (gaveUp) {
      gaveUp = false
      polls = 0
      delay = options.baseMs
    }
    polls += 1
    inFlight = (async () => {
      let step: PollStep
      let limit: ReturnType<typeof setTimeout> | undefined
      try {
        step = await Promise.race([
          tick(),
          new Promise<PollStep>((resolve) => {
            limit = setTimeout(() => resolve('again'), options.tickTimeoutMs ?? TICK_TIMEOUT_MS)
          }),
        ])
      } catch {
        step = 'again'
      } finally {
        clearTimeout(limit)
      }
      inFlight = null
      if (rerun && !stopped) {
        rerun = false
        await run()
        return
      }
      rerun = false
      after(step)
    })()
    return inFlight
  }

  return {
    schedule: wait,
    now: run,
    reset() {
      clearWait()
      rerun = false
      gaveUp = false
      polls = 0
      delay = options.baseMs
    },
    stop() {
      stopped = true
      rerun = false
      clearWait()
    },
  }
}
