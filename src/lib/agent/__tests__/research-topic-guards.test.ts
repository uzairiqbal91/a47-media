/**
 * ENG-573, inline half — `research_topic`'s two pre-fetch guards, now one shared helper, still hold
 * on the direct executor after the extraction.
 *
 * The durable half (the handler live chat runs) is in
 * `effects/handlers/__tests__/content-research-guards.test.ts`. This file drives the REAL in-memory
 * rate limiter rather than the always-allow mock the outcome suite uses, because that mock is how the
 * inline guard could look tested while production ran unthrottled.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

vi.mock('@/lib/workspace/resolve-workspace-actor', async (orig) => {
  const actual = await orig<typeof import('@/lib/workspace/resolve-workspace-actor')>()
  return { ...actual, resolveWorkspaceActor: vi.fn() }
})
vi.mock('@/lib/agent/tool-policy', async (orig) => {
  const actual = await orig<typeof import('@/lib/agent/tool-policy')>()
  return { ...actual, assertToolEnabled: vi.fn(async () => {}) }
})

const researchTopicMock = vi.fn()
vi.mock('@/lib/ai/research-topic', async (orig) => ({
  ...(await orig<typeof import('@/lib/ai/research-topic')>()),
  researchTopicToArticle: (...a: unknown[]) => researchTopicMock(...a),
}))

import {
  createTurnResearchState,
  createTurnUrlState,
  executeAgentTool,
  markTurnUrl,
  releaseAskedUrls,
  researchTopicRefusal,
  trackedUrlState,
} from '@/lib/agent/agent-tools'
import { RESEARCH_TOPIC_CALLS_PER_MINUTE } from '@/lib/ai/research-rate-limit'
import { __resetRateLimitForTests } from '@/lib/api/rate-limit'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'

const WS = '11111111-1111-1111-1111-111111111111'
const ARTICLE_ID = 'news-abc'
const ASKED_URL = 'https://www.instagram.com/reel/C0ambiguous/'

const OK_ARTICLE = {
  ok: true,
  article: {
    news_id: ARTICLE_ID,
    title: 'T',
    summary: 'S',
    sources: [{ url: 'https://reuters.com/world/story', title: 'Story', source_name: 'Reuters' }],
    pinned_urls: [],
    recency: { requested_days: 7, effective_days: 7, widened: false, newest_source_date: null, posture: 'current_news' as const, forced_news: false },
    source_quality: { dropped_count: 0, reasons: [] as const, refill_ran: false, refill_skipped_no_budget: false, final_searched_count: 1 },
    search_fill_target: 5,
  },
}

function runResearch(userId: string, args: Record<string, unknown>, urls = createTurnUrlState('')) {
  return executeAgentTool(
    'research_topic',
    args,
    WS,
    userId,
    {} as unknown as SupabaseClient,
    null,
    { research: createTurnResearchState(), urls },
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  __resetRateLimitForTests()
  researchTopicMock.mockResolvedValue(OK_ARTICLE)
  ;(resolveWorkspaceActor as ReturnType<typeof vi.fn>).mockImplementation(async (_ws: string, userId: string) => ({
    ok: true,
    workspaceId: WS,
    userId,
    isStaff: false,
    workspace: { id: WS, content_language: 'en' },
  }))
})

describe('researchTopicRefusal — the shared helper', () => {
  it('returns null when nothing blocks the call', async () => {
    await expect(researchTopicRefusal({ sourceUrls: [], userId: 'helper-1', urls: createTurnUrlState('') })).resolves.toBeNull()
  })

  it('refuses an asked URL before the rate limit is consulted', async () => {
    const urls = createTurnUrlState(`look at ${ASKED_URL}`)
    markTurnUrl(urls, ASKED_URL, 'asked')
    expect(trackedUrlState(urls, ASKED_URL)).toBe('asked')
    const limiter = vi.fn(() => ({ allowed: true, retryAfterSec: 0 }))

    const refusal = await researchTopicRefusal({ sourceUrls: [ASKED_URL], userId: 'helper-2', urls, limiter })

    expect(refusal).toMatch(/^Ask the operator first/)
    expect(refusal).toContain(ASKED_URL)
    // The counter was never consulted, so the refused pin spent no slot.
    expect(limiter).not.toHaveBeenCalled()
  })

  it('refuses the call after the per-minute budget, naming the wait', async () => {
    for (let i = 0; i < RESEARCH_TOPIC_CALLS_PER_MINUTE; i += 1) {
      await expect(researchTopicRefusal({ sourceUrls: [], userId: 'helper-3', urls: null })).resolves.toBeNull()
    }
    await expect(researchTopicRefusal({ sourceUrls: [], userId: 'helper-3', urls: null }))
      .resolves.toMatch(/Research is rate-limited right now — wait about \d+s/)
  })

  it('honours an injected counter — the durable handler passes the database-backed one', async () => {
    const refused = vi.fn(async () => ({ allowed: false, retryAfterSec: 37 }))
    await expect(researchTopicRefusal({ sourceUrls: [], userId: 'helper-6', urls: null, limiter: refused }))
      .resolves.toBe('Research is rate-limited right now — wait about 37s before researching another topic.')
    expect(refused).toHaveBeenCalledTimes(1)

    const allowed = vi.fn(async () => ({ allowed: true, retryAfterSec: 0 }))
    await expect(researchTopicRefusal({ sourceUrls: [], userId: 'helper-6', urls: null, limiter: allowed }))
      .resolves.toBeNull()
  })

  it('applies neither guard to an unattended turn — no operator to wait for, and no one to ask', async () => {
    const limiter = vi.fn(() => ({ allowed: false, retryAfterSec: 60 }))
    for (let i = 0; i < RESEARCH_TOPIC_CALLS_PER_MINUTE + 3; i += 1) {
      await expect(researchTopicRefusal({ sourceUrls: [], userId: 'helper-4', urls: null, unattended: true, limiter })).resolves.toBeNull()
    }
    expect(limiter).not.toHaveBeenCalled()
    // An automation instruction with a link plus "same style" classifies as `asked` on its own
    // (the headless directive supplies the "source"/"article" cue). `ask_operator` is refused for
    // that run, so a refusal here would never be released: zero drafts, every run.
    const urls = createTurnUrlState(`look at ${ASKED_URL}`)
    markTurnUrl(urls, ASKED_URL, 'asked')
    await expect(researchTopicRefusal({ sourceUrls: [ASKED_URL], userId: 'helper-4', urls, unattended: true })).resolves.toBeNull()
    // The same link on an attended turn is still refused.
    await expect(researchTopicRefusal({ sourceUrls: [ASKED_URL], userId: 'helper-4b', urls }))
      .resolves.toMatch(/^Ask the operator first/)
  })
})

describe('releaseAskedUrls — the operator has answered (ENG-573 / ENG-478)', () => {
  it('moves every asked link back to unresolved and leaves the others alone', async () => {
    const readUrl = 'https://reuters.com/world/settled'
    const urls = createTurnUrlState(`${ASKED_URL} and ${readUrl}`)
    markTurnUrl(urls, ASKED_URL, 'asked')
    markTurnUrl(urls, readUrl, 'read')

    expect(releaseAskedUrls(urls)).toBe(1)

    expect(trackedUrlState(urls, ASKED_URL)).toBe('unresolved')
    expect(trackedUrlState(urls, readUrl)).toBe('read')
    // …and the research the operator just approved is no longer refused.
    await expect(researchTopicRefusal({ sourceUrls: [ASKED_URL], userId: 'helper-5', urls })).resolves.toBeNull()
  })

  it('is a no-op on a turn with nothing asked, and on no state at all', () => {
    const urls = createTurnUrlState('no links here')
    expect(releaseAskedUrls(urls)).toBe(0)
    expect(releaseAskedUrls(null)).toBe(0)
  })
})

describe('inline research_topic — still refuses through the shared helper (ENG-573)', () => {
  it('refuses an asked URL and fetches nothing', async () => {
    const urls = createTurnUrlState(`is this a source or a look? ${ASKED_URL}`)
    markTurnUrl(urls, ASKED_URL, 'asked')

    const res = await runResearch('inline-asked', { topic: 'ambiguous reel', source_urls: [ASKED_URL] }, urls)

    expect(res.success).toBe(false)
    expect((res as { error: string }).error).toMatch(/Ask the operator first/)
    expect(researchTopicMock).not.toHaveBeenCalled()
    expect(trackedUrlState(urls, ASKED_URL)).toBe('asked')
  })

  it(`refuses the call after ${RESEARCH_TOPIC_CALLS_PER_MINUTE} in a minute and fetches nothing more`, async () => {
    for (let i = 0; i < RESEARCH_TOPIC_CALLS_PER_MINUTE; i += 1) {
      const res = await runResearch('inline-rate', { topic: 'lim guan eng graft trial' })
      expect(res.success).toBe(true)
    }

    const refused = await runResearch('inline-rate', { topic: 'lim guan eng graft trial' })

    expect(refused.success).toBe(false)
    expect((refused as { error: string }).error).toMatch(/rate-limited/)
    expect(researchTopicMock).toHaveBeenCalledTimes(RESEARCH_TOPIC_CALLS_PER_MINUTE)
  })
})
