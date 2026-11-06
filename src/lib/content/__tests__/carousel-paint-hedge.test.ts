/**
 * ENG-860 — a slide still painting after the threshold gets a second paint of the SAME slide, and
 * the first to pass is kept. What must hold: a fast slide never hedges; the hedge starts at the
 * threshold (measured from the provider request, not the references); the first passing paint
 * wins and the other is aborted; a refusal from either paint fails the slide as a refusal (never
 * another paint's "yes" after a "no"); the hedge never runs above the painter's slots or past
 * what the slide's plan has left. A slide that carries a story picture is held to a threshold of 0:
 * its second paint starts as soon as the first paint's request goes out.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GraphicModerationError } from '@/lib/ai/generate-graphic-image'
import {
  CAROUSEL_PAINT_HEDGE_ABORT_MESSAGE,
  CAROUSEL_PAINT_HEDGE_AFTER_MS,
  CAROUSEL_PAINT_HEDGE_MODELS,
  CAROUSEL_PAINT_HEDGE_STORY_PICTURE_AFTER_MS,
  createPaintSlots,
  paintSlideWithHedge,
  slideCarriesStoryPicture,
  type HedgedAttempt,
  type HedgedPaintControl,
  type PaintHedgeTrigger,
  type PaintSlots,
} from '@/lib/content/carousel-paint-hedge'

type Painted = { id: string; outside?: boolean }
type Checked = { id: string; attempt: HedgedAttempt; check: { status: 'match' | 'mismatch' } }

/** A paint that answers only when told to — or rejects with its abort reason when abandoned. */
function controllablePaint() {
  let resolve!: (value: Painted) => void
  let reject!: (error: unknown) => void
  let control!: HedgedPaintControl
  const started = { value: false }
  const run = (paintControl: HedgedPaintControl) => {
    control = paintControl
    started.value = true
    return new Promise<Painted>((res, rej) => {
      resolve = res
      reject = rej
      paintControl.signal.addEventListener('abort', () => rej(paintControl.signal.reason))
    })
  }
  return {
    run,
    started,
    resolve: (value: Painted) => resolve(value),
    reject: (error: unknown) => reject(error),
    control: () => control,
  }
}

function setup(options: { slots?: PaintSlots; remainingMs?: () => number; enabled?: boolean; storyPicture?: boolean } = {}) {
  const first = controllablePaint()
  const second = controllablePaint()
  const calls: HedgedAttempt[] = []
  const trigger: PaintHedgeTrigger = options.storyPicture ? 'story_picture' : 'standard'
  const outcome = paintSlideWithHedge<Painted, Checked>({
    enabled: options.enabled ?? true,
    trigger,
    hedgeAfterMs: options.storyPicture ? CAROUSEL_PAINT_HEDGE_STORY_PICTURE_AFTER_MS : CAROUSEL_PAINT_HEDGE_AFTER_MS,
    slots: options.slots ?? createPaintSlots(8),
    remainingMs: options.remainingMs ?? (() => 180_000),
    minHedgeMs: 20_000,
    paint: (attempt, control) => {
      calls.push(attempt)
      return attempt === 'first' ? first.run(control) : second.run(control)
    },
    check: async (painted, attempt) => ({
      id: painted.id,
      attempt,
      check: { status: painted.outside ? 'mismatch' : 'match' },
    }),
  })
  return { first, second, calls, outcome }
}

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('ENG-860 — the slow-slide hedge', () => {
  it('holds GPT Image 2.5 Flare to 40 s, and a story-picture slide to 0 (at once)', () => {
    expect(CAROUSEL_PAINT_HEDGE_AFTER_MS).toBe(40_000)
    expect(CAROUSEL_PAINT_HEDGE_STORY_PICTURE_AFTER_MS).toBe(0)
    expect([...CAROUSEL_PAINT_HEDGE_MODELS]).toEqual(['gpt-image-2.5-flare'])
  })

  it('a slide carries a story picture when the painter is handed a `content` reference, and only then', () => {
    const at = (url: string) => `https://storage.example/${url}`
    expect(slideCarriesStoryPicture({ entries: [{ role: 'style', url: at('s') }, { role: 'content', url: at('c') }, { role: 'logo', url: at('l') }] })).toBe(true)
    expect(slideCarriesStoryPicture({ entries: [{ role: 'content', url: at('c') }] })).toBe(true)
    expect(slideCarriesStoryPicture({ entries: [{ role: 'layout', url: at('a') }, { role: 'style', url: at('s') }, { role: 'logo', url: at('l') }] })).toBe(false)
    expect(slideCarriesStoryPicture({ entries: [] })).toBe(false)
    expect(slideCarriesStoryPicture(undefined)).toBe(false)
  })

  it('a fast slide never hedges: one paint, nothing started, nothing spent', async () => {
    const { first, calls, outcome } = setup()
    await vi.advanceTimersByTimeAsync(0)
    first.control().onProviderCall()
    await vi.advanceTimersByTimeAsync(33_000)
    first.resolve({ id: 'fast' })
    const result = await outcome
    // Long past the threshold now: still no second paint.
    await vi.advanceTimersByTimeAsync(60_000)
    expect(calls).toEqual(['first'])
    expect(result).toMatchObject({ ok: true, keptAttempt: 'first', kept: { id: 'fast' } })
    if (!result.ok) throw new Error('unreachable')
    expect(result.record).toEqual({ trigger: 'standard', after_ms: 40_000, started: false, winner: 'first' })
  })

  it('starts the second paint at the threshold, not before — measured from the provider request', async () => {
    const { first, calls, outcome } = setup()
    await vi.advanceTimersByTimeAsync(0)
    // 15 s of references before the request goes out: the clock has not started.
    await vi.advanceTimersByTimeAsync(15_000)
    first.control().onProviderCall()
    await vi.advanceTimersByTimeAsync(CAROUSEL_PAINT_HEDGE_AFTER_MS - 1)
    expect(calls).toEqual(['first'])
    await vi.advanceTimersByTimeAsync(1)
    expect(calls).toEqual(['first', 'hedge'])
    first.resolve({ id: 'first' })
    const result = await outcome
    expect(result.ok && result.record).toMatchObject({ started: true, started_after_ms: 40_000 })
  })

  it('the first paint to pass wins; the other is aborted, and the record says which', async () => {
    const { first, second, outcome } = setup()
    await vi.advanceTimersByTimeAsync(0)
    first.control().onProviderCall()
    await vi.advanceTimersByTimeAsync(40_000)
    await vi.advanceTimersByTimeAsync(31_000)
    second.resolve({ id: 'hedge-picture' })
    const result = await outcome
    expect(result).toMatchObject({ ok: true, keptAttempt: 'hedge', kept: { id: 'hedge-picture', attempt: 'hedge' } })
    // The slow first request is cancelled, with a reason its meter row will carry.
    expect(first.control().signal.aborted).toBe(true)
    expect((first.control().signal.reason as Error).message).toBe(CAROUSEL_PAINT_HEDGE_ABORT_MESSAGE)
    expect(second.control().signal.aborted).toBe(false)
    expect(result.record).toEqual({
      trigger: 'standard',
      after_ms: 40_000,
      started: true,
      started_after_ms: 40_000,
      winner: 'hedge',
      first_outcome: 'abandoned',
      hedge_outcome: 'painted',
      hedge_ms: 31_000,
    })
  })

  it('when the slow first paint still comes in first, it wins and the second paint is aborted', async () => {
    const { first, second, outcome } = setup()
    await vi.advanceTimersByTimeAsync(0)
    first.control().onProviderCall()
    await vi.advanceTimersByTimeAsync(64_000)
    first.resolve({ id: 'slow-first' })
    const result = await outcome
    expect(result).toMatchObject({ ok: true, keptAttempt: 'first' })
    expect(second.control().signal.aborted).toBe(true)
    expect(result.record).toMatchObject({ winner: 'first', first_outcome: 'painted', hedge_outcome: 'abandoned', hedge_ms: 24_000 })
  })

  it('a first paint that fails the safe-area gate lets the second paint win', async () => {
    const { first, second, outcome } = setup()
    await vi.advanceTimersByTimeAsync(0)
    first.control().onProviderCall()
    await vi.advanceTimersByTimeAsync(45_000)
    first.resolve({ id: 'cut-off', outside: true })
    await vi.advanceTimersByTimeAsync(20_000)
    second.resolve({ id: 'clean' })
    const result = await outcome
    expect(result).toMatchObject({ ok: true, keptAttempt: 'hedge', kept: { id: 'clean' } })
  })

  it('both outside the safe area: the first one is kept, and the caller rescues it as before', async () => {
    const { first, second, outcome } = setup()
    await vi.advanceTimersByTimeAsync(0)
    first.control().onProviderCall()
    await vi.advanceTimersByTimeAsync(45_000)
    first.resolve({ id: 'cut-off-1', outside: true })
    await vi.advanceTimersByTimeAsync(1_000)
    second.resolve({ id: 'cut-off-2', outside: true })
    const result = await outcome
    expect(result).toMatchObject({ ok: true, keptAttempt: 'first', kept: { id: 'cut-off-1', check: { status: 'mismatch' } } })
  })

  it('a moderation refusal before the threshold: no second paint, the refusal is the slide\'s (existing handling)', async () => {
    const { first, calls, outcome } = setup()
    await vi.advanceTimersByTimeAsync(0)
    first.control().onProviderCall()
    await vi.advanceTimersByTimeAsync(12_000)
    const refusal = new GraphicModerationError('gpt-image-2.5-flare', 'Your request was rejected by the safety system')
    first.reject(refusal)
    const result = await outcome
    await vi.advanceTimersByTimeAsync(60_000)
    expect(calls).toEqual(['first'])
    expect(result).toMatchObject({ ok: false, error: refusal })
  })

  it('a refusal from the second paint fails the slide as a refusal — the first paint is not kept (PR #898)', async () => {
    const { first, second, outcome } = setup()
    await vi.advanceTimersByTimeAsync(0)
    first.control().onProviderCall()
    await vi.advanceTimersByTimeAsync(50_000)
    const refusal = new GraphicModerationError('gpt-image-2.5-flare', 'content policy')
    second.reject(refusal)
    const result = await outcome
    expect(result).toMatchObject({ ok: false, error: refusal })
    expect(first.control().signal.aborted).toBe(true)
    expect(result.record).toMatchObject({ started: true, hedge_outcome: 'refused', first_outcome: 'abandoned', winner: null })
  })

  it('a refusal of the first paint after the hedge started is a refusal too — the hedge is aborted', async () => {
    const { first, second, outcome } = setup()
    await vi.advanceTimersByTimeAsync(0)
    first.control().onProviderCall()
    await vi.advanceTimersByTimeAsync(50_000)
    const refusal = new GraphicModerationError('gpt-image-2.5-flare', 'content policy')
    first.reject(refusal)
    const result = await outcome
    expect(result).toMatchObject({ ok: false, error: refusal })
    expect(second.control().signal.aborted).toBe(true)
    expect(result.record).toMatchObject({ first_outcome: 'refused', hedge_outcome: 'abandoned' })
  })

  it('an availability failure of the second paint leaves the first paint to decide the slide', async () => {
    const { first, second, outcome } = setup()
    await vi.advanceTimersByTimeAsync(0)
    first.control().onProviderCall()
    await vi.advanceTimersByTimeAsync(41_000)
    second.reject(new Error('Selected image model gpt-image-2 failed: 502'))
    await vi.advanceTimersByTimeAsync(20_000)
    first.resolve({ id: 'first' })
    const result = await outcome
    expect(result).toMatchObject({ ok: true, keptAttempt: 'first' })
    expect(result.record).toMatchObject({ hedge_outcome: 'failed', hedge_error: expect.stringContaining('502') })
  })

  it('both failing: the FIRST paint\'s error is the slide\'s, so the record still says what its ladder did', async () => {
    const { first, second, outcome } = setup()
    await vi.advanceTimersByTimeAsync(0)
    first.control().onProviderCall()
    await vi.advanceTimersByTimeAsync(41_000)
    second.reject(new Error('hedge 502'))
    const ladderError = new Error('Image generation failed on every configured provider')
    first.reject(ladderError)
    const result = await outcome
    expect(result).toMatchObject({ ok: false, error: ladderError })
  })

  it('never runs above the painter\'s slots: it waits for a free one', async () => {
    const slots = createPaintSlots(2)
    slots.hold() // this slide's worker
    slots.hold() // another slide's worker, still painting
    const { first, calls, outcome } = setup({ slots })
    await vi.advanceTimersByTimeAsync(0)
    first.control().onProviderCall()
    await vi.advanceTimersByTimeAsync(45_000)
    expect(calls).toEqual(['first'])
    slots.release() // the other slide finished
    await vi.advanceTimersByTimeAsync(0)
    expect(calls).toEqual(['first', 'hedge'])
    first.resolve({ id: 'first' })
    const result = await outcome
    expect(result.record).toMatchObject({ started: true, slot_wait_ms: 5_000 })
    // The hedge gave its slot back when it was aborted.
    await vi.advanceTimersByTimeAsync(0)
    expect(slots.tryAcquire()).toBe(true)
    expect(slots.tryAcquire()).toBe(false)
  })

  it('ENG-889 — a worker\'s slot waits while a second paint holds the last one, and takes the next freed slot first', async () => {
    const slots = createPaintSlots(2)
    await slots.hold() // the cover's worker
    expect(slots.tryAcquire()).toBe(true) // the cover's second paint takes the last slot
    let secondWorker = false
    void slots.hold().then(() => { secondWorker = true })
    await vi.advanceTimersByTimeAsync(0)
    expect(secondWorker).toBe(false) // three would be in flight: it waits
    // While a worker waits, a second paint cannot slip in ahead of it.
    slots.release() // the cover's second paint ended
    expect(slots.tryAcquire()).toBe(false)
    await vi.advanceTimersByTimeAsync(0)
    expect(secondWorker).toBe(true)
    // Two in flight, the limit: nothing else fits until one is released.
    expect(slots.tryAcquire()).toBe(false)
    slots.release()
    expect(slots.tryAcquire()).toBe(true)
  })

  it('no slot comes free before the first paint lands: no second paint, and the record says why', async () => {
    const slots = createPaintSlots(1)
    slots.hold()
    const { first, calls, outcome } = setup({ slots })
    await vi.advanceTimersByTimeAsync(0)
    first.control().onProviderCall()
    await vi.advanceTimersByTimeAsync(55_000)
    first.resolve({ id: 'first' })
    const result = await outcome
    expect(calls).toEqual(['first'])
    expect(result.record).toMatchObject({ started: false, skipped: 'no_free_slot', slot_wait_ms: 15_000, winner: 'first' })
  })

  it('does not start a second paint the slide\'s plan has no time left for', async () => {
    const { first, calls, outcome } = setup({ remainingMs: () => 19_000 })
    await vi.advanceTimersByTimeAsync(0)
    first.control().onProviderCall()
    await vi.advanceTimersByTimeAsync(60_000)
    first.resolve({ id: 'first' })
    const result = await outcome
    expect(calls).toEqual(['first'])
    expect(result.record).toMatchObject({ started: false, skipped: 'no_time_left' })
  })

  it('disabled (another model): the single paint it always was, and no record', async () => {
    const { first, calls, outcome } = setup({ enabled: false })
    await vi.advanceTimersByTimeAsync(0)
    first.control().onProviderCall()
    await vi.advanceTimersByTimeAsync(90_000)
    first.resolve({ id: 'only' })
    const result = await outcome
    expect(calls).toEqual(['first'])
    expect(result).toEqual({ ok: true, keptAttempt: 'first', kept: { id: 'only', attempt: 'first', check: { status: 'match' } }, record: null })
  })
})

describe('ENG-860 — a slide that carries a story picture hedges at once', () => {
  it('the second paint starts as soon as the first paint\'s request goes out — not during its references, not 40 s later', async () => {
    const { first, calls, outcome } = setup({ storyPicture: true })
    await vi.advanceTimersByTimeAsync(0)
    // 12 s of references (fetch, face scan) before the request goes out: no copy yet.
    await vi.advanceTimersByTimeAsync(12_000)
    expect(calls).toEqual(['first'])
    first.control().onProviderCall()
    await vi.advanceTimersByTimeAsync(0)
    expect(calls).toEqual(['first', 'hedge'])
    first.resolve({ id: 'first' })
    const result = await outcome
    expect(result.ok && result.record).toMatchObject({ trigger: 'story_picture', after_ms: 0, started: true, started_after_ms: 0 })
  })

  it('the copy lands first (the original is one of the 60–69 s ones): the copy ships, the original is aborted', async () => {
    const { first, second, outcome } = setup({ storyPicture: true })
    await vi.advanceTimersByTimeAsync(0)
    first.control().onProviderCall()
    await vi.advanceTimersByTimeAsync(33_000)
    second.resolve({ id: 'copy' })
    const result = await outcome
    expect(result).toMatchObject({ ok: true, keptAttempt: 'hedge', kept: { id: 'copy', attempt: 'hedge' } })
    expect(first.control().signal.aborted).toBe(true)
    expect((first.control().signal.reason as Error).message).toBe(CAROUSEL_PAINT_HEDGE_ABORT_MESSAGE)
    expect(result.record).toEqual({
      trigger: 'story_picture',
      after_ms: 0,
      started: true,
      started_after_ms: 0,
      winner: 'hedge',
      first_outcome: 'abandoned',
      hedge_outcome: 'painted',
      hedge_ms: 33_000,
    })
  })

  it('the original lands first: the original ships, the copy is aborted', async () => {
    const { first, second, outcome } = setup({ storyPicture: true })
    await vi.advanceTimersByTimeAsync(0)
    first.control().onProviderCall()
    await vi.advanceTimersByTimeAsync(31_000)
    first.resolve({ id: 'original' })
    const result = await outcome
    expect(result).toMatchObject({ ok: true, keptAttempt: 'first', kept: { id: 'original' } })
    expect(second.control().signal.aborted).toBe(true)
    expect(result.record).toMatchObject({ trigger: 'story_picture', winner: 'first', first_outcome: 'painted', hedge_outcome: 'abandoned' })
  })

  it('the first to land is cut off by the safe area: the other one, passing, ships', async () => {
    const { first, second, outcome } = setup({ storyPicture: true })
    await vi.advanceTimersByTimeAsync(0)
    first.control().onProviderCall()
    await vi.advanceTimersByTimeAsync(30_000)
    second.resolve({ id: 'copy-cut-off', outside: true })
    await vi.advanceTimersByTimeAsync(5_000)
    first.resolve({ id: 'original-clean' })
    const result = await outcome
    expect(result).toMatchObject({ ok: true, keptAttempt: 'first', kept: { id: 'original-clean' } })
  })

  it('a refusal of either paint is the slide\'s refusal: the other paint is aborted, never kept (PR #898)', async () => {
    const { first, second, outcome } = setup({ storyPicture: true })
    await vi.advanceTimersByTimeAsync(0)
    first.control().onProviderCall()
    await vi.advanceTimersByTimeAsync(20_000)
    const refusal = new GraphicModerationError('gpt-image-2.5-flare', 'content policy')
    first.reject(refusal)
    const result = await outcome
    expect(result).toMatchObject({ ok: false, error: refusal })
    expect(second.control().signal.aborted).toBe(true)
    expect(result.record).toMatchObject({ trigger: 'story_picture', started: true, first_outcome: 'refused', hedge_outcome: 'abandoned', winner: null })
  })

  it('a first paint that fails before its request goes out never gets a copy', async () => {
    const { first, calls, outcome } = setup({ storyPicture: true })
    await vi.advanceTimersByTimeAsync(0)
    const referencesTimedOut = new Error('gpt-image-2 references timed out')
    first.reject(referencesTimedOut)
    const result = await outcome
    await vi.advanceTimersByTimeAsync(60_000)
    expect(calls).toEqual(['first'])
    expect(result).toMatchObject({ ok: false, error: referencesTimedOut, record: { trigger: 'story_picture', started: false } })
  })

  it('still takes only a free painter slot: with none free it waits, and gives up when the original lands', async () => {
    const slots = createPaintSlots(1)
    slots.hold()
    const { first, calls, outcome } = setup({ slots, storyPicture: true })
    await vi.advanceTimersByTimeAsync(0)
    first.control().onProviderCall()
    await vi.advanceTimersByTimeAsync(34_000)
    first.resolve({ id: 'original' })
    const result = await outcome
    expect(calls).toEqual(['first'])
    expect(result.record).toMatchObject({ trigger: 'story_picture', started: false, skipped: 'no_free_slot', slot_wait_ms: 34_000, winner: 'first' })
  })

  it('and only inside what the slide\'s plan has left', async () => {
    const { first, calls, outcome } = setup({ storyPicture: true, remainingMs: () => 19_000 })
    await vi.advanceTimersByTimeAsync(0)
    first.control().onProviderCall()
    await vi.advanceTimersByTimeAsync(30_000)
    first.resolve({ id: 'original' })
    const result = await outcome
    expect(calls).toEqual(['first'])
    expect(result.record).toMatchObject({ trigger: 'story_picture', started: false, skipped: 'no_time_left' })
  })
})

describe('ENG-1911 — the provider call gate', () => {
  it('never runs more calls than its limit, starts the next as one ends, and a stopped wait never runs', async () => {
    const { createProviderCallGate } = await import('@/lib/content/carousel-paint-hedge')
    const gate = createProviderCallGate(2)
    // This file runs on fake timers: settle pending promises without a clock.
    const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve() }
    let live = 0
    let most = 0
    const ends: Array<() => void> = []
    const call = () => new Promise<string>((resolve) => {
      live += 1
      most = Math.max(most, live)
      ends.push(() => { live -= 1; resolve('ok') })
    })
    const a = gate.run(call)
    const b = gate.run(call)
    const stop = new AbortController()
    const c = gate.run(call, stop.signal)
    const d = gate.run(call)
    await flush()
    expect(gate.inFlight()).toBe(2)
    // A waiting call whose paint is abandoned leaves the queue without running.
    stop.abort(new Error('abandoned'))
    await expect(c).rejects.toThrow('abandoned')
    ends.shift()!()
    await a
    await flush()
    expect(gate.inFlight()).toBe(2)
    ends.shift()!()
    ends.shift()!()
    await expect(Promise.all([b, d])).resolves.toEqual(['ok', 'ok'])
    expect(most).toBe(2)
    expect(gate.inFlight()).toBe(0)
  })

  it('a call that throws frees its place', async () => {
    const { createProviderCallGate } = await import('@/lib/content/carousel-paint-hedge')
    const gate = createProviderCallGate(1)
    await expect(gate.run(async () => { throw new Error('vendor down') })).rejects.toThrow('vendor down')
    await expect(gate.run(async () => 'next')).resolves.toBe('next')
  })

  it('under random waits, aborts and calls that ignore their abort, never more calls in flight than the limit', async () => {
    // ENG-1911 (6 Nov) — the cap the ENG-889 render test measures, held on its own: 200 rounds of
    // 30 calls, 40% aborted at a random moment, 30% of those ignoring the abort, 20% unsignalled.
    vi.useRealTimers()
    const { createProviderCallGate } = await import('@/lib/content/carousel-paint-hedge')
    let seed = 1911
    const random = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648
      return seed / 2147483648
    }
    let worst = 0
    for (let round = 0; round < 200; round += 1) {
      const gate = createProviderCallGate(8)
      let inFlight = 0
      await Promise.all(Array.from({ length: 30 }, async () => {
        const control = new AbortController()
        if (random() < 0.4) setTimeout(() => control.abort(new Error('abandoned')), random() * 12)
        const ignoresAbort = random() < 0.3
        const signal = random() < 0.8 ? control.signal : undefined
        const ms = random() * 8
        await gate.run(async () => {
          inFlight += 1
          worst = Math.max(worst, inFlight)
          try {
            await new Promise<void>((resolve, reject) => {
              const timer = setTimeout(resolve, ms)
              if (!ignoresAbort) control.signal.addEventListener('abort', () => { clearTimeout(timer); reject(control.signal.reason) }, { once: true })
            })
          } finally {
            inFlight -= 1
          }
        }, signal).catch(() => undefined)
      }))
    }
    expect(worst).toBe(8)
  }, 60_000)
})
