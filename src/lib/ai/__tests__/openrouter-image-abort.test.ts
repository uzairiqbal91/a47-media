/**
 * ENG-860 — the carousel's slow-slide hedge paints a slide twice and aborts the loser. Both paints
 * must be metered in `ai_call_usage`: the kept one as an ordinary row (with OpenRouter's cost),
 * the abandoned one as an error row that says it was abandoned — never retried, never silent.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { callOpenRouterImageGen, GPT_IMAGE_2_OPENROUTER_MODEL } from '@/lib/ai/openrouter'
import { onAiUsage, type AiUsageEvent } from '@/lib/ai/usage-meter'
import {
  CAROUSEL_PAINT_HEDGE_ABORT_MESSAGE,
  CAROUSEL_PAINT_HEDGE_STORY_PICTURE_AFTER_MS,
  CAROUSEL_PAINT_HEDGE_USAGE_TAG,
  createPaintSlots,
  paintSlideWithHedge,
} from '@/lib/content/carousel-paint-hedge'

let events: AiUsageEvent[]
let stopListening: () => void

beforeEach(() => {
  process.env.OPENROUTER_API_KEY = 'test-key'
  events = []
  stopListening = onAiUsage((event) => events.push(event))
})

afterEach(() => {
  stopListening()
  vi.unstubAllGlobals()
  delete process.env.OPENROUTER_API_KEY
})

describe('an abandoned GPT Image paint (ENG-860)', () => {
  it('is aborted in flight, metered once as an error that names the abandonment, and never retried', async () => {
    const fetchMock = vi.fn((_url: unknown, init?: RequestInit) => new Promise<Response>((_, reject) => {
      init?.signal?.addEventListener('abort', () => reject(init.signal!.reason))
    }))
    vi.stubGlobal('fetch', fetchMock)
    const controller = new AbortController()

    const painting = callOpenRouterImageGen('paint slide 3', {
      model: GPT_IMAGE_2_OPENROUTER_MODEL,
      // Two attempts allowed — an abandoned paint still must not take the second.
      maxRetries: 2,
      tag: CAROUSEL_PAINT_HEDGE_USAGE_TAG,
      signal: controller.signal,
    })
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    controller.abort(new Error(CAROUSEL_PAINT_HEDGE_ABORT_MESSAGE))

    await expect(painting).rejects.toThrow(CAROUSEL_PAINT_HEDGE_ABORT_MESSAGE)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({
      label: 'image',
      tag: CAROUSEL_PAINT_HEDGE_USAGE_TAG,
      requestedModel: 'openai/gpt-image-2',
      status: 'error',
      attempt: 1,
      errorMessage: CAROUSEL_PAINT_HEDGE_ABORT_MESSAGE,
    })
  })

  it('the kept paint is metered as usual, with its cost', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({
      data: [{ b64_json: 'QUJD', media_type: 'image/png' }],
      usage: { cost: 0.071 },
    })))
    const controller = new AbortController()

    await callOpenRouterImageGen('paint slide 3', {
      model: GPT_IMAGE_2_OPENROUTER_MODEL,
      maxRetries: 1,
      tag: CAROUSEL_PAINT_HEDGE_USAGE_TAG,
      signal: controller.signal,
    })

    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({ status: 'ok', tag: CAROUSEL_PAINT_HEDGE_USAGE_TAG, costUsd: 0.071 })
  })

  it('abandoned before it went out: nothing is sent, so nothing is metered', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const controller = new AbortController()
    controller.abort(new Error(CAROUSEL_PAINT_HEDGE_ABORT_MESSAGE))

    await expect(callOpenRouterImageGen('paint slide 3', {
      model: GPT_IMAGE_2_OPENROUTER_MODEL,
      maxRetries: 1,
      signal: controller.signal,
    })).rejects.toThrow(CAROUSEL_PAINT_HEDGE_ABORT_MESSAGE)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(events).toHaveLength(0)
  })

  it('a timeout is still a timeout, retried as before, when the caller has not abandoned it', async () => {
    let calls = 0
    vi.stubGlobal('fetch', vi.fn(async () => {
      calls += 1
      if (calls === 1) throw new DOMException('The operation was aborted due to timeout', 'TimeoutError')
      return Response.json({ data: [{ b64_json: 'QUJD', media_type: 'image/png' }], usage: { cost: 0.07 } })
    }))
    const controller = new AbortController()

    const result = await callOpenRouterImageGen('paint slide 3', {
      model: GPT_IMAGE_2_OPENROUTER_MODEL,
      maxRetries: 2,
      signal: controller.signal,
    })
    expect(result.base64Data).toBe('QUJD')
    expect(events.map((event) => event.status)).toEqual(['error', 'ok'])
  })
})

describe('both paints of a story-picture slide are metered (ENG-860)', () => {
  it('the copy starts at once; the kept copy is an ok row under carousel.paint-hedge with its cost, the abandoned original an error row', async () => {
    let requests = 0
    vi.stubGlobal('fetch', vi.fn((_url: unknown, init?: RequestInit) => {
      requests += 1
      // The original request is one of the slow ones; the copy answers.
      if (requests === 1) {
        return new Promise<Response>((_, reject) => {
          init?.signal?.addEventListener('abort', () => reject(init.signal!.reason))
        })
      }
      return Promise.resolve(Response.json({ data: [{ b64_json: 'QUJD', media_type: 'image/png' }], usage: { cost: 0.07 } }))
    }))

    const result = await paintSlideWithHedge({
      enabled: true,
      trigger: 'story_picture',
      hedgeAfterMs: CAROUSEL_PAINT_HEDGE_STORY_PICTURE_AFTER_MS,
      slots: createPaintSlots(8),
      remainingMs: () => 180_000,
      minHedgeMs: 20_000,
      paint: async (attempt, control) => {
        control.onProviderCall()
        return callOpenRouterImageGen('paint slide 2 with its story picture', {
          model: GPT_IMAGE_2_OPENROUTER_MODEL,
          maxRetries: 1,
          ...(attempt === 'hedge' ? { tag: CAROUSEL_PAINT_HEDGE_USAGE_TAG } : {}),
          signal: control.signal,
        })
      },
      check: async (image) => ({ image, check: { status: 'match' as const } }),
    })

    expect(result).toMatchObject({ ok: true, keptAttempt: 'hedge', record: { trigger: 'story_picture', started: true, winner: 'hedge' } })
    await vi.waitFor(() => expect(events).toHaveLength(2))
    const byTag = (tag: string | null) => events.find((event) => (event.tag ?? null) === tag)
    expect(byTag(CAROUSEL_PAINT_HEDGE_USAGE_TAG)).toMatchObject({ status: 'ok', requestedModel: 'openai/gpt-image-2', costUsd: 0.07 })
    expect(byTag(null)).toMatchObject({ status: 'error', requestedModel: 'openai/gpt-image-2', errorMessage: CAROUSEL_PAINT_HEDGE_ABORT_MESSAGE })
  })
})
