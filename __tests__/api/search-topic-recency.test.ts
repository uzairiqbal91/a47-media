/**
 * ENG-335 R16 / AE9 — the Studio topic-search box derives its window from the typed topic itself.
 *
 * This route has no conversation and no workspace posture, so the operator's typed text is the ONLY
 * statement of time intent available. Time words bind exactly as they do in chat; a topic carrying
 * none applies no window at all, which is what keeps every evergreen search the wizard has ever run
 * behaving as it does today. Applying the chat default here would silently put a 7-day date floor on
 * "Malaysia palm oil industry history".
 */
import { describe, expect, it, vi, beforeEach } from 'vitest'

const researchTopicMock = vi.fn()

vi.mock('@/lib/ai/research-topic', () => ({
  researchTopicToArticle: (...args: unknown[]) => researchTopicMock(...args),
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: 'user-1' } } }) },
  }),
  createServiceClient: async () => ({}),
}))

vi.mock('@/lib/api/rate-limit', () => ({
  checkRateLimit: () => ({ allowed: true, retryAfterSec: 0 }),
}))

import { POST } from '@/app/api/search/topic/route'

function request(topic: string, extra: Record<string, unknown> = {}) {
  return { json: async () => ({ topic, ...extra }) } as never
}

/** The `recency` argument the route handed the research engine on its first call. */
function recencyPassed() {
  return (researchTopicMock.mock.calls[0][0] as { recency: Record<string, unknown> }).recency
}

const successResult = {
  ok: true,
  article: {
    news_id: 'news-1',
    title: 'T',
    summary: 'S',
    deep_research_article: '# T',
    sources: [],
    pinned_urls: [],
    recency: {
      requested_days: 2,
      effective_days: 2,
      widened: false,
      newest_source_date: null,
      posture: 'current_news' as const,
      forced_news: true,
    },
  },
}

beforeEach(() => {
  vi.clearAllMocks()
  researchTopicMock.mockResolvedValue(successResult)
})

describe('the Studio topic search box (R16 / AE9)', () => {
  it('applies a 48-hour window when the typed topic carries time words', async () => {
    await POST(request('latest Malaysia news'))

    expect(researchTopicMock).toHaveBeenCalledWith(expect.objectContaining({
      recency: expect.objectContaining({ requestedDays: 2, effectiveDays: 2, forcedNews: true }),
    }))
  })

  it('applies NO window to an undated topic — today’s behaviour, preserved exactly', async () => {
    await POST(request('Malaysia palm oil industry history'))

    expect(researchTopicMock).toHaveBeenCalledWith(expect.objectContaining({
      recency: expect.objectContaining({ requestedDays: null, effectiveDays: null, forcedNews: false }),
    }))
  })

  it('passes its OWN deadline, bounded by this route’s ceiling rather than the agent’s', async () => {
    const before = Date.now()
    await POST(request('latest Malaysia news'))

    const { deadlineAt } = researchTopicMock.mock.calls[0][0] as { deadlineAt: number }
    // maxDuration is 120s with a tail reserve for synthesis + persist, so the ladder gets ~60s —
    // never the agent tool's much larger budget.
    expect(deadlineAt).toBeGreaterThan(before)
    expect(deadlineAt - before).toBeLessThanOrEqual(120_000)
  })
})

/**
 * ENG-861 — the chat rule from ENG-848 (#1202) reaches this box too: a window set by the typed time
 * words stops the engine's own widening at 30 days, instead of climbing to a year of coverage.
 */
describe('ENG-861 — the Studio topic search caps a "latest" search at 30 days', () => {
  it('"latest …" → the engine may widen by itself only as far as 30 days', async () => {
    await POST(request('latest Malaysia data-centre electricity tariffs'))

    expect(recencyPassed()).toMatchObject({ requestedDays: 2, effectiveDays: 2, ladderCeilingDays: 30 })
  })

  it.each([
    ['this week', 'Malaysia palm oil exports this week'],
    ['today', "today's Malaysia palm oil news"],
    ['recent', 'recent Malaysia palm oil news'],
  ])('"%s" is capped at 30 days too', async (_word, topic) => {
    await POST(request(topic))

    expect(recencyPassed()).toMatchObject({ ladderCeilingDays: 30 })
  })

  it('no time words → unchanged: no window and no ceiling', async () => {
    await POST(request('Malaysia palm oil industry'))

    expect(recencyPassed()).toMatchObject({ requestedDays: null, effectiveDays: null, forcedNews: false, ladderCeilingDays: null })
  })

  it('an explicit "history of …" search → unchanged: no window and no ceiling', async () => {
    await POST(request('the history of the Malaysian palm oil industry'))

    expect(recencyPassed()).toMatchObject({ requestedDays: null, effectiveDays: null, ladderCeilingDays: null })
  })

  it('"latest" plus an explicit background ask → the window stays, the ceiling does not apply', async () => {
    await POST(request('the latest on palm oil tariffs, and the history behind them'))

    expect(recencyPassed()).toMatchObject({ requestedDays: 2, effectiveDays: 2, ladderCeilingDays: null })
  })

  it('accepting the offer (`search_further_back: true`) lifts the ceiling for the same topic', async () => {
    await POST(request('latest Malaysia data-centre electricity tariffs', { search_further_back: true }))

    expect(recencyPassed()).toMatchObject({ requestedDays: 2, ladderCeilingDays: null })
  })

  it('nothing within 30 days → a plain "nothing in the last 30 days" message and an offer to search further back', async () => {
    researchTopicMock.mockResolvedValue({
      ok: false,
      reason: 'no_survivors',
      // The engine's text is written for the agent — the route must not show it to a person.
      error: 'I searched going back 30 days … ask them IN YOUR REPLY (not with ask_operator) whether they want you to look further back',
      status: 422,
      cappedWindow: { days: 30, newestSourceDate: '2026-07-07T09:30:00.000Z' },
    })

    const res = await POST(request('latest Malaysia data-centre electricity tariffs'))
    const body = await res.json()

    expect(res.status).toBe(422)
    expect(body.error).toContain('Nothing reliable found on this topic in the last 30 days')
    expect(body.error).toContain('The newest coverage anywhere is dated 2026-07-07.') // a date, not a raw timestamp
    expect(body.error).toContain('Search further back')
    expect(body.error).not.toContain('ask_operator')
    expect(body.error).not.toContain('IN YOUR REPLY')
    expect(body).toMatchObject({ reason: 'no_survivors', nothing_within_days: 30, can_search_further_back: true })
  })

  it('an uncapped "no sources" result is passed through exactly as before (no offer fields)', async () => {
    const failure = { ok: false, reason: 'no_survivors', error: 'engine text', status: 422 }
    researchTopicMock.mockResolvedValue(failure)

    const res = await POST(request('Malaysia palm oil industry'))

    expect(res.status).toBe(422)
    expect(await res.json()).toEqual({ error: 'engine text', reason: 'no_survivors' })
  })
})
