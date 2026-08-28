/**
 * ENG-305 — the feed-ingest cron's failure reporting.
 *
 * `feed_articles` held zero rows for two months while this route returned HTTP 200
 * every single day. The reason was not the dead source list on its own: it was that
 * a source answering 200 with an HTML page passed the `res.ok` check, parsed to zero
 * items, and was skipped WITHOUT being recorded as an error. The daily log read
 * `sources=8 fetched=3 parsed=0 inserted=0 errors=5` — a partial success — and
 * Vercel's cron dashboard showed green.
 *
 * These tests pin the two properties that make that impossible to repeat:
 *   1. a 200-with-HTML source is RECORDED as an error, not silently skipped;
 *   2. when no source yields a usable feed the route answers NON-2xx.
 *
 * The second is the one that would actually have raised the alarm, so it is asserted
 * on status code — the observable Vercel sees — not merely on the response body.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const upsertMock = vi.fn()
vi.mock('@/lib/supabase/server', () => ({
  createServiceClient: async () => ({
    from: () => ({
      upsert: () => ({ select: () => upsertMock() }),
    }),
  }),
}))

// One source per test, swapped via this handle, so a test states its own world.
let SOURCES: Array<{ id: string; name: string; url: string; jurisdiction: string; credibility: number }> = []
vi.mock('@/lib/feed/sources', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/feed/sources')>()
  return { ...actual, getSourcesForWorkspace: () => SOURCES }
})

import { GET } from './route'

const SECRET = 'cron-sekret'

function source(id: string, url = `https://example.test/${id}`) {
  return { id, name: id, url, jurisdiction: 'UAE', credibility: 0.7 }
}

function req(authHeader: string | null = `Bearer ${SECRET}`) {
  return { headers: { get: (h: string) => (h === 'authorization' ? authHeader : null) } } as never
}

/** A minimal but genuinely well-formed RSS body. */
function rss(items = 1) {
  const entries = Array.from({ length: items }, (_, i) =>
    `<item><title>Story ${i}</title><link>https://example.test/a/${i}</link>
     <description>Body</description><pubDate>Tue, 26 Aug 2026 09:00:00 GMT</pubDate></item>`,
  ).join('')
  return `<?xml version="1.0"?><rss version="2.0"><channel>${entries}</channel></rss>`
}

/** The exact shape the three dead sources served: HTTP 200, a full HTML page. */
const HTML_PAGE = `<!DOCTYPE html><html lang="en"><head><title>Business</title></head>
  <body><div class="article-list">No feed here.</div></body></html>`

function mockFetch(byUrl: Record<string, { status: number; body: string; contentType?: string }>) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const hit = byUrl[url]
      if (!hit) throw new Error(`unexpected fetch: ${url}`)
      return {
        ok: hit.status >= 200 && hit.status < 300,
        status: hit.status,
        headers: { get: () => hit.contentType ?? 'text/html; charset=utf-8' },
        text: async () => hit.body,
      }
    }),
  )
}

beforeEach(() => {
  process.env.CRON_SECRET = SECRET
  upsertMock.mockReset()
  upsertMock.mockResolvedValue({ data: [{ id: 'new-1' }], error: null })
  SOURCES = []
})
afterEach(() => {
  delete process.env.CRON_SECRET
  vi.unstubAllGlobals()
})

describe('GET /api/cron/feed-ingest', () => {
  it('refuses an unauthenticated request', async () => {
    const res = await GET(req(null))
    expect(res.status).toBe(401)
  })

  it('RECORDS a 200-with-HTML source as an error instead of skipping it silently', async () => {
    // The exact ENG-305 shape: the source answers 200, so `res.ok` passes.
    SOURCES = [source('html-liar')]
    mockFetch({ 'https://example.test/html-liar': { status: 200, body: HTML_PAGE } })

    const res = await GET(req())
    const body = await res.json()

    // The old route reported this as fetched=1 parsed=0 errors=0 — a clean run.
    expect(body.errors).toHaveLength(1)
    expect(body.errors[0]).toContain('html-liar')
    expect(body.errors[0]).toContain('not a feed')
    expect(body.healthy).toBe(0)
    expect(upsertMock).not.toHaveBeenCalled()
  })

  it('answers NON-2xx when no source yields a usable feed', async () => {
    // The whole ENG-305 failure mode: every source dead, HTTP 200 returned anyway,
    // so two months of empty ingests looked green on the cron dashboard.
    SOURCES = [source('gone-404'), source('html-liar'), source('boom')]
    mockFetch({
      'https://example.test/gone-404': { status: 404, body: 'Not Found' },
      'https://example.test/html-liar': { status: 200, body: HTML_PAGE },
      'https://example.test/boom': { status: 403, body: 'Forbidden' },
    })

    const res = await GET(req())

    expect(res.status).not.toBe(200)
    expect(res.status).toBe(502)
    const body = await res.json()
    expect(body.healthy).toBe(0)
    expect(body.errors).toHaveLength(3)
  })

  it('stays 200 and ingests when at least one source is alive', async () => {
    SOURCES = [source('alive'), source('html-liar')]
    mockFetch({
      'https://example.test/alive': { status: 200, body: rss(3), contentType: 'application/rss+xml' },
      'https://example.test/html-liar': { status: 200, body: HTML_PAGE },
    })

    const res = await GET(req())
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.healthy).toBe(1)
    expect(body.parsed).toBe(3)
    // The dead one is still named, so a shrinking source list is visible BEFORE it
    // reaches zero and starts failing runs.
    expect(body.errors).toHaveLength(1)
    expect(body.errors[0]).toContain('html-liar')
  })

  it('does not fail a run whose items are all already stored (idempotent re-run)', async () => {
    // `inserted` is NOT the health signal: a second run the same day legitimately
    // inserts nothing because the upsert ignores duplicates. Only `healthy` decides.
    SOURCES = [source('alive')]
    mockFetch({
      'https://example.test/alive': { status: 200, body: rss(2), contentType: 'application/rss+xml' },
    })
    upsertMock.mockResolvedValue({ data: [], error: null })

    const res = await GET(req())
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.inserted).toBe(0)
    expect(body.healthy).toBe(1)
    expect(body.errors).toHaveLength(0)
  })

  it('accepts an Atom feed and a feed mislabelled as text/html', async () => {
    // The check is keyed on the BODY, not the content-type header, so a valid feed
    // served with the wrong header still ingests.
    SOURCES = [source('atom')]
    mockFetch({
      'https://example.test/atom': {
        status: 200,
        contentType: 'text/html; charset=utf-8',
        body: `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom">
          <entry><title>A</title><link rel="alternate" href="https://example.test/x"/>
          <published>2026-08-26T09:00:00Z</published></entry></feed>`,
      },
    })

    const res = await GET(req())
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.healthy).toBe(1)
    expect(body.parsed).toBe(1)
  })
})
