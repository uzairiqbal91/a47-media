/** ENG-1131 — an article read from its publisher's own feed when the site blocks our readers. */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const safeFetchMock = vi.hoisted(() => vi.fn())
vi.mock('@/lib/net/safe-fetch', async (orig) => {
  const actual = await orig<typeof import('@/lib/net/safe-fetch')>()
  return { ...actual, safeFetch: (...a: unknown[]) => safeFetchMock(...a) }
})

/** ENG-1131 — `feed_article_bodies` as the reader sees it: rows by article_key, or a failing lookup. */
const kept = vi.hoisted(() => ({ rows: [] as Record<string, unknown>[], error: null as { message: string } | null }))
vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: async () => ({
    from: () => {
      const filters: Record<string, unknown> = {}
      const builder: Record<string, unknown> = {
        select: () => builder,
        eq: (column: string, value: unknown) => { filters[column] = value; return builder },
        gte: (column: string, value: unknown) => { filters[`${column}>=`] = value; return builder },
        limit: () => builder,
        abortSignal: async () => kept.error
          ? { data: null, error: kept.error }
          : {
            data: kept.rows.filter((row) => row.article_key === filters.article_key
              && String(row.captured_at) >= String(filters['captured_at>='])),
            error: null,
          },
      }
      return builder
    },
  }),
}))

import { articleKey, feedArticleBodiesToKeep, feedServesArticleSite, readArticleFromPublisherFeed } from '../feed-article-read'

const HMETRO = 'https://www.hmetro.com.my/mutakhir/2026/10/1420422/jerebu-makin-buruk-38-kawasan-catat-ipu-tidak-sihat'
import { parseFeedArticleBodies } from '@/lib/feed/sources'

const ARTICLE = 'https://www.bharian.com.my/berita/nasional/2026/10/1659654/jerebu-semua-sekolah-di-johor-ditutup'
const BODY = `<p>JOHOR BAHRU: Semua sekolah di Johor akan ditutup esok.</p><p>${'Keadaan jerebu semakin teruk di seluruh negeri. '.repeat(15)}</p><p>© New Straits Times Press (M) Bhd</p>`

function feedXml(items: { link: string; body?: string; description?: string }[]) {
  return `<?xml version="1.0"?><rss version="2.0"><channel>${items.map((i) => `<item><title>Jerebu: sekolah ditutup</title><link>${i.link}</link>`
    + `${i.description ? `<description><![CDATA[${i.description}]]></description>` : ''}`
    + `${i.body ? `<content:encoded><![CDATA[${i.body}]]></content:encoded>` : ''}</item>`).join('')}</channel></rss>`
}

function feedAnswers(xml: string, status = 200) {
  safeFetchMock.mockResolvedValue(new Response(xml, { status, headers: { 'content-type': 'application/rss+xml' } }))
}

beforeEach(() => {
  safeFetchMock.mockReset()
  kept.rows = []
  kept.error = null
})

describe('parseFeedArticleBodies', () => {
  it('keeps the full body with its paragraphs, and skips items that carry only a description', () => {
    const bodies = parseFeedArticleBodies(feedXml([{ link: ARTICLE, body: BODY }, { link: `${ARTICLE}-2`, description: 'A teaser' }]))
    expect(bodies).toHaveLength(1)
    expect(bodies[0]).toMatchObject({ link: ARTICLE, title: 'Jerebu: sekolah ditutup' })
    expect(bodies[0].html).toContain('<p>JOHOR BAHRU:')
  })
})

describe('readArticleFromPublisherFeed', () => {
  it('reads the article from Berita Harian\'s own feed, matched by link', async () => {
    feedAnswers(feedXml([{ link: `${ARTICLE}?utm_source=rss`, body: BODY }]))
    const read = await readArticleFromPublisherFeed(ARTICLE)
    expect(read.kind).toBe('page')
    if (read.kind !== 'page') return
    expect(read.finalUrl).toBe(ARTICLE)
    expect(read.html).toContain('Semua sekolah di Johor')
    expect(safeFetchMock.mock.calls[0][0]).toBe('https://www.bharian.com.my/feed')
  })

  it('refuses a teaser: too short, or ending "read more"', async () => {
    feedAnswers(feedXml([{ link: ARTICLE, body: '<p>Semua sekolah di Johor akan ditutup esok.</p>' }]))
    expect((await readArticleFromPublisherFeed(ARTICLE)).kind).toBe('refused')
    feedAnswers(feedXml([{ link: ARTICLE, body: `${BODY.slice(0, 700)} [&#8230;]` }]))
    expect((await readArticleFromPublisherFeed(ARTICLE)).kind).toBe('refused')
  })

  it('an article no longer in the feed, or a feed that is down, is refused', async () => {
    feedAnswers(feedXml([{ link: `${ARTICLE}-other`, body: BODY }]))
    expect((await readArticleFromPublisherFeed(ARTICLE)).kind).toBe('refused')
    feedAnswers('Service Unavailable', 503)
    expect((await readArticleFromPublisherFeed(ARTICLE)).kind).toBe('refused')
  })

  it('a site with no catalogued feed is not attempted at all', async () => {
    expect(await readArticleFromPublisherFeed('https://unknown-blog.example/post/1')).toEqual({ kind: 'unavailable' })
    expect(safeFetchMock).not.toHaveBeenCalled()
  })

  it('compares links without www, tracking parameters, fragment or a trailing slash', () => {
    expect(articleKey('https://www.bharian.com.my/a/b/?utm_source=rss#c')).toBe(articleKey('https://bharian.com.my/a/b'))
  })

  it('review of PR 1487 — a query-keyed article never matches another item in the feed', async () => {
    expect(articleKey('https://site.example/?p=456')).not.toBe(articleKey('https://site.example/?p=123'))
    expect(articleKey('https://site.example/')).toBeNull()
    feedAnswers(feedXml([{ link: 'https://www.bharian.com.my/?p=123', body: BODY }]))
    expect((await readArticleFromPublisherFeed('https://www.bharian.com.my/?p=456')).kind).toBe('refused')
  })
})

describe('ENG-1131 — the copy kept at ingest', () => {
  const keptRow = (over: Record<string, unknown> = {}) => ({
    source_url: ARTICLE,
    article_key: articleKey(ARTICLE),
    feed_url: 'https://www.bharian.com.my/feed',
    title: 'Jerebu: sekolah ditutup',
    html: BODY,
    captured_at: new Date().toISOString(),
    ...over,
  })

  it('8 Oct: an article that has LEFT the live feed is read from the kept copy, without asking the feed', async () => {
    kept.rows = [keptRow()]
    const read = await readArticleFromPublisherFeed(ARTICLE)
    expect(read.kind).toBe('page')
    if (read.kind !== 'page') return
    expect(read.finalUrl).toBe(ARTICLE)
    expect(read.html).toContain('Semua sekolah di Johor')
    expect(safeFetchMock).not.toHaveBeenCalled()
  })

  it('finds the kept copy from a cited link with tracking parameters or without www', async () => {
    kept.rows = [keptRow()]
    expect((await readArticleFromPublisherFeed(`${ARTICLE.replace('www.', '')}/?utm_source=fb`)).kind).toBe('page')
  })

  it('reads Harian Metro (8 Oct\'s first failure) from its kept copy', async () => {
    kept.rows = [keptRow({ source_url: HMETRO, article_key: articleKey(HMETRO), feed_url: 'https://www.hmetro.com.my/feed' })]
    expect((await readArticleFromPublisherFeed(HMETRO)).kind).toBe('page')
  })

  it('never uses a copy kept from a feed the catalogue does not list, nor an expired one', async () => {
    kept.rows = [keptRow({ feed_url: 'https://aggregator.example/feed' })]
    feedAnswers(feedXml([]))
    expect((await readArticleFromPublisherFeed(ARTICLE)).kind).toBe('refused')
    kept.rows = [keptRow({ captured_at: new Date(Date.now() - 80 * 3_600_000).toISOString() })]
    expect((await readArticleFromPublisherFeed(ARTICLE)).kind).toBe('refused')
  })

  it('a failed lookup falls back to the live feed', async () => {
    kept.error = { message: 'down' }
    feedAnswers(feedXml([{ link: ARTICLE, body: BODY }]))
    expect((await readArticleFromPublisherFeed(ARTICLE)).kind).toBe('page')
    expect(safeFetchMock).toHaveBeenCalledTimes(1)
  })

  it('keeps only full bodies, and only from the feed the catalogue lists for the article\'s publisher', () => {
    const xml = feedXml([
      { link: ARTICLE, body: BODY },
      { link: `${ARTICLE}-teaser`, body: '<p>Pendek.</p>' },
      { link: 'https://www.example.com/other/1', body: BODY },
    ])
    const rows = feedArticleBodiesToKeep(xml, 'https://www.bharian.com.my/feed')
    expect(rows.map((row) => row.source_url)).toEqual([ARTICLE])
    expect(rows[0]).toMatchObject({ article_key: articleKey(ARTICLE), feed_url: 'https://www.bharian.com.my/feed' })
    expect(rows[0].text_chars).toBeGreaterThanOrEqual(500)
    // The same items from a feed the catalogue does not list (a client-added one) are never kept.
    expect(feedArticleBodiesToKeep(xml, 'https://www.bharian.com.my/feed/other')).toEqual([])
  })

  it('review: a feed vouches only for its own catalogued publisher, never a shared or file host', () => {
    expect(feedServesArticleSite('https://bharian.com.my/feed/', 'https://www.bharian.com.my/a')).toBe(true)
    expect(feedServesArticleSite('https://www.hmetro.com.my/feed', HMETRO)).toBe(true)
    expect(feedServesArticleSite('https://www.bharian.com.my/feed', HMETRO)).toBe(false)
    expect(feedServesArticleSite('https://s3.amazonaws.com/attacker/feed.xml', 'https://victim.s3.amazonaws.com/news/x')).toBe(false)
    expect(feedServesArticleSite('https://gitlab.com/attacker/x/-/raw/main/feed.xml', 'https://about.gitlab.com/blog/x')).toBe(false)
  })
})
