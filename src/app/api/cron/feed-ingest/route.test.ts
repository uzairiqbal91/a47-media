/**
 * ENG-305 — the feed-ingest cron's failure reporting.
 * ENG-551 — and the union of the static baseline with the clients' own feeds.
 *
 * `feed_articles` held zero rows for two months while this route returned HTTP 200 every single day.
 * The reason was not the dead source list on its own: it was that a source answering 200 with an
 * HTML page passed the `res.ok` check, parsed to zero items, and was skipped WITHOUT being recorded
 * as an error. The daily log read `sources=8 fetched=3 parsed=0 inserted=0 errors=5` — a partial
 * success — and Vercel's cron dashboard showed green.
 *
 * These tests pin the properties that make that impossible to repeat:
 *   1. a 200-with-HTML source is RECORDED as an error, not silently skipped;
 *   2. when no feed yields a usable result the route answers NON-2xx;
 *   3. (ENG-551) a run where only the CLIENT half died says so, rather than hiding behind a
 *      non-zero `healthy` that the baseline earned;
 *   4. (ENG-551) every workspace row sharing a feed URL is stamped with what happened to it, and a
 *      dead feed neither stops the others nor stops the stamping.
 *
 * The second is the one that would actually have raised the alarm, so it is asserted on status code
 * — the observable Vercel sees — not merely on the response body.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const upsertMock = vi.fn()
/** Rows the route reads from workspace_feed_sources, and every stamp it writes back. */
let WORKSPACE_ROWS: Array<Record<string, unknown>> = []
let workspaceReadError: { message: string } | null = null
const stampWrites: Array<{ ids: unknown; patch: Record<string, unknown> }> = []
/** Every feed_articles row the run tried to store, so the tags written can be asserted. */
const upsertedRows: Array<Record<string, unknown>> = []
/** ENG-1131 — bodies kept before the run, every body the run kept, and every prune cutoff it asked for. */
const alreadyKept = new Set<string>()
const keptBodies: Array<Record<string, unknown>> = []
const pruneCutoffs: string[] = []
let keepError: { message: string } | null = null

vi.mock('@/lib/supabase/server', () => ({
  createServiceClient: async () => ({
    from: (table: string) => {
      if (table === 'workspace_feed_sources') {
        const builder: Record<string, unknown> = {}
        let pendingPatch: Record<string, unknown> | null = null
        let pendingIds: unknown = null
        const chain = (method: string) => (...args: unknown[]) => {
          if (method === 'update') pendingPatch = args[0] as Record<string, unknown>
          if (method === 'in') pendingIds = args[1]
          if (method === 'select' && pendingPatch) {
            stampWrites.push({ ids: pendingIds, patch: pendingPatch })
            return Promise.resolve({
              data: (pendingIds as string[]).map((id) => ({ id })),
              error: null,
            })
          }
          return builder
        }
        for (const m of ['select', 'eq', 'order', 'limit', 'update', 'in']) builder[m] = chain(m)
        builder.then = (resolve: (v: unknown) => unknown) =>
          resolve({ data: workspaceReadError ? null : WORKSPACE_ROWS, error: workspaceReadError })
        return builder
      }
      if (table === 'feed_article_bodies') {
        return {
          select: () => ({
            in: async (_column: string, urls: string[]) => ({ data: urls.filter((url) => alreadyKept.has(url)).map((url) => ({ source_url: url })), error: null }),
          }),
          upsert: async (rows: Array<Record<string, unknown>>) => {
            if (keepError) return { error: keepError }
            keptBodies.push(...rows)
            return { error: null }
          },
          delete: () => ({
            lt: async (_column: string, cutoff: string) => {
              pruneCutoffs.push(cutoff)
              return { error: null }
            },
          }),
        }
      }
      return {
        upsert: (rows: Array<Record<string, unknown>>) => {
          upsertedRows.push(...rows)
          return { select: () => upsertMock() }
        },
      }
    },
  }),
}))

// The route fetches through safeFetch (feed URLs are client-typed, so the SSRF-safe client with its
// connect-time IP check is mandatory), not through global fetch.
vi.mock('@/lib/net/safe-fetch', () => ({ safeFetch: vi.fn() }))

// One baseline source list per test, swapped via this handle, so a test states its own world.
let SOURCES: Array<{ id: string; name: string; url: string; jurisdiction: string; credibility: number }> = []
vi.mock('@/lib/feed/sources', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/feed/sources')>()
  return { ...actual, getSourcesForWorkspace: () => SOURCES }
})

import { safeFetch } from '@/lib/net/safe-fetch'
import { GET, maxDuration, runtime } from './route'

const SECRET = 'cron-sekret'

function source(id: string, url = `https://example.test/${id}`) {
  return { id, name: id, url, jurisdiction: 'UAE', credibility: 0.7 }
}

function wsRow(over: Record<string, unknown>) {
  return {
    source_slug: 'slug',
    jurisdiction: 'UAE',
    credibility: 0.8,
    last_fetched_at: null,
    ...over,
  }
}

function req(authHeader: string | null = `Bearer ${SECRET}`) {
  return { headers: { get: (h: string) => (h === 'authorization' ? authHeader : null) } } as never
}

/** A minimal but genuinely well-formed RSS body. */
function rss(items = 1, prefix = 'a') {
  const entries = Array.from({ length: items }, (_, i) =>
    `<item><title>Story ${i}</title><link>https://example.test/${prefix}/${i}</link>
     <description>Body</description><pubDate>${new Date().toUTCString()}</pubDate></item>`,
  ).join('')
  return `<?xml version="1.0"?><rss version="2.0"><channel>${entries}</channel></rss>`
}

/** The exact shape the three dead sources served: HTTP 200, a full HTML page. */
const HTML_PAGE = `<!DOCTYPE html><html lang="en"><head><title>Business</title></head>
  <body><div class="article-list">No feed here.</div></body></html>`

function mockFetch(byUrl: Record<string, { status: number; body: string; contentType?: string }>) {
  vi.mocked(safeFetch).mockImplementation(async (url: string) => {
    const hit = byUrl[url]
    if (!hit) throw new Error(`unexpected fetch: ${url}`)
    return {
      ok: hit.status >= 200 && hit.status < 300,
      status: hit.status,
      body: null,
      headers: { get: () => hit.contentType ?? 'text/html; charset=utf-8' },
      text: async () => hit.body,
    } as unknown as Response
  })
}

beforeEach(() => {
  process.env.CRON_SECRET = SECRET
  upsertMock.mockReset()
  upsertMock.mockResolvedValue({ data: [{ id: 'new-1' }], error: null })
  vi.mocked(safeFetch).mockReset()
  SOURCES = []
  WORKSPACE_ROWS = []
  workspaceReadError = null
  stampWrites.length = 0
  upsertedRows.length = 0
  keptBodies.length = 0
  pruneCutoffs.length = 0
  alreadyKept.clear()
  keepError = null
})
afterEach(() => {
  delete process.env.CRON_SECRET
})

describe('the route\'s own budget', () => {
  it('claims 300 s, which is what the per-tick bound of 20 feeds is sized against', () => {
    // 20 distinct feeds × a 10 s fetch timeout ≈ 200 s in the worst case. A smaller maxDuration and
    // the platform cuts the run off mid-list, which is indistinguishable from the tail being dead.
    expect(maxDuration).toBe(300)
    expect(runtime).toBe('nodejs')
  })
})

describe('GET /api/cron/feed-ingest — ENG-305 failure reporting', () => {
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

  it('answers NON-2xx when no feed yields a usable result', async () => {
    SOURCES = [source('gone-404'), source('html-liar'), source('boom')]
    mockFetch({
      'https://example.test/gone-404': { status: 404, body: 'Not Found' },
      'https://example.test/html-liar': { status: 200, body: HTML_PAGE },
      'https://example.test/boom': { status: 403, body: 'Forbidden' },
    })

    const res = await GET(req())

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
    // The dead one is still named, so a shrinking source list is visible BEFORE it reaches zero.
    expect(body.errors).toHaveLength(1)
    expect(body.errors[0]).toContain('html-liar')
  })

  it('does not fail a run whose items are all already stored (idempotent re-run)', async () => {
    // `inserted` is NOT the health signal: a second run the same day legitimately inserts nothing
    // because the upsert ignores duplicates. Only `healthy` decides.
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
    // The check is keyed on the BODY, not the content-type header.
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

describe('GET /api/cron/feed-ingest — ENG-551 union with client feeds', () => {
  it('fetches the baseline AND the enabled client feeds in one run', async () => {
    SOURCES = [source('base')]
    WORKSPACE_ROWS = [
      wsRow({ id: 'r1', feed_url: 'https://client.test/one', source_slug: 'client-one' }),
    ]
    mockFetch({
      'https://example.test/base': { status: 200, body: rss(2, 'base') },
      'https://client.test/one': { status: 200, body: rss(4, 'one') },
    })

    const res = await GET(req())
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.baselineSources).toBe(1)
    expect(body.workspaceSources).toBe(1)
    expect(body.healthy).toBe(2)
    expect(body.parsed).toBe(6)
  })

  it('stores a client feed\'s articles under the ROW\'s source_slug, jurisdiction and credibility', async () => {
    SOURCES = []
    WORKSPACE_ROWS = [
      wsRow({ id: 'r1', feed_url: 'https://client.test/one', source_slug: 'client-one', credibility: 0.55 }),
    ]
    mockFetch({ 'https://client.test/one': { status: 200, body: rss(2, 'one') } })

    await GET(req())

    // The upsert is what carries the slug onto feed_articles.source — the only thing that later
    // makes those rows this workspace's candidates.
    expect(upsertMock).toHaveBeenCalledTimes(1)
    expect(upsertedRows).toHaveLength(2)
    for (const row of upsertedRows) {
      expect(row).toMatchObject({ source: 'client-one', jurisdiction: 'UAE', credibility: 0.55 })
    }
  })

  it('tags a GLOBAL feed\'s articles GLOBAL, keeping them out of the UAE idea-card pool', async () => {
    // feed-build selects candidates with a bare `.eq('jurisdiction', 'UAE')` for every UAE
    // workspace, REGULATED ONES INCLUDED. If ingest flattened the row's tag to 'UAE', BBC World and
    // Al Jazeera stories would become idea-card candidates in every workspace on the platform.
    SOURCES = []
    WORKSPACE_ROWS = [
      wsRow({ id: 'uae', feed_url: 'https://paper.test/rss', source_slug: 'paper', jurisdiction: 'UAE' }),
      wsRow({ id: 'wire', feed_url: 'https://wire.test/rss', source_slug: 'wire', jurisdiction: 'GLOBAL' }),
    ]
    mockFetch({
      'https://paper.test/rss': { status: 200, body: rss(1, 'p') },
      'https://wire.test/rss': { status: 200, body: rss(1, 'w') },
    })

    await GET(req())

    const bySource = Object.fromEntries(upsertedRows.map((r) => [r.source, r.jurisdiction]))
    expect(bySource).toEqual({ paper: 'UAE', wire: 'GLOBAL' })
  })

  it('fetches a feed shared by several workspaces ONCE and stamps every row', async () => {
    SOURCES = []
    WORKSPACE_ROWS = [
      wsRow({ id: 'r1', feed_url: 'https://shared.test/rss', source_slug: 'shared' }),
      wsRow({ id: 'r2', feed_url: 'https://www.shared.test/rss/', source_slug: 'shared' }),
      wsRow({ id: 'r3', feed_url: 'https://shared.test/rss?utm_source=x', source_slug: 'shared' }),
    ]
    mockFetch({ 'https://shared.test/rss': { status: 200, body: rss(2, 's') } })

    const res = await GET(req())
    const body = await res.json()

    expect(vi.mocked(safeFetch)).toHaveBeenCalledTimes(1)
    expect(body.sources).toBe(1)
    expect(body.workspaceFeedRows).toBe(3)
    expect(stampWrites).toHaveLength(1)
    expect(stampWrites[0].ids).toEqual(['r1', 'r2', 'r3'])
    // ENG-640 — the newest item's age rides along with the count.
    expect(stampWrites[0].patch.last_fetch_status).toBe('ok: 2 items, newest today')
    expect(stampWrites[0].patch.last_fetch_error).toBeNull()
  })

  it('stamps the FAILURE reason on a dead client feed, and the other feeds still run', async () => {
    SOURCES = [source('base')]
    WORKSPACE_ROWS = [
      wsRow({ id: 'dead', feed_url: 'https://dead.test/rss', source_slug: 'dead' }),
      wsRow({ id: 'live', feed_url: 'https://live.test/rss', source_slug: 'live' }),
    ]
    mockFetch({
      'https://example.test/base': { status: 200, body: rss(1, 'b') },
      'https://dead.test/rss': { status: 200, body: HTML_PAGE },
      'https://live.test/rss': { status: 200, body: rss(3, 'l') },
    })

    const res = await GET(req())
    const body = await res.json()

    expect(res.status).toBe(200)
    // A dead feed must never stop the others.
    expect(body.healthy).toBe(2)

    const dead = stampWrites.find((w) => (w.ids as string[])[0] === 'dead')!
    expect(dead.patch.last_fetch_status).toBe('failed')
    expect(String(dead.patch.last_fetch_error)).toContain('not a feed')
    const live = stampWrites.find((w) => (w.ids as string[])[0] === 'live')!
    expect(live.patch.last_fetch_status).toBe('ok: 3 items, newest today')
  })

  it('reports a run where ONLY the client feeds died — a non-zero healthy must not hide it', async () => {
    SOURCES = [source('base')]
    WORKSPACE_ROWS = [wsRow({ id: 'r1', feed_url: 'https://dead.test/rss', source_slug: 'dead' })]
    mockFetch({
      'https://example.test/base': { status: 200, body: rss(1, 'b') },
      'https://dead.test/rss': { status: 404, body: 'gone' },
    })

    const res = await GET(req())
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.healthy).toBe(1)
    expect(body.baselineHealthy).toBe(1)
    expect(body.workspaceHealthy).toBe(0)
    expect(String(body.warning)).toMatch(/all 1 client feeds failed/)
  })

  it('reports a run where only the BASELINE died, for the same reason', async () => {
    SOURCES = [source('base')]
    WORKSPACE_ROWS = [wsRow({ id: 'r1', feed_url: 'https://live.test/rss', source_slug: 'live' })]
    mockFetch({
      'https://example.test/base': { status: 200, body: HTML_PAGE },
      'https://live.test/rss': { status: 200, body: rss(2, 'l') },
    })

    const body = await (await GET(req())).json()

    expect(body.workspaceHealthy).toBe(1)
    expect(String(body.warning)).toMatch(/all 1 baseline feeds failed/)
  })

  it('names BOTH halves in the 502 when everything is dead', async () => {
    SOURCES = [source('base')]
    WORKSPACE_ROWS = [wsRow({ id: 'r1', feed_url: 'https://dead.test/rss', source_slug: 'dead' })]
    mockFetch({
      'https://example.test/base': { status: 500, body: 'boom' },
      'https://dead.test/rss': { status: 500, body: 'boom' },
    })

    const res = await GET(req())
    const body = await res.json()

    expect(res.status).toBe(502)
    expect(body.baselineHealthy).toBe(0)
    expect(body.workspaceHealthy).toBe(0)
    expect(body.error).toMatch(/no feed returned a usable result/)
  })

  it('still ingests the baseline when workspace_feed_sources is unreadable, and says so', async () => {
    SOURCES = [source('base')]
    workspaceReadError = { message: 'pooler exhausted' }
    mockFetch({ 'https://example.test/base': { status: 200, body: rss(2, 'b') } })

    const res = await GET(req())
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.healthy).toBe(1)
    expect(body.errors.some((e: string) => e.includes('workspace feeds unreadable'))).toBe(true)
  })

  it('bounds the run: never fetches more than the per-tick cap of distinct feeds', async () => {
    SOURCES = []
    WORKSPACE_ROWS = Array.from({ length: 30 }, (_, i) =>
      wsRow({ id: `r${i}`, feed_url: `https://f${i}.test/rss`, source_slug: `f${i}` }),
    )
    vi.mocked(safeFetch).mockImplementation(async () => ({
      ok: true,
      status: 200,
      body: null,
      headers: { get: () => 'application/rss+xml' },
      text: async () => rss(1, 'x'),
    } as unknown as Response))

    const body = await (await GET(req())).json()

    expect(body.sources).toBe(20)
    expect(vi.mocked(safeFetch)).toHaveBeenCalledTimes(20)
    expect(body.workspaceFeedRows).toBe(30)
  })
})

describe('GET /api/cron/feed-ingest — ENG-1131 keeps the full article text', () => {
  const FULL = `<p>KUALA LUMPUR: ${'Kerajaan memperuntukkan 30 peratus kuota kepakaran untuk Sabah dan Sarawak. '.repeat(10)}</p>`

  function rssWithBodies(links: string[]) {
    const entries = links.map((link, i) => `<item><title>Story ${i}</title><link>${link}</link>`
      + `<description>Teaser</description><content:encoded><![CDATA[${FULL}]]></content:encoded>`
      + `<pubDate>${new Date().toUTCString()}</pubDate></item>`).join('')
    return `<?xml version="1.0"?><rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/"><channel>${entries}</channel></rss>`
  }

  it('keeps each full body from a catalogued publisher\'s feed not kept yet, and prunes old copies', async () => {
    const fresh = 'https://www.bharian.com.my/berita/nasional/2026/10/1660425/30-peratus-kuota'
    const kept = 'https://www.bharian.com.my/berita/nasional/2026/10/1660001/sudah-disimpan'
    const offSite = 'https://www.example.com/elsewhere/1'
    alreadyKept.add(kept)
    SOURCES = [source('bharian', 'https://www.bharian.com.my/feed')]
    mockFetch({
      'https://www.bharian.com.my/feed': { status: 200, body: rssWithBodies([fresh, kept, offSite]), contentType: 'application/rss+xml' },
    })
    // Review: the article's feed row may already exist (stored first by another feed): kept anyway.
    upsertMock.mockResolvedValue({ data: [], error: null })

    const res = await GET(req())
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.bodiesKept).toBe(1)
    expect(keptBodies).toEqual([expect.objectContaining({
      source_url: fresh,
      article_key: 'bharian.com.my/berita/nasional/2026/10/1660425/30-peratus-kuota',
      feed_url: 'https://www.bharian.com.my/feed',
    })])
    expect(String(keptBodies[0].html)).toContain('KUALA LUMPUR')
    expect(pruneCutoffs).toHaveLength(1)
  })

  it('never keeps a body from a feed the catalogue does not list (a client-added feed)', async () => {
    SOURCES = [source('blog', 'https://example.test/feed')]
    mockFetch({
      'https://example.test/feed': { status: 200, body: rssWithBodies(['https://www.bharian.com.my/a/1', 'https://example.test/a/2']), contentType: 'application/rss+xml' },
    })
    const res = await GET(req())
    expect((await res.json()).bodiesKept).toBe(0)
    expect(keptBodies).toHaveLength(0)
  })

  it('a failed keep never fails the run', async () => {
    keepError = { message: 'pooler down' }
    SOURCES = [source('bharian', 'https://www.bharian.com.my/feed')]
    mockFetch({
      'https://www.bharian.com.my/feed': { status: 200, body: rssWithBodies(['https://www.bharian.com.my/a/1']), contentType: 'application/rss+xml' },
    })
    const res = await GET(req())
    expect(res.status).toBe(200)
    expect((await res.json()).bodiesKept).toBe(0)
  })
})
