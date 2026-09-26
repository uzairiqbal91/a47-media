/**
 * ENG-776 — an X THREAD is the author's own follow-up tweets, in order.
 *
 * The conversation is read through the Apify tweet scraper (Andre's decision 2026-09-21, after the
 * free timeline page proved throttled per source address from Vercel). The fixture is the RECORDED
 * dataset of NASA's conversation (captured 2026-09-21, trimmed to NASA's self-reply, NASA's reply to
 * a fan, that fan, a Starlink ad and three other replies). The properties pinned: the chain is walked
 * from the head by "same author, replies to the previous tweet"; other authors, unrelated rows and
 * the author's replies to OTHER people never join; the caps hold whole tweets and keep the head
 * first; every failure degrades to the single tweet with a named reason, never a refusal; and the
 * run's cost is recorded when a sink is given.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const runActorBoundedMock = vi.fn<(...a: unknown[]) => Promise<unknown>>()
const fetchDatasetItemsMock = vi.fn<(...a: unknown[]) => Promise<unknown>>()
const hasApifyTokenMock = vi.fn(() => true)
vi.mock('@/lib/ingest/apify', async (orig) => {
  const actual = await orig<typeof import('@/lib/ingest/apify')>()
  return {
    ...actual,
    runActorBounded: (...a: unknown[]) => runActorBoundedMock(...a),
    fetchDatasetItems: (...a: unknown[]) => fetchDatasetItemsMock(...a),
    hasApifyToken: () => hasApifyTokenMock(),
  }
})
const recordApifyCostMock = vi.fn<(...a: unknown[]) => Promise<void>>(async () => undefined)
vi.mock('@/lib/clip-reel/fetch-instagram-clip', async (orig) => {
  const actual = await orig<typeof import('@/lib/clip-reel/fetch-instagram-clip')>()
  return { ...actual, recordApifyCost: (...a: unknown[]) => recordApifyCostMock(...a) }
})

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  assembleThread,
  fetchXThread,
  parseConversationItems,
  threadText,
  MAX_THREAD_CHARS,
  MAX_THREAD_TWEETS,
  threadCacheFor,
  X_THREAD_ACTOR,
  X_THREAD_CACHE_MAX,
  X_THREAD_MAX_CHARGE_USD,
  type XPost,
  type XThreadCache,
} from '@/lib/ai/x-post'

const ROWS = JSON.parse(readFileSync(join(process.cwd(), 'src/lib/ai/__tests__/fixtures/x-conversation-nasa.json'), 'utf8')) as unknown[]
const RUN = { status: 'SUCCEEDED', datasetId: 'ds_nasa', costUsd: 0.012, runId: 'run_nasa' }

const HEAD_ID = '2100306604344132055'
const REPLY_ID = '2100306607850561752'
const HEAD: XPost = {
  text: 'This starry view is one of the largest images released to date from @NASAWebb – and it contains a surprise. Researchers found brown dwarfs twice the mass of Jupiter, which is small for this strange class of cosmic object. https://t.co/6HRYpgegUe https://t.co/uEdhlFJp6K',
  authorName: 'NASA',
  authorHandle: 'NASA',
  createdAt: 'Wed Sep 16 19:31:30 +0000 2026',
  outboundLinks: ['https://science.nasa.gov/webb-brown-dwarfs'],
  statusUrl: `https://x.com/NASA/status/${HEAD_ID}`,
  photos: [], otherPictures: [],
}

beforeEach(() => {
  vi.clearAllMocks()
  hasApifyTokenMock.mockReturnValue(true)
  runActorBoundedMock.mockImplementation(async () => RUN)
  fetchDatasetItemsMock.mockImplementation(async () => ROWS)
})

describe('parseConversationItems', () => {
  it('reads id, text, reply target, author and links out of the actor rows', () => {
    const tl = parseConversationItems(ROWS)
    const i = tl.tweets.findIndex((t) => t.id === REPLY_ID)
    expect(i).toBeGreaterThanOrEqual(0)
    expect(tl.replyTo[i]).toBe(HEAD_ID)
    expect(tl.authors[i]).toBe('NASA')
    expect(tl.tweets[i].text).toContain('failed stars')
  })
  it('rows without an id or text, or that are not objects, are skipped', () => {
    expect(parseConversationItems([null, 'x', { id: 'abc', fullText: 'no' }, { id: '1', text: '' }]).tweets).toHaveLength(0)
  })
})

describe('assembleThread', () => {
  it('walks the author\'s own replies from the head, in order, and ignores everything else', () => {
    const thread = assembleThread({ id: HEAD_ID, text: HEAD.text, createdAt: HEAD.createdAt, outboundLinks: HEAD.outboundLinks }, 'NASA', parseConversationItems(ROWS))
    expect(thread.tweets.map((t) => t.id)).toEqual([HEAD_ID, REPLY_ID])
    expect(thread.tweets[1].text).toContain('"failed stars."')
    expect(thread.truncated).toBe(false)
    expect(thread.dropped).toBe(0)
  })

  it('a reply by SOMEONE ELSE never joins the thread', () => {
    const tl = parseConversationItems(ROWS)
    const i = tl.tweets.findIndex((t) => t.id === REPLY_ID)
    tl.authors[i] = 'someoneelse'
    const thread = assembleThread({ id: HEAD_ID, text: HEAD.text, createdAt: null, outboundLinks: [] }, 'NASA', tl)
    expect(thread.tweets.map((t) => t.id)).toEqual([HEAD_ID])
  })

  it('caps by tweet count and by characters, whole tweets, head always first, and counts what it dropped', () => {
    // A synthetic 40-tweet chain by the author.
    const tl = parseConversationItems(ROWS)
    // Chain onto the real self-reply (the earliest reply to the head wins), then 40 more.
    let prev = REPLY_ID
    for (let n = 1; n <= 40; n++) {
      const id = `${REPLY_ID.slice(0, -3)}${String(752 + n).padStart(3, '0')}` // …753 … …792, no BigInt
      tl.tweets.push({ id, text: `${n}: ${'x'.repeat(150)}`, createdAt: null, outboundLinks: [] })
      tl.replyTo.push(prev)
      tl.authors.push('NASA')
      prev = id
    }
    const thread = assembleThread({ id: HEAD_ID, text: 'head', createdAt: null, outboundLinks: [] }, 'NASA', tl)
    expect(thread.tweets[0].text).toBe('head')
    expect(thread.tweets.length).toBeLessThanOrEqual(MAX_THREAD_TWEETS)
    expect(threadText(thread).length).toBeLessThanOrEqual(MAX_THREAD_CHARS + 5 * MAX_THREAD_TWEETS)
    expect(thread.truncated).toBe(true)
    expect(thread.dropped).toBeGreaterThan(0)
    expect(thread.tweets.length + thread.dropped).toBe(42) // head + real reply + 40 synthetic
  })
})

describe('fetchXThread', () => {
  it('runs the tweet-scraper actor ONCE, bounded and cost-capped, on the head\'s conversation id and returns the head + its self-replies', async () => {
    const thread = await fetchXThread(HEAD)
    expect(thread.tweets.map((t) => t.id)).toEqual([HEAD_ID, REPLY_ID])
    expect(thread.lookup).toBe('ok')
    expect(runActorBoundedMock).toHaveBeenCalledTimes(1)
    const [actor, input, opts] = runActorBoundedMock.mock.calls[0] as [string, Record<string, unknown>, Record<string, unknown>]
    expect(actor).toBe(X_THREAD_ACTOR)
    expect(input).toEqual({ conversationIds: [HEAD_ID], maxItems: 60 })
    expect(opts.maxChargeUsd).toBe(X_THREAD_MAX_CHARGE_USD)
    expect(fetchDatasetItemsMock).toHaveBeenCalledWith('ds_nasa')
    expect(threadText(thread)).toMatch(/^1\/ This starry view/)
    expect(threadText(thread)).toContain('2/ @NASAWebb Brown dwarfs form like stars do')
  })

  it('NASA\'s reply to a FAN in the same conversation never joins the thread', async () => {
    const thread = await fetchXThread(HEAD)
    expect(thread.tweets.map((t) => t.id)).not.toContain('2100308906723430863')
  })

  it('records the run\'s cost on the ledger when a sink is given, under its own operation name', async () => {
    const sink = { service: {} as never, workspaceId: 'ws_1', actorUserId: 'u_1' }
    await fetchXThread(HEAD, { sink })
    expect(recordApifyCostMock).toHaveBeenCalledWith(sink, RUN, 'x_thread_lookup')
  })

  it.each([
    ['the actor cannot start', () => { runActorBoundedMock.mockRejectedValueOnce(new Error('APIFY down')) }, /actor start failed \(APIFY down\)/],
    ['the run ends other than SUCCEEDED', () => { runActorBoundedMock.mockResolvedValueOnce({ ...RUN, status: 'FAILED', datasetId: null }) }, /ended FAILED/],
    ['the run did not settle', () => { runActorBoundedMock.mockResolvedValueOnce({ ...RUN, status: 'RUNNING', indeterminate: true }) }, /did not settle \(RUNNING\)/],
    ['the dataset cannot be read', () => { fetchDatasetItemsMock.mockRejectedValueOnce(new Error('ECONNRESET')) }, /dataset read failed \(ECONNRESET\)/],
  ])('fails OPEN when %s: the single tweet with the reason logged, never a refusal', async (_label, arrange, reason) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    arrange()
    const thread = await fetchXThread(HEAD)
    expect(thread.tweets.map((t) => t.id)).toEqual([HEAD_ID])
    expect(thread.truncated).toBe(false)
    expect(thread.lookup).toBe('failed')
    expect(threadText(thread)).toBe(HEAD.text)
    expect(String(warn.mock.calls[0]?.[0])).toMatch(reason)
    warn.mockRestore()
  })

  it('an empty conversation is a real single tweet: lookup ok, one tweet', async () => {
    fetchDatasetItemsMock.mockResolvedValueOnce([])
    const thread = await fetchXThread(HEAD)
    expect(thread.tweets).toHaveLength(1)
    expect(thread.lookup).toBe('ok')
  })

  it('a post with no handle, or no Apify token, is never looked up', async () => {
    const thread = await fetchXThread({ ...HEAD, authorHandle: null, statusUrl: `https://x.com/i/status/${HEAD_ID}` })
    expect(thread.lookup).toBe('not_attempted')
    hasApifyTokenMock.mockReturnValue(false)
    const thread2 = await fetchXThread(HEAD)
    expect(thread2.tweets).toHaveLength(1)
    expect(thread2.lookup).toBe('not_attempted')
    expect(runActorBoundedMock).not.toHaveBeenCalled()
  })
})

/**
 * ENG-792 — "make a carousel from this thread" reads the same thread twice in one turn
 * (`read_social_post`, then research's pinned read); the turn's cache makes the second read free.
 */
describe('fetchXThread — the per-turn cache (ENG-792)', () => {
  it('the second read of the same head reuses the first\'s rows: ONE actor run, same thread', async () => {
    const cache: XThreadCache = {}
    const first = await fetchXThread(HEAD, { cache })
    const second = await fetchXThread(HEAD, { cache })
    expect(runActorBoundedMock).toHaveBeenCalledTimes(1)
    expect(second).toEqual(first)
    expect(second.tweets.map((t) => t.id)).toEqual([HEAD_ID, REPLY_ID])
    expect(Object.keys(cache)).toEqual([HEAD_ID])
  })

  it('a failed lookup is NOT cached — the next read tries again', async () => {
    const cache: XThreadCache = {}
    runActorBoundedMock.mockImplementationOnce(async () => ({ ...RUN, status: 'FAILED', datasetId: null }))
    const failed = await fetchXThread(HEAD, { cache })
    expect(failed.lookup).toBe('failed')
    expect(cache).toEqual({})
    const ok = await fetchXThread(HEAD, { cache })
    expect(ok.lookup).toBe('ok')
    expect(runActorBoundedMock).toHaveBeenCalledTimes(2)
  })

  it('an empty conversation (a real single tweet) is cached too, so it is not scraped twice', async () => {
    const cache: XThreadCache = {}
    fetchDatasetItemsMock.mockImplementation(async () => [])
    await fetchXThread(HEAD, { cache })
    await fetchXThread(HEAD, { cache })
    expect(runActorBoundedMock).toHaveBeenCalledTimes(1)
    expect(cache[HEAD_ID]?.lookup).toBe('ok')
  })

  it('is bounded: the oldest entry leaves when the cap is reached', async () => {
    const cache: XThreadCache = {}
    for (let n = 0; n <= X_THREAD_CACHE_MAX; n++) {
      const id = `21003066043441${String(n).padStart(5, '0')}`
      await fetchXThread({ ...HEAD, statusUrl: `https://x.com/NASA/status/${id}` }, { cache })
    }
    expect(Object.keys(cache)).toHaveLength(X_THREAD_CACHE_MAX)
    expect(cache['2100306604344100000']).toBeUndefined()
  })

  it('threadCacheFor creates the cache on the turn state once and hands back the same object', () => {
    const urls: { xThreads?: XThreadCache } = {}
    const a = threadCacheFor(urls)
    const b = threadCacheFor(urls)
    expect(a).toBe(b)
    expect(urls.xThreads).toBe(a)
    expect(threadCacheFor(null)).toBeUndefined()
    expect(threadCacheFor(undefined)).toBeUndefined()
  })
})
