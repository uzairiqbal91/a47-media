/**
 * ENG-176 U2 — the X post adapter.
 *
 * The endpoint is public, unauthenticated and UNDOCUMENTED, so the fixture is a RECORDED response
 * (status `2080710971228918066`, captured 2026-07-25) rather than a live call. That status is the
 * measured case from the ENG-176 report: a post whose only outbound link is an `x.com/i/article/…`
 * long-form body that is not publicly readable — so it exercises AE4 as well as the happy path.
 *
 * The two failure directions that matter here are both "refuse cleanly": a shape change must NEVER
 * produce a survivor with an empty body (an excerpt of nothing, cited as though we had read the
 * post), and a recognised X URL that is not a status must never be fetched AS a status.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const safeFetchMock = vi.fn()
vi.mock('@/lib/net/safe-fetch', async (orig) => {
  const actual = await orig<typeof import('@/lib/net/safe-fetch')>()
  return { ...actual, safeFetch: (...a: unknown[]) => safeFetchMock(...a) }
})

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fetchXPost, isXHost, xStatusId } from '@/lib/ai/x-post'

const FIXTURE = JSON.parse(
  readFileSync(join(process.cwd(), 'src/lib/ai/__tests__/fixtures/x-syndication-2080710971228918066.json'), 'utf8'),
) as Record<string, unknown>

const STATUS_URL = 'https://x.com/trq212/status/2080710971228918066'

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(new Uint8Array(Buffer.from(JSON.stringify(body))) as unknown as BodyInit, {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  // A fresh Response per call: a `Response` body is a one-shot stream, so reusing one object across
  // two fetches locks it — an artifact of the double, not of the adapter.
  safeFetchMock.mockImplementation(async () => jsonResponse(FIXTURE))
})

// ── Host and status recognition ─────────────────────────────────────────────────────────────────

describe('U2 — recognition is suffix-matched on the host, mirroring isSocialHost', () => {
  it('accepts x.com, twitter.com and their subdomains', () => {
    expect(isXHost('https://x.com/a/status/1')).toBe(true)
    expect(isXHost('https://mobile.x.com/a/status/1')).toBe(true)
    expect(isXHost('https://twitter.com/a/status/1')).toBe(true)
    expect(isXHost('https://www.twitter.com/a/status/1')).toBe(true)
  })

  it('rejects a lookalike domain', () => {
    // The whole point of suffix-matching on a parsed hostname rather than substring-matching a URL.
    expect(isXHost('https://x.com.evil.example/a/status/1')).toBe(false)
    expect(isXHost('https://notx.com/a/status/1')).toBe(false)
    expect(isXHost('https://reuters.com/article')).toBe(false)
  })

  it('extracts the status id from the status path only', () => {
    expect(xStatusId(STATUS_URL)).toBe('2080710971228918066')
    expect(xStatusId('https://mobile.x.com/a/status/123')).toBe('123')
    expect(xStatusId('https://twitter.com/a/statuses/123')).toBe('123')
    expect(xStatusId('https://x.com/trq212/status/123?s=20&t=abc')).toBe('123')
  })

  it('an /i/article/<digits> URL yields NO status id — it is not a status', () => {
    // It ends in digits too. Reading them as a status id would fetch a DIFFERENT, unrelated post and
    // cite it as the operator's source: the worst outcome a source reader has.
    expect(xStatusId('https://x.com/i/article/2080703729385512960')).toBeNull()
    expect(xStatusId('https://x.com/trq212')).toBeNull()
    expect(xStatusId('https://x.com/search?q=budget')).toBeNull()
  })
})

// ── The recorded response round-trips ───────────────────────────────────────────────────────────

describe('U2 — the recorded fixture maps to the reader\'s shape', () => {
  it('yields the post text as the body and the author as the outlet', async () => {
    const result = await fetchXPost(STATUS_URL)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.post.text).toContain('Claude Code system prompt')
    expect(result.post.authorName).toBe('Thariq')
    expect(result.post.authorHandle).toBe('trq212')
    expect(result.post.createdAt).toBe('2026-07-24T17:45:27.000Z')
  })

  it('hands the UN-SHORTENED outbound link to the one-hop follow, not the t.co', async () => {
    const result = await fetchXPost(STATUS_URL)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.post.outboundLinks).toEqual(['http://x.com/i/article/2080703729385512960'])
    expect(result.post.outboundLinks.some((u) => u.includes('t.co'))).toBe(false)
  })

  it('mobile.x.com and twitter.com status URLs both resolve to the same status', async () => {
    for (const url of [
      'https://mobile.x.com/trq212/status/2080710971228918066',
      'https://twitter.com/trq212/status/2080710971228918066',
    ]) {
      const result = await fetchXPost(url)
      expect(result.ok, url).toBe(true)
    }
    // The id is what is requested, in both cases.
    for (const call of safeFetchMock.mock.calls) {
      expect(String(call[0])).toContain('id=2080710971228918066')
    }
  })
})

// ── Every failure is a clean typed refusal ──────────────────────────────────────────────────────

describe('U2 — a shape change or a miss refuses, and never falls back', () => {
  it('an /i/article/… URL is unsupported_target and is never fetched', async () => {
    const result = await fetchXPost('https://x.com/i/article/2080703729385512960')
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.reason).toBe('unsupported_target')
    expect(safeFetchMock).not.toHaveBeenCalled()
  })

  it('a 404 from the endpoint is a typed refusal, not an empty excerpt', async () => {
    safeFetchMock.mockResolvedValue(jsonResponse({ error: 'not found' }, 404))
    const result = await fetchXPost(STATUS_URL)
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.reason).toBe('fetch_failed')
  })

  it('a response MISSING text refuses rather than yielding a survivor with an empty body', async () => {
    const { text: _dropped, ...withoutText } = FIXTURE as { text?: string }
    safeFetchMock.mockResolvedValue(jsonResponse(withoutText))
    const result = await fetchXPost(STATUS_URL)
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.reason).toBe('fetch_failed')
  })

  it('a whitespace-only text refuses too — an excerpt of nothing is not a read', async () => {
    safeFetchMock.mockResolvedValue(jsonResponse({ ...FIXTURE, text: '   \n  ' }))
    const result = await fetchXPost(STATUS_URL)
    expect(result.ok).toBe(false)
  })

  it('unparseable JSON refuses', async () => {
    safeFetchMock.mockResolvedValue(
      new Response('<html>rate limited</html>', { headers: { 'content-type': 'text/html' } }),
    )
    const result = await fetchXPost(STATUS_URL)
    expect(result.ok).toBe(false)
  })

  it('a network throw refuses rather than escaping', async () => {
    safeFetchMock.mockRejectedValue(new Error('ECONNRESET'))
    const result = await fetchXPost(STATUS_URL)
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.reason).toBe('fetch_failed')
  })

  it('a missing user object still yields a post — the TEXT is the source, the author is a label', async () => {
    const { user: _dropped, ...withoutUser } = FIXTURE as { user?: unknown }
    safeFetchMock.mockResolvedValue(jsonResponse(withoutUser))
    const result = await fetchXPost(STATUS_URL)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.post.authorName).toBe('X')
    expect(result.post.authorHandle).toBeNull()
  })

  it('a non-http expanded_url is dropped rather than handed to the follow', async () => {
    safeFetchMock.mockResolvedValue(
      jsonResponse({
        ...FIXTURE,
        entities: { urls: [{ expanded_url: 'javascript:alert(1)' }, { expanded_url: 'https://reuters.com/a' }] },
      }),
    )
    const result = await fetchXPost(STATUS_URL)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.post.outboundLinks).toEqual(['https://reuters.com/a'])
  })

  it('the request goes through safeFetch with the connect-time IP check on', async () => {
    await fetchXPost(STATUS_URL)
    expect(safeFetchMock).toHaveBeenCalledTimes(1)
    const [url, , options] = safeFetchMock.mock.calls[0]
    expect(String(url)).toContain('cdn.syndication.twimg.com')
    expect((options as { connectTimeIpCheck?: boolean }).connectTimeIpCheck).toBe(true)
  })
})
