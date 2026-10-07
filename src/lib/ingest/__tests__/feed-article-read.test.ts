/** ENG-1131 — an article read from its publisher's own feed when the site blocks our readers. */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const safeFetchMock = vi.hoisted(() => vi.fn())
vi.mock('@/lib/net/safe-fetch', async (orig) => {
  const actual = await orig<typeof import('@/lib/net/safe-fetch')>()
  return { ...actual, safeFetch: (...a: unknown[]) => safeFetchMock(...a) }
})

import { articleKey, readArticleFromPublisherFeed } from '../feed-article-read'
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
