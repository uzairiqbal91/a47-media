/**
 * ENG-551 — the workspace feed store.
 *
 * Two things are load-bearing here and neither is obvious from the signatures.
 *
 * 1. **A saved feed must actually be a feed.** ENG-305: three sources answered HTTP 200 with a full
 *    HTML page for two months and the cron counted them as fetched. `res.ok` is not evidence. Here
 *    the stakes are higher than in the cron, because the client is TOLD they subscribed — so the
 *    probe applies the same `looksLikeFeed` gate AND requires at least one parsed item.
 *
 * 2. **The article read is filtered by SLUG, not by workspace.** `feed_articles` has no workspace
 *    column and must not grow one. A read that forgot the `.in('source', …)` would hand every
 *    workspace every other workspace's candidates and still look like it worked.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/net/safe-fetch', () => ({ safeFetch: vi.fn() }))

import { safeFetch } from '@/lib/net/safe-fetch'
import {
  addWorkspaceFeed,
  feedFetchStamp,
  feedTierForSlug,
  listFeedArticlesForWorkspace,
  listWorkspaceFeeds,
  recordFeedAddRefusal,
  removeWorkspaceFeed,
  setWorkspaceFeedEnabled,
  stampWorkspaceFeedFetch,
  type WorkspaceFeedSource,
} from '@/lib/feed/workspace-feeds'

const WS = '11111111-1111-1111-1111-111111111111'
const USER = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'

/**
 * A well-formed RSS body with `items` entries, dated NOW unless told otherwise.
 *
 * ENG-640 — dated relative to the clock on purpose: the probe now refuses a feed whose newest item
 * is older than `FROZEN_FEED_MAX_AGE_DAYS`, and a fixture with a fixed date would start failing
 * every test in this file sixty days after it was written.
 */
function rss(items = 2, pubDate: string | null = new Date().toUTCString()) {
  const entries = Array.from({ length: items }, (_, i) =>
    `<item><title>Story ${i}</title><link>https://paper.test/a/${i}</link>
     <description>Body</description>${pubDate ? `<pubDate>${pubDate}</pubDate>` : ''}</item>`,
  ).join('')
  return `<?xml version="1.0"?><rss version="2.0"><channel>${entries}</channel></rss>`
}

/** The exact shape the three dead ENG-305 sources served: HTTP 200, a full HTML page. */
const HTML_PAGE = `<!DOCTYPE html><html lang="en"><head><title>News</title></head>
  <body><div class="article-list">No feed here.</div></body></html>`

function response(body: string, init: { status?: number; contentType?: string } = {}) {
  const status = init.status ?? 200
  return {
    ok: status >= 200 && status < 300,
    status,
    // `body: null` makes readFeedBody take its `res.text()` path, which is the one a stubbed
    // Response exercises.
    body: null,
    headers: { get: () => init.contentType ?? 'application/rss+xml' },
    text: async () => body,
  } as unknown as Response
}

// ── A chainable fake supabase client that RECORDS what it was asked ────────

interface Recorded {
  table: string
  method: string
  args: unknown[]
}

function fakeClient(results: Record<string, { data: unknown; error: unknown }>) {
  const calls: Recorded[] = []
  const inserted: unknown[] = []
  const updated: unknown[] = []

  const client = {
    calls,
    inserted,
    updated,
    from(table: string) {
      const result = results[table] ?? { data: [], error: null }
      const builder: Record<string, unknown> = {}
      const record = (method: string) => (...args: unknown[]) => {
        calls.push({ table, method, args })
        if (method === 'insert') inserted.push(args[0])
        if (method === 'update') updated.push(args[0])
        return builder
      }
      for (const method of ['select', 'eq', 'in', 'or', 'order', 'limit', 'insert', 'update', 'delete']) {
        builder[method] = record(method)
      }
      // `single`/`maybeSingle` unwrap; everything else is awaited as the array form.
      builder.single = () => {
        calls.push({ table, method: 'single', args: [] })
        const data = Array.isArray(result.data) ? (result.data[0] ?? null) : result.data
        return Promise.resolve({ data, error: result.error })
      }
      builder.maybeSingle = () => {
        calls.push({ table, method: 'maybeSingle', args: [] })
        const data = Array.isArray(result.data) ? (result.data[0] ?? null) : result.data
        return Promise.resolve({ data, error: result.error })
      }
      builder.then = (resolve: (v: unknown) => unknown) => resolve(result)
      return builder
    },
  }
  return client as typeof client & Parameters<typeof listFeedArticlesForWorkspace>[0]
}

function feed(over: Partial<WorkspaceFeedSource>): WorkspaceFeedSource {
  return {
    id: 'f1',
    client_workspace_id: WS,
    name: 'Paper',
    feed_url: 'https://paper.test/feed',
    homepage_url: null,
    source_slug: 'paper-test-feed',
    tier: 'tier1',
    jurisdiction: 'UAE',
    credibility: 0.8,
    enabled: true,
    last_fetched_at: null,
    last_fetch_status: null,
    last_fetch_error: null,
    created_by: USER,
    created_at: '2026-09-01T00:00:00Z',
    updated_at: '2026-09-01T00:00:00Z',
    ...over,
  }
}

beforeEach(() => {
  vi.mocked(safeFetch).mockReset()
})

// ── addWorkspaceFeed ───────────────────────────────────────────────────────

/**
 * ENG-559 review — the discovery WIRING inside `probeFeedUrl`.
 *
 * The thirteen discovery tests exercise the pure `discoverFeedUrls`. None of them touched the
 * caller, so the one-hop cap, the self-advertisement guard, the second-candidate fallback and the
 * `discoveredFrom` carriage were all untested: inverting `allowDiscovery` or dropping the recursion
 * left the suite green.
 */
describe('addWorkspaceFeed — following a page to its feed', () => {
  const base = { workspaceId: WS, name: 'Paper', tier: 'tier1' as const, createdBy: USER }

  const pageAdvertising = (...hrefs: string[]) =>
    `<!DOCTYPE html><html><head>${hrefs
      .map((h) => `<link rel="alternate" type="application/rss+xml" href="${h}">`)
      .join('')}</head><body>a page</body></html>`

  it('follows the advertised feed and records where it came from', async () => {
    vi.mocked(safeFetch)
      .mockResolvedValueOnce(
        response(pageAdvertising('/feed.xml'), { contentType: 'text/html' }),
      )
      .mockResolvedValueOnce(response(rss(3)))
    const client = fakeClient({})

    const result = await addWorkspaceFeed(client, { ...base, feedUrl: 'https://paper.test/' })

    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('unreachable')
    expect(result.discoveredFrom).toBe('https://paper.test/')
    expect(client.inserted).toHaveLength(1)
  })

  it('reports NO discovery when the pasted address was already a feed', async () => {
    vi.mocked(safeFetch).mockResolvedValue(response(rss(2)))
    const client = fakeClient({})

    const result = await addWorkspaceFeed(client, { ...base, feedUrl: 'https://paper.test/rss' })

    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('unreachable')
    expect(result.discoveredFrom).toBeNull()
  })

  it('FALLS BACK to the second advertised feed when the first is dead', async () => {
    // A site listing a stale category feed ahead of its live one used to fail outright.
    vi.mocked(safeFetch)
      .mockResolvedValueOnce(
        response(pageAdvertising('/stale.xml', '/live.xml'), { contentType: 'text/html' }),
      )
      .mockResolvedValueOnce(response('nope', { status: 404, contentType: 'text/html' }))
      .mockResolvedValueOnce(response(rss(2)))
    const client = fakeClient({})

    const result = await addWorkspaceFeed(client, { ...base, feedUrl: 'https://paper.test/' })

    expect(result.ok).toBe(true)
  })

  it('does NOT follow a second hop — one page, one feed', async () => {
    // The discovered URL is probed with `allowDiscovery: false`. Without that a chain of pages
    // could walk a site on one rate-limited POST.
    vi.mocked(safeFetch)
      .mockResolvedValueOnce(
        response(pageAdvertising('/page-two'), { contentType: 'text/html' }),
      )
      .mockResolvedValueOnce(
        response(pageAdvertising('/feed.xml'), { contentType: 'text/html' }),
      )
    const client = fakeClient({})

    const result = await addWorkspaceFeed(client, { ...base, feedUrl: 'https://paper.test/' })

    expect(result.ok).toBe(false)
    // Two fetches, never a third.
    expect(vi.mocked(safeFetch).mock.calls).toHaveLength(2)
  })

  it('says the feed was UNUSABLE rather than that the page named none', async () => {
    // We found the link. Telling the client to go and look for one is the research task the whole
    // feature exists to remove.
    vi.mocked(safeFetch)
      .mockResolvedValueOnce(
        response(pageAdvertising('/empty.xml'), { contentType: 'text/html' }),
      )
      .mockResolvedValueOnce(response(rss(0)))
    const client = fakeClient({})

    const result = await addWorkspaceFeed(client, { ...base, feedUrl: 'https://paper.test/' })

    expect(result.ok).toBe(false)
    if (result.ok) throw new Error('unreachable')
    expect(result.reason).toMatch(/points at a feed we couldn’t use/i)
    expect(result.reason).not.toMatch(/couldn’t find a feed on this page/i)
  })
})

describe('recordFeedAddRefusal — the count that gates the front-page reader (ENG-646)', () => {
  it('writes the host and the code, never the address', async () => {
    const client = fakeClient({})
    await recordFeedAddRefusal(client, {
      workspaceId: WS,
      feedUrl: 'https://www.fintechfutures.com/search?q=revolut&session=abc123',
      code: 'unreachable',
    })
    expect(client.inserted).toEqual([{ client_workspace_id: WS, host: 'fintechfutures.com', code: 'unreachable' }])
  })

  it('records only a site we could not read — not a bad address, a duplicate, or our own failure', async () => {
    const client = fakeClient({})
    for (const code of ['invalid_url', 'duplicate', 'store_failed'] as const) {
      await recordFeedAddRefusal(client, { workspaceId: WS, feedUrl: 'https://paper.test/feed', code })
    }
    await recordFeedAddRefusal(client, { workspaceId: WS, feedUrl: 'not a url', code: 'not_a_feed' })
    expect(client.inserted).toHaveLength(0)
    for (const code of ['not_a_feed', 'empty_feed', 'frozen_feed'] as const) {
      await recordFeedAddRefusal(client, { workspaceId: WS, feedUrl: 'https://paper.test/feed', code })
    }
    expect(client.inserted.map((row) => (row as { code: string }).code)).toEqual(['not_a_feed', 'empty_feed', 'frozen_feed'])
  })

  it('never throws — a failed count must not turn a 422 into a 500', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const client = fakeClient({ workspace_feed_add_refusals: { data: null, error: { message: 'permission denied' } } })
    await expect(
      recordFeedAddRefusal(client, { workspaceId: WS, feedUrl: 'https://paper.test/', code: 'empty_feed' }),
    ).resolves.toBeUndefined()
    expect(warn).toHaveBeenCalledWith('[feeds] refusal not recorded', expect.objectContaining({ host: 'paper.test' }))
    warn.mockRestore()
  })
})

describe('addWorkspaceFeed — what it refuses', () => {
  const base = { workspaceId: WS, name: 'Paper', tier: 'tier1' as const, createdBy: USER }

  it('refuses a web page served with HTTP 200 — the ENG-305 shape', async () => {
    vi.mocked(safeFetch).mockResolvedValue(response(HTML_PAGE, { contentType: 'text/html' }))
    const client = fakeClient({})

    const result = await addWorkspaceFeed(client, { ...base, feedUrl: 'https://paper.test/news' })

    expect(result.ok).toBe(false)
    if (result.ok) throw new Error('unreachable')
    expect(result.code).toBe('not_a_feed')
    // ENG-638 — plain words and what to do next, not "web page, not a feed".
    expect(result.reason).toMatch(/couldn’t find a feed on this page/i)
    expect(result.reason).toMatch(/paste the feed address/i)
    // Nothing was stored. A 200 must never become a row on its own.
    expect(client.inserted).toHaveLength(0)
  })

  it('refuses an unreachable URL and says so in one plain sentence', async () => {
    vi.mocked(safeFetch).mockRejectedValue(new Error('getaddrinfo ENOTFOUND paper.test'))
    const client = fakeClient({})

    const result = await addWorkspaceFeed(client, { ...base, feedUrl: 'https://paper.test/feed' })

    expect(result.ok).toBe(false)
    if (result.ok) throw new Error('unreachable')
    expect(result.code).toBe('unreachable')
    expect(result.reason).toMatch(/^Could not reach it/)
    // The internal error text never reaches the client — an SSRF refusal would otherwise confirm
    // what resolves inside our network.
    expect(result.reason).not.toMatch(/ENOTFOUND|private|169\.254/i)
    expect(client.inserted).toHaveLength(0)
  })

  it('⚠ names the site and says what to do when it blocks automated readers (ENG-638)', async () => {
    /**
     * Andre pasted wsj.com on 2026-09-14 and read "Could not reach it — the site answered 401.
     * Check the link." A status code tells a client nothing about whether to try another link or
     * another site. A 401/403 is a bot wall; the feed address may still work, so that is the ask.
     *
     * (wsj.com itself is now in the known-publisher catalogue and answers with its own sentence —
     * see the ENG-640 block — so this uses a host the catalogue does not know.)
     */
    vi.mocked(safeFetch).mockResolvedValue(response('', { status: 401 }))
    const client = fakeClient({})

    const result = await addWorkspaceFeed(client, { ...base, feedUrl: 'https://www.arabianbusiness.com/' })

    expect(result.ok).toBe(false)
    if (result.ok) throw new Error('unreachable')
    expect(result.code).toBe('unreachable')
    expect(result.reason).toBe(
      'arabianbusiness.com blocks automated readers. Paste its feed address if you know it, or pick a similar publication below.',
    )
    expect(result.reason).not.toMatch(/401/)
  })

  it('a wrong link still names the site and the status, and says to check it', async () => {
    vi.mocked(safeFetch).mockResolvedValue(response('', { status: 404 }))
    const client = fakeClient({})

    const result = await addWorkspaceFeed(client, { ...base, feedUrl: 'https://paper.test/nope' })

    expect(result.ok).toBe(false)
    if (result.ok) throw new Error('unreachable')
    expect(result.reason).toBe('paper.test answered with an error (404). Check the link, or try again in a moment.')
  })

  it('refuses an HTTP error status, naming the status so the operator can act', async () => {
    vi.mocked(safeFetch).mockResolvedValue(response('Not Found', { status: 404 }))
    const result = await addWorkspaceFeed(fakeClient({}), { ...base, feedUrl: 'https://paper.test/feed' })

    expect(result.ok).toBe(false)
    if (result.ok) throw new Error('unreachable')
    expect(result.code).toBe('unreachable')
    expect(result.reason).toContain('404')
  })

  it('refuses a well-formed feed carrying zero items', async () => {
    // Real: The National's `category/uae/` path answers exactly this. Saving it would give the
    // client a source that can never produce a story.
    vi.mocked(safeFetch).mockResolvedValue(response(rss(0)))
    const result = await addWorkspaceFeed(fakeClient({}), { ...base, feedUrl: 'https://paper.test/feed' })

    expect(result.ok).toBe(false)
    if (result.ok) throw new Error('unreachable')
    expect(result.code).toBe('empty_feed')
    expect(result.reason).toMatch(/no stories in it right now/i)
  })

  it('refuses a non-http(s) address without fetching anything at all', async () => {
    for (const bad of ['file:///etc/passwd', 'javascript:alert(1)', 'not a url', 'ftp://x.test/f']) {
      const result = await addWorkspaceFeed(fakeClient({}), { ...base, feedUrl: bad })
      expect(result.ok).toBe(false)
      if (result.ok) throw new Error('unreachable')
      expect(result.code).toBe('invalid_url')
    }
    expect(safeFetch).not.toHaveBeenCalled()
  })

  it('turns the unique-violation into "already on your list", not a 500', async () => {
    vi.mocked(safeFetch).mockResolvedValue(response(rss(3)))
    const client = fakeClient({
      workspace_feed_sources: { data: null, error: { code: '23505', message: 'duplicate key' } },
    })

    const result = await addWorkspaceFeed(client, { ...base, feedUrl: 'https://paper.test/feed' })

    expect(result.ok).toBe(false)
    if (result.ok) throw new Error('unreachable')
    expect(result.code).toBe('duplicate')
    expect(result.reason).toMatch(/already on your list/i)
  })
})

describe('addWorkspaceFeed — what it stores', () => {
  const base = { workspaceId: WS, name: '  Paper  ', tier: 'tier2' as const, createdBy: USER }

  it('probes with the INGEST User-Agent and the SSRF connect-time check', async () => {
    vi.mocked(safeFetch).mockResolvedValue(response(rss(2)))
    const client = fakeClient({ workspace_feed_sources: { data: [feed({})], error: null } })

    await addWorkspaceFeed(client, { ...base, feedUrl: 'https://paper.test/feed' })

    const [url, init, options] = vi.mocked(safeFetch).mock.calls[0]
    expect(url).toBe('https://paper.test/feed')
    const headers = (init as { headers: Record<string, string> }).headers
    // A feed that refuses this UA must fail HERE, not silently every night in the cron.
    expect(headers['User-Agent']).toBe('A47-Media-Workbench-FeedIngest/1.0')
    expect(options?.connectTimeIpCheck).toBe(true)
  })

  it('stores the slug derived from the URL and trims the name', async () => {
    vi.mocked(safeFetch).mockResolvedValue(response(rss(2)))
    const client = fakeClient({ workspace_feed_sources: { data: [feed({})], error: null } })

    const result = await addWorkspaceFeed(client, { ...base, feedUrl: 'https://WWW.Paper.test/feed/' })

    expect(result.ok).toBe(true)
    expect(client.inserted[0]).toMatchObject({
      client_workspace_id: WS,
      name: 'Paper',
      source_slug: 'paper-test-feed',
      tier: 'tier2',
      created_by: USER,
    })
  })

  it('stores the FINAL url after a redirect, so one feed cannot become two slugs', async () => {
    // https://gulfnews.com/feed answers 302 -> /stories.rss. Storing what was typed would give the
    // same feed two rows, two slugs and one set of articles.
    vi.mocked(safeFetch).mockImplementation(async (_url, _init, options) => {
      options?.onFinalUrl?.('https://paper.test/stories.rss')
      return response(rss(2))
    })
    const client = fakeClient({ workspace_feed_sources: { data: [feed({})], error: null } })

    await addWorkspaceFeed(client, { ...base, feedUrl: 'https://paper.test/feed' })

    expect(client.inserted[0]).toMatchObject({
      feed_url: 'https://paper.test/stories.rss',
      source_slug: 'paper-test-stories-rss',
    })
  })

  it('stores GLOBAL for a wire, keeping it out of every UAE workspace\'s idea-card pool', async () => {
    // feed-build selects candidates with a bare `.eq('jurisdiction', 'UAE')` for every UAE
    // workspace, regulated ones included. 'GLOBAL' matches no workspace tag; the routine reaches
    // the feed by source_slug instead, so nothing it needs is lost.
    vi.mocked(safeFetch).mockResolvedValue(response(rss(2)))
    const client = fakeClient({ workspace_feed_sources: { data: [feed({})], error: null } })

    await addWorkspaceFeed(client, {
      ...base,
      tier: 'global',
      jurisdiction: 'GLOBAL',
      feedUrl: 'https://wire.test/feed',
    })

    expect(client.inserted[0]).toMatchObject({ jurisdiction: 'GLOBAL', tier: 'global' })
  })

  it('defaults to THIS WORKSPACE\'s jurisdiction, not the constant UAE', async () => {
    // `feed_articles.jurisdiction` is a pool boundary: `buildFeedCardsForWorkspace` selects with a
    // bare `.eq('jurisdiction', feedJurisdictionTag(code))`. A non-AE client's own local paper
    // stored as 'UAE' is accepted, ingests nightly, and produces zero idea cards for the workspace
    // that added it — silently, forever. The default has to translate the same way the read does.
    vi.mocked(safeFetch).mockResolvedValue(response(rss(2)))

    const saudi = fakeClient({
      workspace_feed_sources: { data: [feed({})], error: null },
      compliance_workspace_config: { data: [{ jurisdiction: 'SA-CMA' }], error: null },
    })
    await addWorkspaceFeed(saudi, { ...base, feedUrl: 'https://paper.test/feed' })
    expect(saudi.inserted[0]).toMatchObject({ jurisdiction: 'SA-CMA' })
  })

  it('an AE regulator code still lands on UAE, the tag feed-build reads', async () => {
    vi.mocked(safeFetch).mockResolvedValue(response(rss(2)))
    const uae = fakeClient({
      workspace_feed_sources: { data: [feed({})], error: null },
      compliance_workspace_config: { data: [{ jurisdiction: 'AE-CMA' }], error: null },
    })
    await addWorkspaceFeed(uae, { ...base, feedUrl: 'https://paper.test/feed' })
    expect(uae.inserted[0]).toMatchObject({ jurisdiction: 'UAE' })
  })

  it('falls back to UAE for an unconfigured workspace, and normalises what an operator types', async () => {
    vi.mocked(safeFetch).mockResolvedValue(response(rss(2)))

    const noneGiven = fakeClient({ workspace_feed_sources: { data: [feed({})], error: null } })
    await addWorkspaceFeed(noneGiven, { ...base, feedUrl: 'https://paper.test/feed' })
    expect(noneGiven.inserted[0]).toMatchObject({ jurisdiction: 'UAE' })

    const lowercase = fakeClient({ workspace_feed_sources: { data: [feed({})], error: null } })
    await addWorkspaceFeed(lowercase, {
      ...base,
      jurisdiction: '  global ',
      feedUrl: 'https://paper.test/feed',
    })
    expect(lowercase.inserted[0]).toMatchObject({ jurisdiction: 'GLOBAL' })
  })

  it('adopts the BASELINE id when the client adds a feed the platform already ingests', async () => {
    // Otherwise the row is stored under `thenationalnews-com-…` while the articles are stored under
    // `the-national-business`, and the workspace reads an empty list forever.
    const { UAE_BASELINE_SOURCES } = await import('@/lib/feed/sources')
    const baselineFeed = UAE_BASELINE_SOURCES[0]
    vi.mocked(safeFetch).mockResolvedValue(response(rss(2)))
    const client = fakeClient({ workspace_feed_sources: { data: [feed({})], error: null } })

    await addWorkspaceFeed(client, { ...base, feedUrl: baselineFeed.url })

    expect((client.inserted[0] as { source_slug: string }).source_slug).toBe(baselineFeed.id)
  })
})

// ── listWorkspaceFeeds ─────────────────────────────────────────────────────

describe('listWorkspaceFeeds', () => {
  it('orders papers of record first — NOT alphabetically, which puts global on top', () => {
    // `.order('tier')` sorts the tier STRING, and 'global' < 'tier1' < 'tier2'. A client's feed
    // list would open with the international wires and bury the UAE dailies underneath them.
    const client = fakeClient({
      workspace_feed_sources: {
        data: [
          feed({ id: 'wire', tier: 'global', created_at: '2026-09-04T00:00:00Z' }),
          feed({ id: 'listings', tier: 'tier2', created_at: '2026-09-03T00:00:00Z' }),
          feed({ id: 'daily', tier: 'tier1', created_at: '2026-09-02T00:00:00Z' }),
        ],
        error: null,
      },
    })

    return listWorkspaceFeeds(client, WS).then((feeds) => {
      expect(feeds.map((f) => f.id)).toEqual(['daily', 'listings', 'wire'])
    })
  })

  it('asks the database for newest-first and keeps that order within a tier', async () => {
    const client = fakeClient({
      workspace_feed_sources: {
        data: [
          feed({ id: 'newer', tier: 'tier1', created_at: '2026-09-04T00:00:00Z' }),
          feed({ id: 'older', tier: 'tier1', created_at: '2026-09-01T00:00:00Z' }),
        ],
        error: null,
      },
    })

    const feeds = await listWorkspaceFeeds(client, WS)

    const order = client.calls.find((c) => c.method === 'order')
    expect(order!.args).toEqual(['created_at', { ascending: false }])
    // The tier sort must be STABLE, or equal tiers lose the newest-first order the DB just applied.
    expect(feeds.map((f) => f.id)).toEqual(['newer', 'older'])
  })

  it('sorts an unrecognised tier last rather than letting it lead the list', async () => {
    const client = fakeClient({
      workspace_feed_sources: {
        data: [
          feed({ id: 'weird', tier: 'archive' as never }),
          feed({ id: 'daily', tier: 'tier1' }),
        ],
        error: null,
      },
    })

    expect((await listWorkspaceFeeds(client, WS)).map((f) => f.id)).toEqual(['daily', 'weird'])
  })
})

// ── listFeedArticlesForWorkspace ───────────────────────────────────────────

describe('listFeedArticlesForWorkspace', () => {
  const ARTICLES = [
    { id: 'a1', source: 'paper-test-feed', source_url: 'https://paper.test/a/1', title: 'One', summary: 's', published_at: '2026-09-05T06:00:00Z', credibility: 0.8 },
    { id: 'a2', source: 'listings-test-feed', source_url: 'https://listings.test/a/2', title: 'Two', summary: 's', published_at: '2026-09-05T05:00:00Z', credibility: 0.6 },
  ]

  function clientWith(feeds: WorkspaceFeedSource[], articles = ARTICLES) {
    return fakeClient({
      workspace_feed_sources: { data: feeds, error: null },
      feed_articles: { data: articles, error: null },
    })
  }

  it('filters feed_articles by the workspace\'s ENABLED slugs — the only workspace boundary there is', async () => {
    const client = clientWith([
      feed({ id: 'f1', source_slug: 'paper-test-feed', enabled: true }),
      feed({ id: 'f2', source_slug: 'listings-test-feed', tier: 'tier2', enabled: true }),
      feed({ id: 'f3', source_slug: 'switched-off-feed', enabled: false }),
    ])

    await listFeedArticlesForWorkspace(client, { workspaceId: WS, sinceIso: '2026-09-03T00:00:00Z' })

    const inCall = client.calls.find((c) => c.table === 'feed_articles' && c.method === 'in')
    expect(inCall).toBeDefined()
    expect(inCall!.args[0]).toBe('source')
    // The disabled feed's slug must NOT be in the filter.
    expect(inCall!.args[1]).toEqual(['paper-test-feed', 'listings-test-feed'])
  })

  it('joins the tier of the feed each article came from', async () => {
    const client = clientWith([
      feed({ id: 'f1', source_slug: 'paper-test-feed', tier: 'tier1' }),
      feed({ id: 'f2', source_slug: 'listings-test-feed', tier: 'tier2' }),
    ])

    const rows = await listFeedArticlesForWorkspace(client, {
      workspaceId: WS,
      sinceIso: '2026-09-03T00:00:00Z',
    })

    expect(rows.map((r) => [r.id, r.tier])).toEqual([
      ['a1', 'tier1'],
      ['a2', 'tier2'],
    ])
  })

  it('windows on published_at AND falls back to created_at for dateless rows', async () => {
    // MEED publishes no <pubDate>, so every one of its rows lands with published_at NULL. A bare
    // `published_at >= since` drops all of them forever while the feed reads healthy.
    const client = clientWith([feed({})])
    await listFeedArticlesForWorkspace(client, { workspaceId: WS, sinceIso: '2026-09-03T00:00:00Z' })

    const orCall = client.calls.find((c) => c.table === 'feed_articles' && c.method === 'or')
    expect(orCall).toBeDefined()
    expect(String(orCall!.args[0])).toMatch(
      /published_at\.gte\."2026-09-03T00:00:00\.000Z".*published_at\.is\.null.*created_at\.gte\./,
    )
  })

  it('asks for the newest first and clamps the limit', async () => {
    const client = clientWith([feed({})])
    await listFeedArticlesForWorkspace(client, {
      workspaceId: WS,
      sinceIso: '2026-09-03T00:00:00Z',
      limit: 99_999,
    })

    const orderCalls = client.calls.filter((c) => c.table === 'feed_articles' && c.method === 'order')
    expect(orderCalls[0].args).toEqual(['published_at', { ascending: false, nullsFirst: false }])
    const limitCall = client.calls.find((c) => c.table === 'feed_articles' && c.method === 'limit')
    expect(limitCall!.args[0]).toBe(500)
  })

  it('returns nothing — and touches feed_articles at all — when no feed is enabled', async () => {
    const client = clientWith([feed({ enabled: false })])

    const rows = await listFeedArticlesForWorkspace(client, {
      workspaceId: WS,
      sinceIso: '2026-09-03T00:00:00Z',
    })

    expect(rows).toEqual([])
    expect(client.calls.some((c) => c.table === 'feed_articles')).toBe(false)
  })

  it('refuses a sinceIso that is not a date instead of silently reading everything', async () => {
    await expect(
      listFeedArticlesForWorkspace(clientWith([feed({})]), { workspaceId: WS, sinceIso: 'yesterday' }),
    ).rejects.toThrow(/not a date/)
  })
})

describe('feedTierForSlug', () => {
  const feeds = [
    feed({ source_slug: 'a', tier: 'tier1', enabled: true }),
    feed({ source_slug: 'b', tier: 'global', enabled: false }),
  ]

  it('reads the tier of an enabled feed', () => {
    expect(feedTierForSlug(feeds, 'a')).toBe('tier1')
  })

  it('is null for a disabled feed, an unknown slug and a null slug', () => {
    expect(feedTierForSlug(feeds, 'b')).toBeNull()
    expect(feedTierForSlug(feeds, 'nope')).toBeNull()
    expect(feedTierForSlug(feeds, null)).toBeNull()
  })
})

// ── enable / remove / stamping ─────────────────────────────────────────────

describe('setWorkspaceFeedEnabled and removeWorkspaceFeed', () => {
  it('scope every write by workspace AS WELL AS row id', async () => {
    const client = fakeClient({ workspace_feed_sources: { data: [feed({ enabled: false })], error: null } })
    await setWorkspaceFeedEnabled(client, { workspaceId: WS, feedId: 'f1', enabled: false })

    const eqs = client.calls.filter((c) => c.method === 'eq').map((c) => c.args[0])
    expect(eqs).toContain('id')
    expect(eqs).toContain('client_workspace_id')
  })

  it('report a row that does not belong to this workspace as absent, not as done', async () => {
    const empty = fakeClient({ workspace_feed_sources: { data: [], error: null } })
    expect(await setWorkspaceFeedEnabled(empty, { workspaceId: WS, feedId: 'other', enabled: true })).toBeNull()
    expect(await removeWorkspaceFeed(empty, { workspaceId: WS, feedId: 'other' })).toBe(false)
  })
})

describe('feedFetchStamp', () => {
  const now = new Date('2026-09-05T08:00:00.000Z')

  it('records the item count on success, because "ok" alone hides a feed going empty', () => {
    expect(feedFetchStamp({ ok: true, items: 12 }, now)).toEqual({
      last_fetched_at: '2026-09-05T08:00:00.000Z',
      last_fetch_status: 'ok: 12 items',
      last_fetch_error: null,
    })
  })

  it('distinguishes an empty feed from a failed one', () => {
    expect(feedFetchStamp({ ok: true, items: 0 }, now)).toMatchObject({
      last_fetch_status: 'empty: 0 items',
      last_fetch_error: 'feed parsed but contained 0 items',
    })
  })

  it('carries the fetch reason verbatim on failure', () => {
    expect(feedFetchStamp({ ok: false, reason: 'HTTP 200 but body is not a feed' }, now)).toMatchObject({
      last_fetch_status: 'failed',
      last_fetch_error: 'HTTP 200 but body is not a feed',
    })
  })
})

describe('stampWorkspaceFeedFetch', () => {
  const stamp = feedFetchStamp({ ok: true, items: 3 }, new Date('2026-09-05T08:00:00.000Z'))

  it('writes the stamp to every row sharing the feed', async () => {
    const client = fakeClient({
      workspace_feed_sources: { data: [{ id: 'f1' }, { id: 'f2' }], error: null },
    })
    expect(await stampWorkspaceFeedFetch(client, ['f1', 'f2'], stamp)).toBe(2)
    expect(client.updated[0]).toMatchObject({ last_fetch_status: 'ok: 3 items' })
  })

  it('swallows a write failure — a lost status line must not fail an ingest tick', async () => {
    const client = fakeClient({
      workspace_feed_sources: { data: null, error: { message: 'pooler exhausted' } },
    })
    expect(await stampWorkspaceFeedFetch(client, ['f1'], stamp)).toBe(0)
  })

  it('does nothing at all for a baseline-only feed', async () => {
    const client = fakeClient({})
    expect(await stampWorkspaceFeedFetch(client, [], stamp)).toBe(0)
    expect(client.calls).toHaveLength(0)
  })
})

describe('ENG-640 — paste a homepage and it just works', () => {
  const base = { workspaceId: WS, name: 'Paper', tier: 'tier1' as const, createdBy: USER }
  const page = (html = '<!DOCTYPE html><html><head><title>Home</title></head><body>hello</body></html>') =>
    response(html, { contentType: 'text/html' })

  beforeEach(() => vi.mocked(safeFetch).mockReset())

  it('⚠ a bot-walled homepage of a KNOWN publisher resolves to its catalogue feed', async () => {
    // bloomberg.com answers 403 to our reader and publishes a live feed. Before this, the client
    // read "blocks automated readers. Paste its feed address if you know it".
    vi.mocked(safeFetch)
      .mockResolvedValueOnce(response('', { status: 403 }))
      .mockResolvedValueOnce(response(rss(20)))
    const client = fakeClient({})

    const result = await addWorkspaceFeed(client, { ...base, feedUrl: 'https://www.bloomberg.com/' })

    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('unreachable')
    expect(result.discoveredFrom).toBe('https://www.bloomberg.com/')
    expect(result.discoveredTitle).toBe('Bloomberg (Markets)')
    const probed = vi.mocked(safeFetch).mock.calls.map(([url]) => String(url))
    expect(probed[1]).toBe('https://www.bloomberg.com/feeds/markets/news.rss')
  })

  it.each(['https://www.ndtv.com/', 'https://www.ndtv.com/rss'])(
    'ENG-998 — %s (403 to every server) is added as NDTV’s live FeedBurner feed',
    async (pasted) => {
      // Refused three times on production on 2026-10-01 ("this is a bug — NDTV is reputable").
      vi.mocked(safeFetch)
        .mockResolvedValueOnce(response('', { status: 403 }))
        .mockResolvedValueOnce(response(rss(20)))
      const client = fakeClient({})

      const result = await addWorkspaceFeed(client, { ...base, feedUrl: pasted })

      expect(result.ok).toBe(true)
      if (!result.ok) throw new Error('unreachable')
      expect(result.discoveredTitle).toBe('NDTV')
      const probed = vi.mocked(safeFetch).mock.calls.map(([url]) => String(url))
      expect(probed[1]).toBe('https://feeds.feedburner.com/ndtvnews-top-stories')
      expect((client.inserted[0] as { feed_url: string }).feed_url).toBe('https://feeds.feedburner.com/ndtvnews-top-stories')
    },
  )

  it('⚠ wsj.com refuses with the catalogue’s reason, not "paste its feed address"', async () => {
    vi.mocked(safeFetch).mockResolvedValueOnce(response('', { status: 401 }))
    const client = fakeClient({})

    const result = await addWorkspaceFeed(client, { ...base, feedUrl: 'https://www.wsj.com' })

    expect(result.ok).toBe(false)
    if (result.ok) throw new Error('unreachable')
    expect(result.reason).toMatch(/stopped updating in January 2025/)
    expect(result.reason).toMatch(/MarketWatch/)
    expect(result.reason).not.toMatch(/Paste its feed address/)
    // No guessing on a wall: one fetch, nothing more.
    expect(vi.mocked(safeFetch)).toHaveBeenCalledTimes(1)
  })

  it('⚠ a page with no feed tag on a KNOWN host uses the catalogue — finance.yahoo.com', async () => {
    vi.mocked(safeFetch)
      .mockResolvedValueOnce(page())
      .mockResolvedValueOnce(response(rss(50)))
    const client = fakeClient({})

    const result = await addWorkspaceFeed(client, { ...base, feedUrl: 'https://finance.yahoo.com' })

    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('unreachable')
    expect(result.discoveredTitle).toBe('Yahoo Finance')
    expect(String(vi.mocked(safeFetch).mock.calls[1][0])).toBe('https://finance.yahoo.com/news/rssindex')
  })

  it('a page with no feed tag on an UNKNOWN host tries the usual paths, in order, and stops at the first hit', async () => {
    vi.mocked(safeFetch)
      .mockResolvedValueOnce(page()) // https://paper.test/
      .mockResolvedValueOnce(response('', { status: 404 })) // /feed
      .mockResolvedValueOnce(response(rss(3))) // /feed/
    const client = fakeClient({})

    const result = await addWorkspaceFeed(client, { ...base, feedUrl: 'https://paper.test/' })

    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('unreachable')
    expect(result.discoveredFrom).toBe('https://paper.test/')
    expect(result.discoveredTitle).toBeNull()
    const probed = vi.mocked(safeFetch).mock.calls.map(([url]) => String(url))
    expect(probed).toEqual(['https://paper.test/', 'https://paper.test/feed', 'https://paper.test/feed/'])
  })

  it('common-path probing stops at the first wall', async () => {
    vi.mocked(safeFetch)
      .mockResolvedValueOnce(page())
      .mockResolvedValueOnce(response('', { status: 403 })) // /feed → a wall
    const client = fakeClient({})

    const result = await addWorkspaceFeed(client, { ...base, feedUrl: 'https://walled.test/' })

    expect(result.ok).toBe(false)
    if (result.ok) throw new Error('unreachable')
    expect(result.code).toBe('not_a_feed')
    // The page, one guess, no more — a host that walls /feed walls /rss.
    expect(vi.mocked(safeFetch)).toHaveBeenCalledTimes(2)
  })

  it('never probes more than the listed paths', async () => {
    vi.mocked(safeFetch).mockResolvedValue(response('', { status: 404 }))
    vi.mocked(safeFetch).mockResolvedValueOnce(page())
    const client = fakeClient({})

    await addWorkspaceFeed(client, { ...base, feedUrl: 'https://nothing.test/' })

    // 1 page + 6 paths.
    expect(vi.mocked(safeFetch)).toHaveBeenCalledTimes(7)
  })

  it('⚠ a feed that parses but stopped publishing is refused as abandoned — WSJ Markets', async () => {
    // HTTP 200, a feed root, 20 items, newest 2025-01-27. It used to be accepted and contribute
    // nothing to a morning, forever, with a status of "ok: 20 items".
    vi.mocked(safeFetch).mockResolvedValueOnce(response(rss(20, 'Mon, 27 Jan 2025 19:26:00 GMT')))
    const client = fakeClient({})

    const result = await addWorkspaceFeed(client, { ...base, feedUrl: 'https://feeds.a.dj.com/rss/RSSMarketsMain.xml' })

    expect(result.ok).toBe(false)
    if (result.ok) throw new Error('unreachable')
    expect(result.code).toBe('frozen_feed')
    expect(result.reason).toBe(
      'This feed hasn’t published anything since January 2025 — it looks abandoned. Try the site’s newer feed address, or pick a similar publication below.',
    )
    expect(client.inserted).toHaveLength(0)
  })

  it('a feed whose items carry NO dates is not judged abandoned — "no dates" is not "old"', async () => {
    // Wamda writes "EEST", which parses to nothing; Mint leaves <pubDate> empty. The ingest reads
    // them through created_at. Refusing them here would tell a client a live paper is dead.
    vi.mocked(safeFetch).mockResolvedValueOnce(response(rss(20, null)))
    const client = fakeClient({})

    const result = await addWorkspaceFeed(client, { ...base, feedUrl: 'https://www.wamda.com/feed' })
    expect(result.ok).toBe(true)
  })

  it('an item dated in the future counts as fresh, not as an error', async () => {
    // Finextra's feed carried an event dated two months ahead on 2026-09-14.
    vi.mocked(safeFetch).mockResolvedValueOnce(
      response(rss(5, new Date(Date.now() + 50 * 86_400_000).toUTCString())),
    )
    const result = await addWorkspaceFeed(fakeClient({}), { ...base, feedUrl: 'https://www.finextra.com/rss/headlines.aspx' })
    expect(result.ok).toBe(true)
  })

  it('the fetch stamp says how fresh the newest item is', () => {
    const now = new Date('2026-09-14T10:00:00.000Z')
    expect(feedFetchStamp({ ok: true, items: 20, newestAt: '2025-01-27T19:26:00.000Z' }, now).last_fetch_status)
      .toBe('ok: 20 items, newest 19 months ago')
    expect(feedFetchStamp({ ok: true, items: 54, newestAt: '2026-09-14T08:00:00.000Z' }, now).last_fetch_status)
      .toBe('ok: 54 items, newest today')
    expect(feedFetchStamp({ ok: true, items: 9, newestAt: '2026-09-13T08:00:00.000Z' }, now).last_fetch_status)
      .toBe('ok: 9 items, newest yesterday')
    expect(feedFetchStamp({ ok: true, items: 9, newestAt: '2026-09-09T08:00:00.000Z' }, now).last_fetch_status)
      .toBe('ok: 9 items, newest 5 days ago')
    // Unknown stays as it was — every reader matches on the prefix.
    expect(feedFetchStamp({ ok: true, items: 3, newestAt: null }, now).last_fetch_status).toBe('ok: 3 items')
  })
})
