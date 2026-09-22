/**
 * ENG-774 — the Threads post adapter.
 *
 * The embed page is public and undocumented, so the fixture is a RECORDED page (NASA's
 * `@nasa/post/DdhbVBwlRP_`, captured 2026-09-21, scripts and styles trimmed). Pinned: text,
 * author and the post's photos come out of the page; profile pictures and off-CDN images do not;
 * a profile or search URL is refused before any fetch; every failure is a typed refusal.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const safeFetchMock = vi.fn()
vi.mock('@/lib/net/safe-fetch', async (orig) => {
  const actual = await orig<typeof import('@/lib/net/safe-fetch')>()
  return { ...actual, safeFetch: (...a: unknown[]) => safeFetchMock(...a) }
})

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { THREADS_UA, fetchThreadsPost, isThreadsHost, parseThreadsEmbed, threadsPostRef } from '@/lib/ai/threads-post'
import { isSocialHost } from '@/lib/net/social-hosts'

const PAGE = readFileSync(join(process.cwd(), 'src/lib/ai/__tests__/fixtures/threads-embed-nasa.html'), 'utf8')
const POST = 'https://www.threads.com/@nasa/post/DdhbVBwlRP_'

function htmlResponse(body: string, status = 200): Response {
  return new Response(new Uint8Array(Buffer.from(body)) as unknown as BodyInit, { status, headers: { 'content-type': 'text/html' } })
}

beforeEach(() => {
  vi.clearAllMocks()
  safeFetchMock.mockImplementation(async () => htmlResponse(PAGE))
})

describe('hosts and refs', () => {
  it('threads.com and threads.net are Threads hosts, and social hosts', () => {
    expect(isThreadsHost(POST)).toBe(true)
    expect(isThreadsHost('https://threads.net/@nasa/post/abc123')).toBe(true)
    expect(isThreadsHost('https://www.reuters.com/world')).toBe(false)
    expect(isSocialHost(POST)).toBe(true) // ENG-774: added to SOCIAL_HOST_SUFFIXES
  })
  it('a post URL yields its handle and code; a profile or a search yields nothing', () => {
    expect(threadsPostRef(POST)).toEqual({ handle: 'nasa', code: 'DdhbVBwlRP_' })
    expect(threadsPostRef('https://www.threads.com/@nasa')).toBeNull()
    expect(threadsPostRef('https://www.threads.com/search?q=nasa')).toBeNull()
    expect(threadsPostRef('https://x.com/nasa/status/1')).toBeNull()
  })
})

describe('parseThreadsEmbed', () => {
  it('reads the text (entities decoded, links kept as words), the author, and the post photos only', () => {
    const parsed = parseThreadsEmbed(PAGE)
    expect(parsed.text).toMatch(/^We brought some Moon Joy to NFL Sunday!/)
    expect(parsed.text).toContain('“Leader of the Uprising” for the Baltimore @Ravens.')
    expect(parsed.authorHandle).toBe('nasa')
    expect(parsed.images.length).toBeGreaterThanOrEqual(3)
    for (const url of parsed.images) {
      expect(url).toMatch(/^https:\/\/scontent[^"]*cdninstagram\.com\//)
      expect(url).not.toMatch(/t51\.82787-19/) // the profile picture is not a photo of the post
    }
  })
  it('a login wall yields nothing', () => {
    expect(parseThreadsEmbed('<html><title>Threads • Log in</title></html>')).toEqual({ text: '', authorHandle: null, images: [] })
  })
})

describe('fetchThreadsPost', () => {
  it('fetches the EMBED page (bounded, SSRF-checked) and returns text, author, photos and the canonical URL', async () => {
    const res = await fetchThreadsPost(POST)
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.post.text).toMatch(/Moon Joy/)
    expect(res.post.authorHandle).toBe('nasa')
    expect(res.post.images.length).toBeGreaterThanOrEqual(3)
    expect(res.post.postUrl).toBe(POST)
    const [url, , opts] = safeFetchMock.mock.calls[0] as [string, unknown, { connectTimeIpCheck: boolean }]
    expect(url).toBe(`${POST}/embed`)
    expect(opts.connectTimeIpCheck).toBe(true)
  })
  it('identifies as a plain reader, never as Chrome (Chrome gets the client-rendered shell with no post body)', async () => {
    await fetchThreadsPost(POST)
    const [, init] = safeFetchMock.mock.calls[0] as [string, { headers: Record<string, string> }]
    expect(init.headers['user-agent']).toBe(THREADS_UA)
    expect(THREADS_UA).not.toMatch(/Chrome|Chromium|Edg\//)
  })

  it('a profile link is refused as unsupported_target with NO fetch', async () => {
    const res = await fetchThreadsPost('https://www.threads.com/@nasa')
    expect(res).toEqual({ ok: false, reason: 'unsupported_target' })
    expect(safeFetchMock).not.toHaveBeenCalled()
  })
  it.each([
    ['a non-200', async () => htmlResponse('nope', 404)],
    ['a login wall', async () => htmlResponse('<html><title>Threads • Log in</title></html>')],
    ['a network error', async () => { throw new Error('ECONNRESET') }],
  ])('%s is fetch_failed, never a throw and never an empty post', async (_l, impl) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    safeFetchMock.mockImplementationOnce(impl)
    await expect(fetchThreadsPost(POST)).resolves.toEqual({ ok: false, reason: 'fetch_failed' })
    warn.mockRestore()
  })
})
