/**
 * ENG-775 — `read_social_post`: the free read for "what does this tweet say?".
 *
 * The bug it closes is a MAP bug, not a fetch bug: the X adapter worked, but nothing the model read
 * named it, so the question went to read_image_url and the model concluded X was unreadable. These
 * tests pin the three properties that matter: no charge and no vendor model on any path; a named
 * refusal for every link it cannot read (with the right tool in the sentence); and the post's own
 * text back, marked as context rather than a source.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.hoisted(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://projectref.supabase.co'
})

const fetchMock = vi.fn()
/** ENG-843 — the options each thread lookup was given, so the ledger sink can be asserted. */
const threadCalls = vi.hoisted(() => [] as Array<Record<string, unknown> | undefined>)
vi.mock('@/lib/ai/x-post', async (orig) => {
  const actual = await orig<typeof import('@/lib/ai/x-post')>()
  return {
    ...actual,
    fetchXPost: (...a: unknown[]) => fetchMock(...a),
    // ENG-776 — the thread lookup is a second network call; this suite pins the single-post read.
    fetchXThread: async (post: { text: string; createdAt: string | null; outboundLinks: string[]; statusUrl: string }, opts?: Record<string, unknown>) => {
      threadCalls.push(opts)
      return {
        tweets: [{ id: actual.xStatusId(post.statusUrl) ?? '', text: post.text, createdAt: post.createdAt, outboundLinks: post.outboundLinks }],
        truncated: false,
        dropped: 0,
        lookup: 'ok' as const,
      }
    },
  }
})
const threadsMock = vi.fn()
vi.mock('@/lib/ai/threads-post', async (orig) => {
  const actual = await orig<typeof import('@/lib/ai/threads-post')>()
  return { ...actual, fetchThreadsPost: (...a: unknown[]) => threadsMock(...a) }
})
vi.mock('@/lib/workspace/resolve-workspace-actor', async (orig) => {
  const actual = await orig<typeof import('@/lib/workspace/resolve-workspace-actor')>()
  return { ...actual, resolveWorkspaceActor: vi.fn() }
})
vi.mock('@/lib/agent/tool-policy', async (orig) => {
  const actual = await orig<typeof import('@/lib/agent/tool-policy')>()
  return { ...actual, assertToolEnabled: vi.fn(async () => {}) }
})

import { executeAgentTool, AGENT_TOOL_DEFINITIONS } from '@/lib/agent/agent-tools'
import { executeReadSocialPost } from '@/lib/agent/read-social-post'
import { resolveEnabledTools } from '@/lib/agent/tool-policy'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import { AGENT_TOOL_REGISTRY } from '@/lib/agent/tool-registry'
import type { SupabaseClient } from '@supabase/supabase-js'

const WS = '11111111-1111-1111-1111-111111111111'
const USER = 'user-1'
const TWEET = 'https://x.com/NASA/status/2100588142734590227'
const POST = {
  text: 'Greetings from astronaut camp! Meet the 2026 candidates https://t.co/abc',
  authorName: 'NASA',
  authorHandle: 'NASA',
  createdAt: '2026-09-20T12:00:00.000Z',
  outboundLinks: ['https://www.nasa.gov/humans-in-space/summer-training'],
  statusUrl: TWEET,
}

let rpcLog: string[]
const client = {
  rpc: async (fn: string) => { rpcLog.push(fn); return { data: null, error: null } },
} as unknown as SupabaseClient

beforeEach(() => {
  vi.clearAllMocks()
  threadCalls.length = 0
  rpcLog = []
  fetchMock.mockResolvedValue({ ok: true, post: POST })
  vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: true, client, actorUserId: USER, workspaceId: WS, via: 'owner' } as never)
})

describe('read_social_post — the free read', () => {
  it('returns the post text, author, date and links as CONTEXT, and charges nothing', async () => {
    const res = await executeAgentTool('read_social_post', { url: TWEET }, WS, USER, client)
    expect(res.success).toBe(true)
    const data = res.data as Record<string, unknown>
    expect(data.platform).toBe('x')
    expect(data.text).toContain('Greetings from astronaut camp')
    expect(data.author).toBe('NASA')
    expect(data.author_handle).toBe('NASA')
    expect(data.posted_at).toBe('2026-09-20T12:00:00.000Z')
    expect(data.outbound_links).toEqual(['https://www.nasa.gov/humans-in-space/summer-training'])
    expect(String(data.note)).toMatch(/NOT a citable source/)
    expect(String(data.note)).toMatch(/research_topic/)
    expect(rpcLog).toEqual([]) // no deduct, no refund — nothing was metered
    expect(fetchMock).toHaveBeenCalledWith(TWEET, expect.objectContaining({ sink: expect.anything() }))
  })

  it('a non-X host is refused BY NAME with the right tool in the sentence, before any fetch', async () => {
    const ig = await executeReadSocialPost({ url: 'https://www.instagram.com/p/DdUKA-hICr1/' })
    expect(ig.success).toBe(false)
    if (!ig.success) {
      expect(ig.error).toMatch(/Only X/)
      expect(ig.error).toMatch(/read_image_url/)
      expect(ig.error).toMatch(/Facebook POST goes to read_image_url/)
    }
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('an X profile, search or long-form article is refused as "not a single post"', async () => {
    for (const url of ['https://x.com/NASA', 'https://x.com/search?q=nasa', 'https://x.com/i/article/123']) {
      const res = await executeReadSocialPost({ url })
      expect(res.success).toBe(false)
      if (!res.success) expect(res.error).toMatch(/not a single post/)
    }
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('a deleted or protected post is a plain, honest error — never "X cannot be read"', async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, reason: 'fetch_failed' })
    const res = await executeReadSocialPost({ url: TWEET })
    expect(res.success).toBe(false)
    if (!res.success) {
      expect(res.error).toMatch(/deleted, protected, or temporarily unavailable/)
      expect(res.error).not.toMatch(/cannot be read/)
    }
  })

  it.each(['not a url', 'javascript:alert(1)', ''])('rejects %s without a fetch', async (url) => {
    const res = await executeReadSocialPost({ url })
    expect(res.success).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('ENG-843 — the X thread lookup is a paid Apify run, recorded on the workspace ledger', () => {
  it('passes the workspace cost sink (service client, workspace, acting user) to the thread lookup', async () => {
    const res = await executeAgentTool('read_social_post', { url: TWEET }, WS, USER, client)
    expect(res.success).toBe(true)
    expect(threadCalls).toHaveLength(1)
    expect(threadCalls[0]?.sink).toEqual({ service: client, workspaceId: WS, actorUserId: USER })
    expect(rpcLog).toEqual([]) // still free to the operator: recording spend is not a charge
  })

  it('a direct call with no sink records nothing (the lookup gets no sink)', async () => {
    await executeReadSocialPost({ url: TWEET })
    expect(threadCalls).toHaveLength(1)
    expect(threadCalls[0]?.sink).toBeUndefined()
  })
})

describe('registration', () => {
  it('is in the registry, FREE, a plain read (no durable operation), and in the DEFAULT enabled set', () => {
    const reg = AGENT_TOOL_REGISTRY.find((t) => t.name === 'read_social_post')
    expect(reg).toBeDefined()
    expect(reg?.maxCredits).toBe(0)
    expect(reg?.executionClass).toBe('read')
    expect(reg?.operationKeys).toEqual([])
    expect(reg?.description).toMatch(/x\.com/)
    expect(reg?.description).toMatch(/research_topic/)
    expect(reg?.description).toMatch(/Never send an X link to read_image_url/)
    expect(AGENT_TOOL_DEFINITIONS.map((d) => d.function.name)).toContain('read_social_post')
    expect(resolveEnabledTools(null)).toContain('read_social_post')
  })
})

describe('ENG-776 fix 2 — a single tweet is never called "the whole thread" when the lookup failed', () => {
  it('says the follow-ups are unknown when the conversation lookup failed', async () => {
    const { fetchXThread } = await import('@/lib/ai/x-post')
    const original = fetchXThread
    void original
    const mod = await import('@/lib/ai/x-post')
    const spy = vi.spyOn(mod, 'fetchXThread').mockResolvedValueOnce({
      tweets: [{ id: '2100588142734590227', text: POST.text, createdAt: POST.createdAt, outboundLinks: POST.outboundLinks }],
      truncated: false, dropped: 0, lookup: 'failed',
    })
    const res = await executeReadSocialPost({ url: TWEET })
    expect(res.success).toBe(true)
    if (!res.success) return
    expect(res.data.thread_lookup).toBe('failed')
    expect(res.data.note).toMatch(/FOLLOW-UPS UNKNOWN/)
    expect(res.data.note).toMatch(/lookup failed/)
    expect(res.data.note).toMatch(/never say the thread is a single tweet/)
    spy.mockRestore()
  })
})

describe('ENG-774 — a Threads post reads through the same free tool', () => {
  const THREADS = 'https://www.threads.com/@nasa/post/DdhbVBwlRP_'
  beforeEach(() => {
    threadsMock.mockResolvedValue({ ok: true, post: { text: 'We brought some Moon Joy to NFL Sunday!', authorHandle: 'nasa', images: ['https://scontent.cdninstagram.com/a.jpg', 'https://scontent.cdninstagram.com/b.jpg', 'https://scontent.cdninstagram.com/c.jpg'], postUrl: THREADS } })
  })
  it('returns text, author and the photo URLs, free, and points the model at read_image_url for the photos', async () => {
    const res = await executeAgentTool('read_social_post', { url: THREADS }, WS, USER, client)
    expect(res.success).toBe(true)
    const data = res.data as Record<string, unknown>
    expect(data.platform).toBe('threads')
    expect(data.text).toContain('Moon Joy')
    expect(data.author_handle).toBe('nasa')
    expect(data.image_urls).toHaveLength(3)
    expect(String(data.note)).toMatch(/3 photos .*read_image_url/)
    expect(rpcLog).toEqual([])
  })
  it('a Threads profile is refused as not a single post; a dead post is a plain error', async () => {
    const profile = await executeReadSocialPost({ url: 'https://www.threads.com/@nasa' })
    expect(profile.success).toBe(false)
    if (!profile.success) expect(profile.error).toMatch(/not a single post/)
    threadsMock.mockResolvedValueOnce({ ok: false, reason: 'fetch_failed' })
    const dead = await executeReadSocialPost({ url: THREADS })
    expect(dead.success).toBe(false)
    if (!dead.success) expect(dead.error).toMatch(/deleted, private, or the embed is unavailable/)
  })
  it('the non-X refusal routes a Facebook post to read_image_url and a Facebook video to watch_video (ENG-773)', async () => {
    const fb = await executeReadSocialPost({ url: 'https://www.facebook.com/NASA/posts/1' })
    expect(fb.success).toBe(false)
    if (!fb.success) {
      expect(fb.error).toMatch(/Facebook POST goes to read_image_url/)
      expect(fb.error).toMatch(/Facebook VIDEO to watch_video/)
      expect(fb.error).not.toMatch(/cannot be read yet/)
    }
  })
})
