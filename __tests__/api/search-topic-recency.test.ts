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

function request(topic: string) {
  return { json: async () => ({ topic }) } as never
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
