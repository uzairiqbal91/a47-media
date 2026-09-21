/**
 * ENG-776 — an X THREAD is the author's own follow-up tweets, in order.
 *
 * The timeline page is public, unauthenticated and undocumented, so the fixture is a RECORDED page
 * body (NASA's timeline, captured 2026-09-21, trimmed to the head tweet, its self-reply and one
 * unrelated tweet). The properties pinned: the chain is walked from the head by "same author, replies
 * to the previous tweet"; other authors and unrelated tweets never join; the caps hold whole tweets
 * and keep the head first; and every failure degrades to the single tweet, never a refusal.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const safeFetchMock = vi.fn()
vi.mock('@/lib/net/safe-fetch', async (orig) => {
  const actual = await orig<typeof import('@/lib/net/safe-fetch')>()
  return { ...actual, safeFetch: (...a: unknown[]) => safeFetchMock(...a) }
})

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  assembleThread,
  fetchXThread,
  parseTimelineTweets,
  threadText,
  MAX_THREAD_CHARS,
  MAX_THREAD_TWEETS,
  type XPost,
} from '@/lib/ai/x-post'

const TIMELINE_JSON = readFileSync(join(process.cwd(), 'src/lib/ai/__tests__/fixtures/x-timeline-profile-nasa.json'), 'utf8')
const PAGE = `<html><body><div>noise</div><script id="__NEXT_DATA__" type="application/json">${TIMELINE_JSON}</script></body></html>`

const HEAD_ID = '2100306604344132055'
const REPLY_ID = '2100306607850561752'
const HEAD: XPost = {
  text: 'This starry view is one of the largest images released to date from @NASAWebb – and it contains a surprise. Researchers found brown dwarfs twice the mass of Jupiter, which is small for this strange class of cosmic object. https://t.co/6HRYpgegUe https://t.co/uEdhlFJp6K',
  authorName: 'NASA',
  authorHandle: 'NASA',
  createdAt: 'Wed Sep 16 19:31:30 +0000 2026',
  outboundLinks: ['https://science.nasa.gov/webb-brown-dwarfs'],
  statusUrl: `https://x.com/NASA/status/${HEAD_ID}`,
}

function htmlResponse(body: string, status = 200): Response {
  return new Response(new Uint8Array(Buffer.from(body)) as unknown as BodyInit, { status, headers: { 'content-type': 'text/html' } })
}

beforeEach(() => {
  vi.clearAllMocks()
  safeFetchMock.mockImplementation(async () => htmlResponse(PAGE))
})

describe('parseTimelineTweets', () => {
  it('reads id, text, reply target, author and links out of the embedded page JSON', () => {
    const tl = parseTimelineTweets(PAGE)
    const i = tl.tweets.findIndex((t) => t.id === REPLY_ID)
    expect(i).toBeGreaterThanOrEqual(0)
    expect(tl.replyTo[i]).toBe(HEAD_ID)
    expect(tl.authors[i]).toBe('NASA')
    expect(tl.tweets[i].text).toContain('failed stars')
  })
  it('a page without the JSON, or with broken JSON, yields nothing', () => {
    expect(parseTimelineTweets('<html>login wall</html>').tweets).toHaveLength(0)
    expect(parseTimelineTweets('<script id="__NEXT_DATA__" type="application/json">{not json</script>').tweets).toHaveLength(0)
  })
})

describe('assembleThread', () => {
  it('walks the author\'s own replies from the head, in order, and ignores everything else', () => {
    const thread = assembleThread({ id: HEAD_ID, text: HEAD.text, createdAt: HEAD.createdAt, outboundLinks: HEAD.outboundLinks }, 'NASA', parseTimelineTweets(PAGE))
    expect(thread.tweets.map((t) => t.id)).toEqual([HEAD_ID, REPLY_ID])
    expect(thread.tweets[1].text).toContain('"failed stars."')
    expect(thread.truncated).toBe(false)
    expect(thread.dropped).toBe(0)
  })

  it('a reply by SOMEONE ELSE never joins the thread', () => {
    const tl = parseTimelineTweets(PAGE)
    const i = tl.tweets.findIndex((t) => t.id === REPLY_ID)
    tl.authors[i] = 'someoneelse'
    const thread = assembleThread({ id: HEAD_ID, text: HEAD.text, createdAt: null, outboundLinks: [] }, 'NASA', tl)
    expect(thread.tweets.map((t) => t.id)).toEqual([HEAD_ID])
  })

  it('caps by tweet count and by characters, whole tweets, head always first, and counts what it dropped', () => {
    // A synthetic 40-tweet chain by the author.
    const tl = parseTimelineTweets(PAGE)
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
  it('fetches the author\'s timeline (bounded, SSRF-checked) and returns the head + its self-replies', async () => {
    const thread = await fetchXThread(HEAD)
    expect(thread.tweets.map((t) => t.id)).toEqual([HEAD_ID, REPLY_ID])
    expect(thread.lookup).toBe('ok')
    expect(safeFetchMock).toHaveBeenCalledTimes(1)
    const [url, , opts] = safeFetchMock.mock.calls[0] as [string, unknown, { connectTimeIpCheck: boolean }]
    expect(url).toBe('https://syndication.twitter.com/srv/timeline-profile/screen-name/NASA')
    expect(opts.connectTimeIpCheck).toBe(true)
    expect(threadText(thread)).toMatch(/^1\/ This starry view/)
    expect(threadText(thread)).toContain('2/ @NASAWebb Brown dwarfs form like stars do')
  })

  it('says WHY it fell open: a 429 is named as X throttling', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    safeFetchMock.mockImplementationOnce(async () => htmlResponse('', 429))
    const thread = await fetchXThread(HEAD)
    expect(thread.tweets).toHaveLength(1)
    expect(thread.lookup).toBe('throttled')
    expect(String(warn.mock.calls[0]?.[0])).toMatch(/HTTP 429 — X is throttling/)
    warn.mockRestore()
  })

  it.each([
    ['a non-200 page', async () => htmlResponse('nope', 503)],
    ['a login wall with no JSON', async () => htmlResponse('<html>sign in</html>')],
    ['a network error', async () => { throw new Error('ECONNRESET') }],
  ])('fails OPEN on %s: the single tweet, never a refusal', async (_label, impl) => {
    safeFetchMock.mockImplementationOnce(impl)
    const thread = await fetchXThread(HEAD)
    expect(thread.tweets.map((t) => t.id)).toEqual([HEAD_ID])
    expect(thread.truncated).toBe(false)
    expect(thread.lookup).toBe('failed')
    expect(threadText(thread)).toBe(HEAD.text)
  })

  it('a post with no handle is never looked up', async () => {
    const thread = await fetchXThread({ ...HEAD, authorHandle: null, statusUrl: `https://x.com/i/status/${HEAD_ID}` })
    expect(thread.tweets).toHaveLength(1)
    expect(thread.lookup).toBe('not_attempted')
    expect(safeFetchMock).not.toHaveBeenCalled()
  })
})
