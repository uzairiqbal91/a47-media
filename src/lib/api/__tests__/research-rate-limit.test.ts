import { describe, it, expect, beforeEach, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { checkRateLimit, __resetRateLimitForTests } from '@/lib/api/rate-limit'
import {
  RESEARCH_TOPIC_CALLS_PER_MINUTE,
  RESEARCH_TOPIC_WINDOW_MS,
  checkResearchTopicRateLimit,
  researchTopicRateLimitKey,
} from '@/lib/ai/research-rate-limit'

// For the wiring test below: the route auth + the (expensive, fetch-fanning) engine are stubbed so
// only the REAL rate limiter gates the calls.
vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn(), createServiceClient: vi.fn() }))
vi.mock('@/lib/ai/research-topic', () => ({ researchTopicToArticle: vi.fn() }))

import { createClient, createServiceClient } from '@/lib/supabase/server'
import { researchTopicToArticle } from '@/lib/ai/research-topic'
import { POST as topicPost } from '@/app/api/search/topic/route'

/**
 * U12 / R24 — the research fan-out cap. Every entry point (the wizard route, the inline agent
 * `research_topic` executor and the durable handler live chat runs) calls
 * `checkResearchTopicRateLimit(userId)` BEFORE any outbound fetch. These tests pin the shared
 * contract all callers depend on: a per-user window that refuses the 6th call, keyed so one user's
 * spend never blocks another, and a refused call that carries a Retry-After hint. The wiring is a
 * thin `if (!allowed) return 429/error` around this — asserting the primitive here proves every
 * caller refuses before spending the fan-out.
 *
 * ENG-573 — the number, the window and the key are READ from `research-rate-limit.ts`, not retyped:
 * a test on its own copy of `5` keeps passing after a caller drifts.
 */
describe('research fan-out rate limit (U12/R24)', () => {
  const KEY = researchTopicRateLimitKey
  const MAX = RESEARCH_TOPIC_CALLS_PER_MINUTE
  const WINDOW = RESEARCH_TOPIC_WINDOW_MS

  beforeEach(() => __resetRateLimitForTests())

  it('the shared helper and a raw call on the shared key are one budget', () => {
    for (let i = 0; i < MAX; i++) expect(checkResearchTopicRateLimit('u0').allowed).toBe(true)
    // The same key, hit directly with the same number and window, sees the budget already spent.
    expect(checkRateLimit(KEY('u0'), MAX, WINDOW).allowed).toBe(false)
    expect(checkResearchTopicRateLimit('u0').allowed).toBe(false)
  })

  it('allows up to the limit then refuses the next call for the same user', () => {
    for (let i = 0; i < MAX; i++) {
      expect(checkRateLimit(KEY('u1'), MAX, WINDOW).allowed).toBe(true)
    }
    const blocked = checkRateLimit(KEY('u1'), MAX, WINDOW)
    expect(blocked.allowed).toBe(false)
    expect(blocked.retryAfterSec).toBeGreaterThanOrEqual(1)
  })

  it('is keyed per user — one user hitting the cap does not block another', () => {
    for (let i = 0; i < MAX; i++) checkRateLimit(KEY('u1'), MAX, WINDOW)
    expect(checkRateLimit(KEY('u1'), MAX, WINDOW).allowed).toBe(false)
    // A different user starts with a fresh window.
    expect(checkRateLimit(KEY('u2'), MAX, WINDOW).allowed).toBe(true)
  })

  it('caps the two entry points together — the same key bounds wizard + agent fan-out as one budget', () => {
    // The wizard route and the agent executor use the identical key, so spend is shared, not per-route.
    for (let i = 0; i < MAX; i++) checkRateLimit(KEY('u3'), MAX, WINDOW) // e.g. wizard calls
    // The next call — from EITHER entry point — is refused, because they share the per-user budget.
    expect(checkRateLimit(KEY('u3'), MAX, WINDOW).allowed).toBe(false)
  })
})

describe('research fan-out rate limit — WIRING at the wizard route', () => {
  beforeEach(() => {
    __resetRateLimitForTests()
    vi.clearAllMocks()
    const getUser = vi.fn().mockResolvedValue({ data: { user: { id: 'wire-user' } } })
    vi.mocked(createClient).mockResolvedValue({ auth: { getUser } } as never)
    vi.mocked(createServiceClient).mockResolvedValue({} as never)
    vi.mocked(researchTopicToArticle).mockResolvedValue({
      ok: true,
      article: { news_id: 'n', title: 't', summary: 's', deep_research_article: 'a'.repeat(120), sources: [], pinned_urls: [] },
    } as never)
  })

  const req = () =>
    new NextRequest('http://localhost/api/search/topic', {
      method: 'POST',
      body: JSON.stringify({ topic: 'a research topic' }),
    })

  it(`allows ${RESEARCH_TOPIC_CALLS_PER_MINUTE} then 429s the next, and does NOT reach researchTopicToArticle on the refused request`, async () => {
    // Proves the route actually WIRES the limit BEFORE the engine — not just that the primitive
    // works. A regression that drops the route's rate-limit call (or moves it after the fetch fan-out)
    // makes the refused call a 200 that spent the fan-out, and this fails.
    for (let i = 0; i < RESEARCH_TOPIC_CALLS_PER_MINUTE; i++) {
      const res = await topicPost(req())
      expect(res.status).toBe(200)
    }
    expect(researchTopicToArticle).toHaveBeenCalledTimes(RESEARCH_TOPIC_CALLS_PER_MINUTE)

    const blocked = await topicPost(req())
    expect(blocked.status).toBe(429)
    expect(blocked.headers.get('Retry-After')).toBeTruthy()
    // The refused request never reached the expensive, fetch-fanning engine.
    expect(researchTopicToArticle).toHaveBeenCalledTimes(RESEARCH_TOPIC_CALLS_PER_MINUTE)
  })
})

// ── Review round: the wizard route speaks to a HUMAN ─────────────────────────────────────────────

/**
 * ENG-176 added a `url_in_topic` refusal whose message is written for the MODEL: it names the
 * `source_urls` tool argument and forbids inventing a search. This route is the wizard's thin HTTP
 * wrapper and renders `result.error` straight to a person — who has no `source_urls` to send and no
 * idea what one is. Passing it through verbatim turned "paste a link in the topic box" from a bad
 * search into an incomprehensible 400.
 */
describe('ENG-176 — url_in_topic is translated for the wizard, not passed through', () => {
  beforeEach(() => {
    __resetRateLimitForTests()
    vi.clearAllMocks()
    const getUser = vi.fn().mockResolvedValue({ data: { user: { id: 'msg-user' } } })
    vi.mocked(createClient).mockResolvedValue({ auth: { getUser } } as never)
    vi.mocked(createServiceClient).mockResolvedValue({} as never)
  })

  const post = (topic: string) =>
    topicPost(
      new NextRequest('http://localhost/api/search/topic', {
        method: 'POST',
        body: JSON.stringify({ topic }),
      }),
    )

  it('replaces the model-facing text and never mentions the tool argument', async () => {
    vi.mocked(researchTopicToArticle).mockResolvedValue({
      ok: false,
      reason: 'url_in_topic',
      error: 'The topic argument carried a URL (https://news.example/a). Pass it in `source_urls` …',
      status: 400,
    } as never)

    const res = await post('https://news.example/a')
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.reason).toBe('url_in_topic')
    expect(body.error).not.toMatch(/source_urls/)
    // It still tells the person what to do instead.
    expect(body.error).toMatch(/workspace chat/i)
  })

  it('every other refusal reason is still surfaced verbatim', async () => {
    vi.mocked(researchTopicToArticle).mockResolvedValue({
      ok: false,
      reason: 'no_survivors',
      error: "We couldn't verify reliable sources for this topic. Try a more specific description.",
      status: 422,
    } as never)

    const res = await post('a research topic')
    const body = await res.json()
    expect(body.error).toBe(
      "We couldn't verify reliable sources for this topic. Try a more specific description.",
    )
  })
})
