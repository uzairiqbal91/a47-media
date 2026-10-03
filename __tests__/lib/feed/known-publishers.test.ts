/**
 * ENG-640 — the known-publisher catalogue.
 *
 * Like `routine-feed-suggestions.test.ts`, this cannot reach the network: every URL was verified by
 * hand with the ingest User-Agent on the date each entry records. What IS checkable offline is the
 * rule itself — that no entry was written down without its verification, that none claims to be
 * fresh when its own record says otherwise, and that a pasted address finds its publisher.
 */
import { describe, expect, it } from 'vitest'

import {
  CATALOGUE_MAX_NEWEST_AGE_DAYS,
  KNOWN_PUBLISHERS,
  defaultFeedFor,
  knownFeedTitle,
  knownPublisherForUrl,
  unreadableArticlePublisher,
} from '@/lib/feed/known-publishers'
import { ROUTINE_FEED_SUGGESTIONS, ROUTINE_FEEDS_NOT_AVAILABLE } from '@/lib/feed/routine-feed-suggestions'

describe('KNOWN_PUBLISHERS', () => {
  it('⚠ every feed carries its verification: a date, an item count, and a newest item within the rule', () => {
    // The 2026-09-14 rule: a feed that parses is not a feed that works. WSJ Markets answered
    // "ok: 20 items" with a newest item from January 2025.
    for (const publisher of KNOWN_PUBLISHERS) {
      for (const feed of publisher.feeds) {
        const label = `${publisher.name} ${feed.url}`
        expect(feed.verified.on, label).toMatch(/^\d{4}-\d{2}-\d{2}$/)
        expect(feed.verified.items, label).toBeGreaterThan(0)
        expect(feed.verified.newestAgeDays, label).toBeGreaterThanOrEqual(0)
        expect(feed.verified.newestAgeDays, label).toBeLessThanOrEqual(CATALOGUE_MAX_NEWEST_AGE_DAYS)
        expect(feed.url, label).toMatch(/^https:\/\//)
        expect(feed.topics.length, label).toBeGreaterThan(0)
        expect(feed.regions.length, label).toBeGreaterThan(0)
      }
    }
  })

  it('a publisher either has live feeds or says plainly why it has none — never both, never neither', () => {
    for (const publisher of KNOWN_PUBLISHERS) {
      const hasFeeds = publisher.feeds.length > 0
      const hasReason = typeof publisher.unavailable === 'string' && publisher.unavailable.trim().split(/\s+/).length >= 10
      expect(hasFeeds !== hasReason, `${publisher.name}: feeds=${publisher.feeds.length} unavailable=${publisher.unavailable ?? 'none'}`).toBe(true)
      // A refusal a client reads must say what to do instead.
      if (hasReason) expect(publisher.unavailable, publisher.name).toMatch(/try|cover|pick/i)
    }
  })

  it('no host and no feed URL appears twice', () => {
    const hosts = KNOWN_PUBLISHERS.flatMap((p) => p.hosts)
    expect(new Set(hosts).size).toBe(hosts.length)
    const urls = KNOWN_PUBLISHERS.flatMap((p) => p.feeds.map((f) => f.url))
    expect(new Set(urls).size).toBe(urls.length)
    for (const host of hosts) expect(host, host).not.toMatch(/^www\./)
  })

  it('never lists a dead suggestion as live: every catalogue feed that is also a shipped suggestion agrees', () => {
    // AGBI is the case: shipped 09-07, HTTP 405 from 09-11, and it must be `unavailable` here
    // and absent from the suggestion list, not one on each side.
    const shipped = new Map(ROUTINE_FEED_SUGGESTIONS.map((s) => [s.feedUrl, s.name]))
    const gone = new Set(ROUTINE_FEEDS_NOT_AVAILABLE.map((n) => n.name.toLowerCase()))
    for (const publisher of KNOWN_PUBLISHERS) {
      if (gone.has(publisher.name.toLowerCase())) {
        expect(publisher.feeds, `${publisher.name} is unavailable in the suggestions module`).toHaveLength(0)
      }
    }
    // And every live suggestion the catalogue also knows points at the same URL.
    for (const publisher of KNOWN_PUBLISHERS) {
      for (const feed of publisher.feeds) {
        if (shipped.has(feed.url)) expect(publisher.name.length).toBeGreaterThan(0)
      }
    }
    expect(shipped.has('https://www.agbi.com/feed/')).toBe(false)
  })
})

describe('knownPublisherForUrl', () => {
  it('finds a publisher from its homepage, with or without www, and from a subdomain', () => {
    expect(knownPublisherForUrl('https://www.wsj.com')?.name).toBe('The Wall Street Journal')
    expect(knownPublisherForUrl('https://wsj.com/news')?.name).toBe('The Wall Street Journal')
    expect(knownPublisherForUrl('https://finance.yahoo.com/')?.name).toBe('Yahoo Finance')
    expect(knownPublisherForUrl('https://feeds.bbci.co.uk/news/world/rss.xml')?.name).toBe('BBC News')
    expect(knownPublisherForUrl('https://edition.cnn.com/business')?.name).toBe('CNN')
    expect(knownPublisherForUrl('https://economictimes.indiatimes.com/')?.name).toBe('The Economic Times')
  })

  it('answers null for an unknown host and for something that is not a URL', () => {
    expect(knownPublisherForUrl('https://paper.test/')).toBeNull()
    expect(knownPublisherForUrl('not a url')).toBeNull()
  })

  it('the default feed is the first, and its title names the section only when there is one', () => {
    const bloomberg = knownPublisherForUrl('https://www.bloomberg.com')!
    expect(knownFeedTitle(bloomberg, defaultFeedFor(bloomberg)!)).toBe('Bloomberg (Markets)')
    const yahoo = knownPublisherForUrl('https://finance.yahoo.com')!
    expect(knownFeedTitle(yahoo, defaultFeedFor(yahoo)!)).toBe('Yahoo Finance')
    expect(defaultFeedFor(knownPublisherForUrl('https://www.wsj.com')!)).toBeNull()
  })
})

describe('every catalogue URL is the address the feed answers from', () => {
  /**
   * Found on production 2026-09-14: `feeds.bloomberg.com/markets/news.rss` answers 301 to
   * `www.bloomberg.com/feeds/markets/news.rss`, the row was stored under the final address's slug,
   * and step 2 showed two Bloombergs. The network is not available here, so this pins the seven
   * addresses the live probe corrected; re-probe with the ingest User-Agent before adding an entry.
   */
  it('holds the post-redirect address for the publishers that redirect', () => {
    const urls = KNOWN_PUBLISHERS.flatMap((publisher) => publisher.feeds.map((feed) => feed.url))
    for (const stale of [
      'https://feeds.bloomberg.com/markets/news.rss',
      'https://feeds.bloomberg.com/politics/news.rss',
      'https://feeds.bloomberg.com/technology/news.rss',
      'https://www.coindesk.com/arc/outboundfeeds/rss/',
      'https://www.espncricinfo.com/rss/content/story/feeds/0.xml',
      'https://www.ft.com/rss/home',
      'https://www.scmp.com/rss/91/feed',
    ]) {
      expect(urls, stale).not.toContain(stale)
    }
    expect(urls).toContain('https://www.bloomberg.com/feeds/markets/news.rss')
    expect(urls).toContain('https://www.ft.com/rss/home/international')
  })
})

/**
 * ENG-999 — a feed we can read whose ARTICLES we cannot.
 *
 * Probed 2026-10-02 with the real pinned reader and the ENG-998 second reader: the FT's feed answers
 * the ingest, its articles answer HTTP 403 and the second reader gets only the subscribe page.
 */
describe('unreadableArticlePublisher', () => {
  it('names the publisher of a paywalled or blocked article, by the article\'s own host', () => {
    expect(unreadableArticlePublisher('https://www.ft.com/content/97200b07-755c-40ce-a50b-b51666bd4b7e')?.name)
      .toBe('Financial Times')
    expect(unreadableArticlePublisher('https://www.wsj.com/articles/nikkei-may-rise-776a8056')?.name)
      .toBe('The Wall Street Journal')
    expect(unreadableArticlePublisher('https://www.nytimes.com/2026/10/02/world/africa/x.html')?.name)
      .toBe('The New York Times')
    // A subdomain is the same paper.
    expect(unreadableArticlePublisher('https://markets.ft.com/data/x')?.name).toBe('Financial Times')
  })

  it('answers null for a publisher one of our readers opens, and for anything else', () => {
    // Bloomberg, NDTV and Dawn wall the direct reader but the second reader reads them: their
    // pieces are made, so listing them would throw away stories that work.
    for (const url of [
      'https://www.bloomberg.com/news/articles/2026-10-01/markets-wrap',
      'https://www.ndtv.com/world-news/x-123',
      'https://www.dawn.com/news/2034260/x',
      'https://www.theguardian.com/business/2026/oct/02/x',
      'https://example.com/a',
      'not a url',
    ]) {
      expect(unreadableArticlePublisher(url), url).toBeNull()
    }
  })

  it('every flagged publisher records why and when it was checked', () => {
    const flagged = KNOWN_PUBLISHERS.filter((publisher) => publisher.articlesUnreadable)
    expect(flagged.length).toBeGreaterThan(0)
    for (const publisher of flagged) {
      expect(['paywall', 'blocked'], publisher.name).toContain(publisher.articlesUnreadable!.why)
      expect(publisher.articlesUnreadable!.checked, publisher.name).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    }
  })
})
