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

// PR #1247 round 3 — the guard's ONE read (this request's own words), mocked where both producers reach it.
const operatorWords = (over: Record<string, unknown> = {}) => ({
  brief: null, context: null, plannedHeadline: null, message: '', requestMessages: [] as string[], earlierMessages: [],
  requestAnswers: [] as string[], conversationAnswers: [], readFailed: false, ...over,
})
const requestWordsMock = vi.hoisted(() => vi.fn())
vi.mock('@/lib/content/operator-brief', async (orig) => ({
  ...(await orig<typeof import('@/lib/content/operator-brief')>()),
  loadOperatorRequestWords: requestWordsMock,
}))
vi.mock('@/lib/agent/execution-profile', async (orig) => ({
  ...(await orig<typeof import('@/lib/agent/execution-profile')>()),
  assertWorkspaceExecutionTask: vi.fn(async () => {}),
}))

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
const TASK_ID = '20000000-0000-4000-8000-000000000002'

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

function runResearch(
  userId: string,
  args: Record<string, unknown>,
  urls = createTurnUrlState(''),
  options: { conversationId?: string | null; research?: ReturnType<typeof createTurnResearchState> } = {},
) {
  return executeAgentTool(
    'research_topic',
    args,
    WS,
    userId,
    {} as unknown as SupabaseClient,
    options.conversationId ?? null,
    { research: options.research ?? createTurnResearchState(), urls, agentTaskId: TASK_ID },
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  __resetRateLimitForTests()
  researchTopicMock.mockResolvedValue(OK_ARTICLE)
  requestWordsMock.mockResolvedValue(operatorWords({ message: 'Top Glove results and its founding history' }))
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

describe('ENG-890 follow-up — background_topics on the inline executor', () => {
  it('reach the engine as backgroundTopics; absent, nothing is added', async () => {
    await runResearch('user-bg', { topic: 'Top Glove latest results', background_topics: ['Top Glove founding history'] })
    expect(researchTopicMock).toHaveBeenCalledWith(expect.objectContaining({ backgroundTopics: ['Top Glove founding history'] }))

    researchTopicMock.mockClear()
    await runResearch('user-bg-2', { topic: 'Top Glove latest results' })
    expect(researchTopicMock.mock.calls[0][0]).not.toHaveProperty('backgroundTopics')
  })

  it('PR #1247 round 2, finding 2 — a part the operator never asked for is dropped; a failed read is retried', async () => {
    requestWordsMock.mockResolvedValueOnce(operatorWords({ message: 'Top Glove latest quarterly results' }))
    const dropped = await runResearch('user-bg-3', { topic: 'Top Glove latest results', background_topics: ['Company background'] })
    expect(researchTopicMock.mock.calls.at(-1)![0]).not.toHaveProperty('backgroundTopics')
    // Round 3, finding 4 — and the result says so, so the agent never claims it.
    expect((dropped as { data: Record<string, unknown> }).data.background_not_researched).toMatchObject({
      parts: [{ part: 'Company background', reason: 'not_asked' }],
    })
    expect(String((dropped as { data: { background_not_researched: { note: string } } }).data.background_not_researched.note))
      .toContain('Do not say the piece covers them')

    researchTopicMock.mockClear()
    requestWordsMock.mockResolvedValueOnce(operatorWords({ readFailed: true }))
    const refused = await runResearch('user-bg-4', { topic: 'Top Glove latest results', background_topics: ['Top Glove founding history'] })
    expect(refused).toMatchObject({ success: false })
    expect(researchTopicMock).not.toHaveBeenCalled()
  })
})

describe('PR #1247 round 3 — the inline executor matches the durable one', () => {
  it('finding 5 — the conversation reaches the guard: "origin story" last turn, "yes go ahead" now, keeps the part', async () => {
    requestWordsMock.mockImplementation(async (_client: unknown, input: { conversationId?: string | null }) => operatorWords({
      message: 'yes go ahead',
      // Only a read scoped to the conversation sees the earlier turn of this request.
      requestMessages: input.conversationId === 'conv-1' ? ['Top Glove carousel: its origin story and its outlook'] : [],
    }))
    const res = await runResearch('user-conv', {
      topic: 'Top Glove latest results and outlook',
      background_topics: ['Top Glove founding history and origin story'],
    }, createTurnUrlState(''), { conversationId: 'conv-1' })
    expect(requestWordsMock).toHaveBeenCalledWith(expect.anything(), { taskId: TASK_ID, workspaceId: WS, conversationId: 'conv-1' })
    expect(researchTopicMock).toHaveBeenCalledWith(expect.objectContaining({ backgroundTopics: ['Top Glove founding history and origin story'] }))
    expect((res as { data: Record<string, unknown> }).data).not.toHaveProperty('background_not_researched')
  })

  it('finding 4 — parts the engine could not research are listed beside the guard\'s', async () => {
    researchTopicMock.mockResolvedValueOnce({
      ...OK_ARTICLE,
      article: { ...OK_ARTICLE.article, background_not_researched: [{ part: 'Top Glove founding history', reason: 'out_of_time' }] },
    })
    const res = await runResearch('user-engine', { topic: 'Top Glove latest results', background_topics: ['Top Glove founding history'] })
    expect((res as { data: Record<string, unknown> }).data.background_not_researched).toMatchObject({
      parts: [{ part: 'Top Glove founding history', reason: 'out_of_time' }],
    })
  })

  it('finding 14 — a second research this turn says it replaces the first; the first says nothing', async () => {
    const research = createTurnResearchState()
    const first = await runResearch('user-kd8', { topic: 'Top Glove founding history' }, createTurnUrlState(''), { research })
    expect((first as { data: Record<string, unknown> }).data).not.toHaveProperty('replaced_research')
    researchTopicMock.mockResolvedValueOnce({ ...OK_ARTICLE, article: { ...OK_ARTICLE.article, news_id: 'news-second' } })
    const second = await runResearch('user-kd8', { topic: 'Top Glove latest results' }, createTurnUrlState(''), { research })
    const replaced = (second as { data: { replaced_research?: { note: string } } }).data.replaced_research
    // The test client has no `news` table, so the title read fails soft; the note still stands.
    expect(replaced?.note).toBe('This replaces the article researched earlier this turn ("untitled"); a piece is built from ONE article, so the earlier research is not in anything generated next. Never tell the operator it is.')
    expect(research.articleId).toBe('news-second')
  })
})

describe('ENG-1218 — "from this video only, no web search" on the inline executor', () => {
  const VIDEO = 'https://x.com/a16z/status/2108287764303372392'
  const MESSAGE = `Write a short LinkedIn text post (no images) from this video only, no web search: ${VIDEO}`
  const args = {
    topic: 'a16z video on crypto',
    source_urls: [VIDEO],
    from_library_article_id: 'x.com/a16z/status/2108287764303372392:video-only',
    widen_search: 'all',
  }

  it('the staging call reaches the engine with the pasted-only rule', async () => {
    requestWordsMock.mockResolvedValue(operatorWords({ message: MESSAGE }))
    await runResearch('user-1218-a', args, createTurnUrlState(MESSAGE))
    expect(researchTopicMock).toHaveBeenCalledWith(expect.objectContaining({ sourceUrls: [VIDEO], pastedSourcesOnly: true }))
  })

  it('review round 1 — the model left the link out of source_urls: refused, nothing searched', async () => {
    requestWordsMock.mockResolvedValue(operatorWords({ message: MESSAGE }))
    const refused = await runResearch('user-1218-d', { topic: 'a16z video on crypto' }, createTurnUrlState(MESSAGE))
    expect(refused).toMatchObject({ success: false })
    expect(String((refused as { error: string }).error)).toContain('Call research_topic again with their link in source_urls')
    expect(researchTopicMock).not.toHaveBeenCalled()
  })

  it('without those words nothing changes; a failed read is retried and researches nothing', async () => {
    requestWordsMock.mockResolvedValueOnce(operatorWords({ message: `A LinkedIn post from this video: ${VIDEO}` }))
    await runResearch('user-1218-b', args, createTurnUrlState(MESSAGE))
    expect(researchTopicMock.mock.calls[0][0]).not.toHaveProperty('pastedSourcesOnly')

    researchTopicMock.mockClear()
    requestWordsMock.mockResolvedValueOnce(operatorWords({ readFailed: true }))
    const refused = await runResearch('user-1218-c', args, createTurnUrlState(MESSAGE))
    expect(refused).toMatchObject({ success: false })
    expect(researchTopicMock).not.toHaveBeenCalled()
  })
})
