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
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const safeFetchMock = vi.fn()
vi.mock('@/lib/net/safe-fetch', async (orig) => {
  const actual = await orig<typeof import('@/lib/net/safe-fetch')>()
  return { ...actual, safeFetch: (...a: unknown[]) => safeFetchMock(...a) }
})
const hasApifyTokenMock = vi.fn(() => false)
const runActorBoundedMock = vi.fn()
const fetchDatasetItemsMock = vi.fn()
vi.mock('@/lib/ingest/apify', async (orig) => {
  const actual = await orig<typeof import('@/lib/ingest/apify')>()
  return {
    ...actual,
    hasApifyToken: () => hasApifyTokenMock(),
    runActorBounded: (...a: unknown[]) => runActorBoundedMock(...a),
    fetchDatasetItems: (...a: unknown[]) => fetchDatasetItemsMock(...a),
  }
})
const runMonidJsonMock = vi.fn(async (..._args: unknown[]): Promise<unknown> => null)
vi.mock('@/lib/ingest/monid-run', async (orig) => {
  const actual = await orig<typeof import('@/lib/ingest/monid-run')>()
  return { ...actual, runMonidJson: (...a: unknown[]) => runMonidJsonMock(...a) }
})

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fetchXPost, isXHost, parseXPostFromUnknown, xStatusId } from '@/lib/ai/x-post'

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

const savedVendorEnv = {
  APIFY_TOKEN: process.env.APIFY_TOKEN,
  APIFY_API_KEY: process.env.APIFY_API_KEY,
  MONID_API_KEY: process.env.MONID_API_KEY,
}

function restoreVendorEnv(): void {
  for (const [key, value] of Object.entries(savedVendorEnv)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  hasApifyTokenMock.mockReturnValue(false)
  runMonidJsonMock.mockResolvedValue(null)
  // A vendor is "configured" so a syndication miss stays fetch_failed. The Apify client itself
  // stays off via hasApifyTokenMock unless a test turns it on.
  process.env.APIFY_TOKEN = 'test-token'
  delete process.env.MONID_API_KEY
  // A fresh Response per call: a `Response` body is a one-shot stream, so reusing one object across
  // two fetches locks it — an artifact of the double, not of the adapter.
  safeFetchMock.mockImplementation(async () => jsonResponse(FIXTURE))
})

afterEach(() => {
  restoreVendorEnv()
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

  it('a syndication miss with neither vendor configured is not_configured, not a throw', async () => {
    delete process.env.APIFY_TOKEN
    delete process.env.APIFY_API_KEY
    delete process.env.MONID_API_KEY
    safeFetchMock.mockRejectedValue(new Error('ECONNRESET'))
    const result = await fetchXPost(STATUS_URL)
    expect(result).toEqual({ ok: false, reason: 'not_configured' })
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

// ── Pictures (ENG-829: Studio reads a post into a reference picture) ────────────────────────────

describe('ENG-829 — a post without a photo still shows a picture, for Studio only', () => {
  // Recorded 2026-09-26: a Reuters post whose only picture is its link card (summary_large_image).
  const CARD_POST = JSON.parse(
    readFileSync(join(process.cwd(), 'src/lib/ai/__tests__/fixtures/x-syndication-2089662369718788459.json'), 'utf8'),
  ) as Record<string, unknown>
  const CARD_URL = 'https://x.com/Reuters/status/2089662369718788459'
  const cardOriginal = ((CARD_POST.card as { binding_values: Record<string, { image_value: { url: string } }> }).binding_values.photo_image_full_size_original.image_value.url)

  it('reads the large link card of a real post, largest first, and keeps its outbound link', async () => {
    safeFetchMock.mockResolvedValue(jsonResponse(CARD_POST))
    const result = await fetchXPost(CARD_URL, { allowMediaOnly: true })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.post.photos).toEqual([])
    expect(result.post.otherPictures[0]).toBe(cardOriginal)
    expect(result.post.outboundLinks).toEqual(['https://reut.rs/4zt3ct6'])
  })

  it('leaves other pictures out for callers that read the post as a source', async () => {
    safeFetchMock.mockResolvedValue(jsonResponse(CARD_POST))
    const result = await fetchXPost(CARD_URL)
    expect(result.ok && result.post.otherPictures).toEqual([])
  })

  it('accepts a post with no text whose only picture is its card, only when asked to', async () => {
    safeFetchMock.mockImplementation(async () => jsonResponse({ ...CARD_POST, text: '' }))
    expect((await fetchXPost(CARD_URL, { allowMediaOnly: true })).ok).toBe(true)
    expect(await fetchXPost(CARD_URL)).toEqual({ ok: false, reason: 'fetch_failed' })
  })

  it('takes a video’s poster, then a quoted post’s photo, before the card; and a photo before all of them', async () => {
    const video = { type: 'video', media_url_https: 'https://pbs.twimg.com/ext_tw_video_thumb/1/pu/img/poster.jpg' }
    const quoted = { photos: [{ url: 'https://pbs.twimg.com/media/quoted.jpg' }] }

    safeFetchMock.mockResolvedValue(jsonResponse({ ...CARD_POST, mediaDetails: [video], quoted_tweet: quoted }))
    const withVideo = await fetchXPost(CARD_URL, { allowMediaOnly: true })
    expect(withVideo.ok && withVideo.post.otherPictures).toEqual([video.media_url_https])

    safeFetchMock.mockResolvedValue(jsonResponse({ ...CARD_POST, quoted_tweet: quoted }))
    const withQuote = await fetchXPost(CARD_URL, { allowMediaOnly: true })
    expect(withQuote.ok && withQuote.post.otherPictures).toEqual(['https://pbs.twimg.com/media/quoted.jpg'])

    safeFetchMock.mockResolvedValue(jsonResponse({ ...CARD_POST, photos: [{ url: 'https://pbs.twimg.com/media/p.jpg' }], mediaDetails: [video] }))
    const withPhoto = await fetchXPost(CARD_URL, { allowMediaOnly: true })
    expect(withPhoto.ok && withPhoto.post).toMatchObject({ photos: ['https://pbs.twimg.com/media/p.jpg'], otherPictures: [] })
  })

  it('skips a poster that is not an https address, and never takes a small card’s thumbnail (usually a logo)', async () => {
    safeFetchMock.mockResolvedValue(jsonResponse({ ...CARD_POST, mediaDetails: [{ type: 'video', media_url_https: 'http://pbs.twimg.com/x.jpg' }] }))
    const badPoster = await fetchXPost(CARD_URL, { allowMediaOnly: true })
    expect(badPoster.ok && badPoster.post.otherPictures[0]).toBe(cardOriginal)

    const small = { ...(CARD_POST.card as Record<string, unknown>), name: 'summary' }
    safeFetchMock.mockResolvedValue(jsonResponse({ ...CARD_POST, card: small }))
    const smallCard = await fetchXPost(CARD_URL, { allowMediaOnly: true })
    expect(smallCard.ok && smallCard.post.otherPictures).toEqual([])
  })
})

describe('ENG-1118 — syndication miss, then Apify, then Monid', () => {
  it('reads an Apify tweet row the same way as syndication', () => {
    const post = parseXPostFromUnknown({
      id: '2080710971228918066',
      fullText: 'Hello from NASA',
      createdAt: '2026-07-24T17:45:27.000Z',
      author: { userName: 'NASA', name: 'NASA' },
      entities: { urls: [{ expanded_url: 'https://www.nasa.gov/' }] },
    }, '2080710971228918066')
    expect(post).toMatchObject({
      text: 'Hello from NASA',
      authorHandle: 'NASA',
      statusUrl: 'https://x.com/NASA/status/2080710971228918066',
      outboundLinks: ['https://www.nasa.gov/'],
    })
  })

  it('uses Apify when syndication 404s', async () => {
    safeFetchMock.mockResolvedValue(jsonResponse({ error: 'not found' }, 404))
    hasApifyTokenMock.mockReturnValue(true)
    runActorBoundedMock.mockResolvedValue({ status: 'SUCCEEDED', datasetId: 'ds-x', costUsd: 0.01, runId: 'run-x' })
    fetchDatasetItemsMock.mockResolvedValue([{ id: '2080710971228918066', fullText: 'From Apify', author: { userName: 'trq212', name: 'Thariq' } }])
    const result = await fetchXPost(STATUS_URL)
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.post.text).toBe('From Apify')
    expect(runMonidJsonMock).not.toHaveBeenCalled()
  })

  it('uses Monid when syndication and Apify both miss', async () => {
    safeFetchMock.mockResolvedValue(jsonResponse({ error: 'not found' }, 404))
    hasApifyTokenMock.mockReturnValue(true)
    runActorBoundedMock.mockResolvedValue({ status: 'FAILED', datasetId: null, costUsd: 0.01, runId: 'run-x' })
    runMonidJsonMock.mockResolvedValue({ full_text: 'From Monid', user: { screen_name: 'trq212', name: 'Thariq' } })
    const result = await fetchXPost(STATUS_URL)
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.post.text).toBe('From Monid')
  })
})
