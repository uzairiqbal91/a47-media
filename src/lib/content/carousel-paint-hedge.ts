/**
 * ENG-860 — one slow slide holds up the whole painted carousel.
 *
 * The slides paint at once (`CAROUSEL_AI_PAINT_CONCURRENCY`), so a deck is as slow as its slowest
 * slide. Staging, 26 Sept: the other slides took 30–38 s and one slide 60–68 s. Andre's decision
 * (27 Sept): start a second paint of that SAME slide — same prompt builder, same references, same
 * model and quality — and keep whichever passes first. The extra paint is an accepted cost.
 *
 * WHEN depends on the slide (Andre, 27 Sept, final): the slow slides are the ones that carry a
 * story picture ({@link slideCarriesStoryPicture}), so those get their second paint at once
 * ({@link CAROUSEL_PAINT_HEDGE_STORY_PICTURE_AFTER_MS}); every other slide keeps the 40 s insurance
 * copy ({@link CAROUSEL_PAINT_HEDGE_AFTER_MS}). The record names which rule a slide was held to.
 *
 * The rules, and where each one lives:
 *  - The second paint is the SAME RUNG ONLY (the caller paints it with no fallback models). It is
 *    never a switch to another model, and a moderation refusal is never shopped to one (PR #898).
 *  - "Passes" is `raceFirstPassingPaint`'s rule (ENG-848 A8, the Graphic's two candidates): the
 *    caller's check decides (for a slide, the ENG-712 safe-area gate); a refusal from either paint,
 *    before a winner, fails the slide as a refusal — the other paint is not kept.
 *  - A slide whose first paint finishes (or fails, or is refused) before the threshold never
 *    hedges: nothing is started, nothing is spent.
 *  - The clock starts when the first paint's provider request goes out, not when its references
 *    started: a second paint would wait on the same references, so it could not come in sooner.
 *  - The second paint takes a free painter slot or none: it never runs above the paint
 *    concurrency, and never takes a slot a waiting slide would use (a worker holds its slot while
 *    it has slides to paint). With no slot free at the threshold it waits for one, and gives up
 *    when the first paint finishes.
 *  - It paints inside what the slide's own plan has left (the caller's `remainingMs`), so a slide
 *    can never take longer than it already could, and the deck stays inside its provider window
 *    and the 600 s render lease. Below `minHedgeMs` left it is not started.
 *  - The losing paint is aborted (its GPT/Nano request is cancelled, metered as an error row by
 *    the client) and its result, if one still arrives, is ignored.
 *  - An availability failure of the second paint is its own business: the first paint's result
 *    (or failure) stays the slide's, so the record still says what the plan's ladder did.
 */
import { GraphicModerationError } from '@/lib/ai/generate-graphic-image'
import { DEFAULT_GPT_IMAGE_MODEL } from '@/lib/ai/graphic-ladder-limits'
import type { CarouselAiImageModel } from '@/lib/content/carousel-ai-models'
import type { CarouselReferenceManifest } from '@/lib/content/carousel-reference-manifest'
import { raceFirstPassingPaint, type PaintCheckStatus } from '@/lib/content/race-first-passing-paint'

/**
 * A slide WITHOUT a story picture still painting this long after its provider request went out
 * gets a second paint — insurance against a stuck request, not a speed-up: on prod (14 days to
 * 27 Sept, 150 GPT Image 2 slides with no `content` reference) none took over 36.5 s at the
 * provider, so this rarely fires.
 */
export const CAROUSEL_PAINT_HEDGE_AFTER_MS = 40_000

/**
 * A slide that CARRIES a story picture gets its second paint at once: 0 ms after its provider
 * request goes out.
 *
 * Why at once, not at an early threshold (measured 27 Sept, read-only):
 *  - These are the slow slides. Prod, 14 days, GPT Image 2 slides with a `content` reference: 16 of
 *    81 took over 40 s at the provider (p90 49–67 s, max 70 s); the 150 without one, none.
 *  - No GPT Image 2 paint finishes early enough for a wait to save anything. `ai_call_usage`,
 *    `openai/gpt-image-2`, status ok, 30 days: prod 1,990 paints, fastest 22.4 s, 0 under 20 s,
 *    9 (0.45%) under 25 s; staging 320 paints, fastest 20.0 s, 0 under 20 s. A 15–20 s trigger
 *    would therefore start the copy on every story-picture slide anyway, at the same ~$0.07, and
 *    only land it 15–20 s later. Starting at once is the same cost and finishes sooner.
 *
 * The clock still starts at the first paint's provider request, not at the slide's start: before
 * that the first paint is preparing references, which a copy started earlier would wait on too.
 */
export const CAROUSEL_PAINT_HEDGE_STORY_PICTURE_AFTER_MS = 0

/** Which rule set a slide's threshold: it carries a story picture, or it is an ordinary slide. */
export type PaintHedgeTrigger = 'story_picture' | 'standard'

/**
 * Whether this slide is painted WITH a story picture: its reference manifest carries a `content`
 * entry (the resolved real photo or generated picture, materialized for the painter). This is the
 * exact list the painter is handed (`referenceImageUrls` = the manifest's entries), so it is true
 * at paint time — not what the slide once asked for — and it is the same field
 * (`render_metadata.slides[].reference_manifest.entries[].role`) the slow slides were measured on.
 */
export function slideCarriesStoryPicture(manifest: Pick<CarouselReferenceManifest, 'entries'> | undefined): boolean {
  return Boolean(manifest?.entries.some((entry) => entry.role === 'content'))
}

/**
 * The painters the hedge applies to: the painted carousel's default (ENG-848 review), GPT Image 2.5
 * Flare since ENG-1138. The thresholds above were measured on GPT Image 2; Flare's median paint is
 * about half its time (28 s vs 53 s, 7 Oct 2026) and never reached the 40 s trigger in the bake-off,
 * so the hedge is the same insurance, firing less.
 */
export const CAROUSEL_PAINT_HEDGE_MODELS: ReadonlySet<CarouselAiImageModel> = new Set<CarouselAiImageModel>([DEFAULT_GPT_IMAGE_MODEL])

/** `ai_call_usage.tag` on the second paint's rows, so the extra cost is its own line. */
export const CAROUSEL_PAINT_HEDGE_USAGE_TAG = 'carousel.paint-hedge'

/** What an abandoned paint's request is aborted with — and what its meter row says. */
export const CAROUSEL_PAINT_HEDGE_ABORT_MESSAGE = 'paint abandoned: the other paint of this slide was kept (ENG-860 hedge)'

/**
 * The painter's slots: one per paint in flight, at most the paint concurrency. A worker holds one
 * for as long as it has slides; a second paint takes one only when it is free.
 */
export interface PaintSlots {
  /**
   * A worker's slot, held while it has slides. ENG-889 — it waits while all are taken (a cover's
   * second paint may hold one when slides 2..n start), so paints in flight never pass the limit; a
   * waiting worker takes the next freed slot before any second paint can.
   */
  hold(): Promise<void>
  release(): void
  tryAcquire(): boolean
  /** Resolves at the next release — a slot may be free. */
  nextRelease(): Promise<void>
}

export function createPaintSlots(limit: number): PaintSlots {
  let used = 0
  /** Workers waiting for a slot, first come first served; a freed slot passes straight to one. */
  const queued: Array<() => void> = []
  let waiting: Array<() => void> = []
  return {
    hold() {
      if (used < limit && queued.length === 0) {
        used += 1
        return Promise.resolve()
      }
      return new Promise<void>((resolve) => { queued.push(resolve) })
    },
    tryAcquire() {
      if (used >= limit || queued.length > 0) return false
      used += 1
      return true
    },
    release() {
      const next = queued.shift()
      // The slot changes hands: the count stays, and no second paint is woken for it.
      if (next) return next()
      used = Math.max(0, used - 1)
      const wake = waiting
      waiting = []
      for (const resolve of wake) resolve()
    },
    nextRelease() {
      return new Promise<void>((resolve) => { waiting.push(resolve) })
    },
  }
}

/**
 * ENG-1911 — a hard cap on provider calls in flight, whatever holds the painter slots. The slots
 * schedule who may START a paint; this bounds the calls themselves (CI, 5 Nov: under load a deck ran
 * nine — the cover's second paint still painting, its abort ignored, while all eight workers painted).
 * A call waits here only for another CALL to end, which never waits on anything, so it cannot lock;
 * a waiting call whose paint is abandoned stops waiting and throws the abort reason.
 */
export interface ProviderCallGate {
  run<T>(call: () => Promise<T>, signal?: AbortSignal): Promise<T>
  /** Calls running now (for tests and records). */
  inFlight(): number
}

export function createProviderCallGate(limit: number): ProviderCallGate {
  let running = 0
  const waiting: Array<{ go: () => void; signal?: AbortSignal }> = []
  const next = () => {
    while (running < limit && waiting.length > 0) {
      const ticket = waiting.shift()!
      if (ticket.signal?.aborted) continue
      running += 1
      ticket.go()
    }
  }
  return {
    inFlight: () => running,
    async run(call, signal) {
      if (signal?.aborted) throw signal.reason
      if (running >= limit || waiting.length > 0) {
        await new Promise<void>((resolve, reject) => {
          const ticket = { go: resolve, signal }
          waiting.push(ticket)
          signal?.addEventListener('abort', () => {
            const at = waiting.indexOf(ticket)
            if (at >= 0) {
              waiting.splice(at, 1)
              reject(signal.reason)
            }
          }, { once: true })
        })
      } else {
        running += 1
      }
      try {
        return await call()
      } finally {
        running -= 1
        next()
      }
    },
  }
}

export type HedgedAttempt = 'first' | 'hedge'
type AttemptOutcome = 'painted' | 'failed' | 'refused' | 'abandoned'

/**
 * `render_metadata.slides[].paint_hedge` — per slide, so the "measure after" (the slowest slide
 * over ~10 decks) can say how often a second paint started and which one the slide kept.
 */
export interface PaintHedgeRecord {
  /** Why the threshold below: the slide carried a story picture (at once), or not (40 s). */
  trigger: PaintHedgeTrigger
  /** The threshold this slide was held to. */
  after_ms: number
  /** A second paint of this slide started. */
  started: boolean
  /** Whose picture the slide kept; null when neither painted one it could keep. */
  winner: HedgedAttempt | null
  /** When the second paint started, in ms after the first paint's request went out. */
  started_after_ms?: number
  /** It waited this long for a free painter slot before starting (or giving up). */
  slot_wait_ms?: number
  /** Past the threshold, but no second paint: no slot came free, or the plan had too little left. */
  skipped?: 'no_free_slot' | 'no_time_left'
  /** How each paint ended, once there were two. `abandoned` = aborted because the other was kept. */
  first_outcome?: AttemptOutcome
  hedge_outcome?: AttemptOutcome
  /** The second paint's wall time, start to end (painted, failed or aborted). */
  hedge_ms?: number
  /** Why the second paint failed, when it did (it never decides the slide's failure). */
  hedge_error?: string
}

export type HedgedSlidePaint<A> =
  | { ok: true; kept: A; keptAttempt: HedgedAttempt; record: PaintHedgeRecord | null }
  | { ok: false; error: unknown; record: PaintHedgeRecord | null }

export interface HedgedPaintControl {
  /** Aborted when this paint is abandoned (the other was kept, or the slide was decided). */
  signal: AbortSignal
  /** Call when the provider request goes out (`generateGraphicImage`'s `onProviderCall`). */
  onProviderCall: () => void
}

/** A provider refusal, by class or by name (an error that crossed a realm keeps only its name). */
export function isGraphicRefusal(error: unknown): error is GraphicModerationError {
  return error instanceof GraphicModerationError || (error as { name?: string } | null)?.name === 'GraphicModerationError'
}
const isRefusal = isGraphicRefusal

/**
 * Paint one slide; if it is still painting after `hedgeAfterMs`, paint it a second time and keep
 * the first that passes. With `enabled` false it is the single paint it always was (no clock, no
 * record). Never throws: a slide that could not be painted comes back `ok: false` with the error
 * the caller would have seen from the single paint, and the record either way.
 */
export async function paintSlideWithHedge<P, A extends { check: { status: PaintCheckStatus } }>(params: {
  enabled: boolean
  /** Which rule chose `hedgeAfterMs` — recorded, never read. */
  trigger: PaintHedgeTrigger
  /** How long after the first paint's provider request the second may start; 0 = at once. */
  hedgeAfterMs: number
  slots: PaintSlots
  /** What the slide's plan has left right now; the second paint is given this, never more. */
  remainingMs: () => number
  /** Below this left, no second paint is started. */
  minHedgeMs: number
  /** One paint. `first` is the plan's own ladder; `hedge` must be the same model alone. */
  paint: (attempt: HedgedAttempt, control: HedgedPaintControl) => Promise<P>
  /** What a painted picture becomes before it can win — the caller's own gate. */
  check: (painted: P, attempt: HedgedAttempt) => Promise<A>
  now?: () => number
}): Promise<HedgedSlidePaint<A>> {
  const now = params.now ?? Date.now
  const controllers: Record<HedgedAttempt, AbortController> = { first: new AbortController(), hedge: new AbortController() }
  const record: PaintHedgeRecord = { trigger: params.trigger, after_ms: params.hedgeAfterMs, started: false, winner: null }

  let firstCallAt: number | null = null
  let markFirstCall: () => void = () => {}
  const firstCall = new Promise<true>((resolve) => {
    markFirstCall = () => {
      if (firstCallAt !== null) return
      firstCallAt = now()
      resolve(true)
    }
  })
  let firstPaintSettled = false
  let markFirstPaintDone: () => void = () => {}
  const firstPaintDone = new Promise<false>((resolve) => {
    markFirstPaintDone = () => {
      firstPaintSettled = true
      resolve(false)
    }
  })

  /** True when the second paint may start (a slot is held for it); false when it never will. */
  const hedgeGate = async (): Promise<boolean> => {
    if (!(await Promise.race([firstCall, firstPaintDone]))) return false
    const waitMs = Math.max(0, params.hedgeAfterMs - (now() - (firstCallAt ?? now())))
    // A story-picture slide (threshold 0) goes straight on to a slot: no timer to wait out.
    const fired = waitMs === 0 || await new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => resolve(true), waitMs)
      void firstPaintDone.then(() => {
        clearTimeout(timer)
        resolve(false)
      })
    })
    if (!fired) return false
    let slotWaitStartedAt: number | null = null
    for (;;) {
      // The first paint came in while this waited: a fast-enough slide never hedges.
      if (firstPaintSettled) {
        if (slotWaitStartedAt !== null) {
          record.skipped = 'no_free_slot'
          record.slot_wait_ms = now() - slotWaitStartedAt
        }
        return false
      }
      if (params.remainingMs() < params.minHedgeMs) {
        record.skipped = 'no_time_left'
        return false
      }
      if (params.slots.tryAcquire()) {
        if (slotWaitStartedAt !== null) record.slot_wait_ms = now() - slotWaitStartedAt
        return true
      }
      slotWaitStartedAt ??= now()
      await Promise.race([params.slots.nextRelease(), firstPaintDone])
    }
  }

  const outcomeOf = (attempt: HedgedAttempt, error: unknown): AttemptOutcome => {
    if (controllers[attempt].signal.aborted) return 'abandoned'
    return isRefusal(error) ? 'refused' : 'failed'
  }

  const first = async (abandoned: () => boolean): Promise<A | null> => {
    let painted: P
    try {
      painted = await params.paint('first', { signal: controllers.first.signal, onProviderCall: markFirstCall })
      record.first_outcome ??= 'painted'
    } catch (error) {
      record.first_outcome ??= outcomeOf('first', error)
      throw error
    } finally {
      markFirstPaintDone()
    }
    if (abandoned()) return null
    return params.check(painted, 'first')
  }

  let hedgeStartedAt: number | null = null
  const hedge = async (abandoned: () => boolean): Promise<A | null> => {
    if (!(await hedgeGate())) return null
    if (abandoned()) {
      params.slots.release()
      return null
    }
    const startedAt = now()
    hedgeStartedAt = startedAt
    record.started = true
    record.started_after_ms = startedAt - (firstCallAt ?? startedAt)
    try {
      let painted: P
      try {
        painted = await params.paint('hedge', { signal: controllers.hedge.signal, onProviderCall: () => {} })
        record.hedge_outcome ??= 'painted'
      } catch (error) {
        record.hedge_outcome ??= outcomeOf('hedge', error)
        throw error
      } finally {
        record.hedge_ms ??= now() - startedAt
      }
      if (abandoned()) return null
      return await params.check(painted, 'hedge')
    } catch (error) {
      // A refusal is a verdict on the slide, whichever paint heard it: the race fails the slide.
      if (isRefusal(error)) throw error
      if (record.hedge_outcome === 'failed') record.hedge_error = (error instanceof Error ? error.message : String(error)).slice(0, 300)
      // An availability failure of the second paint leaves the first paint's result to decide.
      return null
    } finally {
      params.slots.release()
    }
  }

  /** Abort a paint the slide no longer needs; its record says so from this moment. */
  const abandon = (attempt: HedgedAttempt) => {
    if (controllers[attempt].signal.aborted) return
    controllers[attempt].abort(new Error(CAROUSEL_PAINT_HEDGE_ABORT_MESSAGE))
    if (attempt === 'first') record.first_outcome ??= 'abandoned'
    if (attempt === 'hedge' && hedgeStartedAt !== null && record.hedge_outcome === undefined) {
      record.hedge_outcome = 'abandoned'
      record.hedge_ms = now() - hedgeStartedAt
    }
  }

  try {
    const { kept, settled } = await raceFirstPassingPaint<A>({
      candidates: params.enabled ? 2 : 1,
      paint: (candidate, abandoned) => (candidate === 1 ? first(abandoned) : hedge(abandoned)),
    })
    const keptCandidate = settled.find((outcome) => outcome.status === 'painted' && outcome.attempt === kept)?.candidate
    const keptAttempt: HedgedAttempt = keptCandidate === 2 ? 'hedge' : 'first'
    abandon(keptAttempt === 'first' ? 'hedge' : 'first')
    record.winner = keptAttempt
    const decided = params.enabled ? finalRecord(record) : null
    // ENG-889 — the first paint rides on the worker's own slot: when the second paint won, the
    // abandoned first is waited out (its abort lands at once) before the worker paints anything
    // else, so paints in flight never pass the slots. A second paint releases its own slot.
    await firstPaintDone
    return { ok: true, kept, keptAttempt, record: decided }
  } catch (error) {
    abandon('first')
    abandon('hedge')
    const decided = params.enabled ? finalRecord(record) : null
    await firstPaintDone
    return { ok: false, error, record: decided }
  } finally {
    // A second paint still waiting for its threshold or a slot stops waiting.
    markFirstPaintDone()
  }
}

/**
 * The record as it stood when the slide was decided — a copy, so a losing paint settling later
 * cannot change what the slide wrote. A slide that never hedged records the threshold and winner.
 */
function finalRecord(record: PaintHedgeRecord): PaintHedgeRecord {
  if (record.started || record.skipped) return { ...record }
  const { first_outcome: _first, ...rest } = record
  return rest
}
