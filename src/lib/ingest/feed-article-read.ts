/**
 * ENG-1131 — an article read from its publisher's own RSS feed, for a site that blocks our readers.
 *
 * Berita Harian answers every article request from a server — ours and Apify's residential one —
 * with Cloudflare's "Just a moment…" page (7 Oct: three of berita ks's five picks died on it). Its
 * own feed, which our ingest reads every half hour, carries each article's FULL text in
 * `content:encoded`, down to the copyright line. Same publisher, same words, a door it leaves open.
 *
 * Only the publisher's catalogued feed is asked (`knownPublisherForUrl`), so the text always comes
 * from the site the source is cited as. Only an item whose link IS the article counts, and only a
 * body long enough to be the article: some feeds put a teaser in `content:encoded`, and a piece
 * written from a teaser cites words the article may not contain.
 */

import { knownPublisherForUrl } from '@/lib/feed/known-publishers'
import { looksLikeFeed, parseFeedArticleBodies, readFeedBody } from '@/lib/feed/sources'
import { safeFetch } from '@/lib/net/safe-fetch'
import type { ProxiedPageRead } from './proxied-page-read'

/** The whole feed step's deadline, across every feed asked. The ingest cron uses 10 s per feed. */
export const FEED_ARTICLE_FETCH_TIMEOUT_MS = 8_000
/** A publisher's feeds asked at most, default first. */
const MAX_FEEDS_ASKED = 2
/**
 * The least article text accepted from a feed. Higher than the barrier check's 200 on purpose: a
 * feed body is not a page, so nothing else stands between a teaser and the writer. Berita Harian's
 * shortest full article on 7 Oct was 750 characters.
 */
export const MIN_FEED_ARTICLE_CHARS = 500
/** How a feed says "the rest is on the site". Such a body is a teaser, whatever its length. */
const TEASER_ENDING = /(\[(?:…|\.\.\.|&#8230;)\]|read more|continue reading|baca seterusnya)\s*\.?\s*$/i

/** Tracking parameters a feed adds to its links; never part of which article it is. */
const TRACKING_PARAM = /^(utm_\w+|fbclid|gclid|mc_cid|mc_eid|ref|rss)$/i

/**
 * How two links are compared: host without `www.`, path without a trailing slash, and the query
 * minus tracking parameters, sorted. The query stays: on a `/?p=123` or `news.php?id=…` site it IS
 * the article (review of PR 1487 — dropping it matched every item in the feed). Null for a link with
 * no article path at all (a home page), which can never be matched to one item.
 */
export function articleKey(url: string): string | null {
  try {
    const u = new URL(url)
    const params = [...u.searchParams.entries()]
      .filter(([name]) => !TRACKING_PARAM.test(name))
      .map(([name, value]) => `${name}=${value}`)
      .sort()
    const path = u.pathname.replace(/\/+$/, '')
    if (!path && params.length === 0) return null
    return `${u.hostname.toLowerCase().replace(/^www\./, '')}${path}${params.length ? `?${params.join('&')}` : ''}`
  } catch {
    return null
  }
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function plainText(html: string): string {
  return html.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim()
}

/** Read one article from its publisher's own feed. Never throws, never charges. */
export async function readArticleFromPublisherFeed(url: string): Promise<ProxiedPageRead> {
  const key = articleKey(url)
  const feeds = knownPublisherForUrl(url)?.feeds.slice(0, MAX_FEEDS_ASKED) ?? []
  if (!key || feeds.length === 0) return { kind: 'unavailable' }

  // One deadline for the step, not one per feed: this runs inside the research tool's time budget.
  const signal = AbortSignal.timeout(FEED_ARTICLE_FETCH_TIMEOUT_MS)
  for (const feed of feeds) {
    let xml: string
    try {
      const res = await safeFetch(
        feed.url,
        {
          signal,
          headers: {
            'User-Agent': 'A47-Media-Workbench-FeedIngest/1.0',
            Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml, */*',
          },
        },
        { connectTimeIpCheck: true },
      )
      if (!res.ok) continue
      xml = await readFeedBody(res)
    } catch (err) {
      console.warn('[feed-article-read] feed fetch failed', { feed: feed.url, error: err instanceof Error ? err.message : String(err) })
      continue
    }
    if (!looksLikeFeed(xml)) continue

    const item = parseFeedArticleBodies(xml).find((body) => articleKey(body.link) === key)
    if (!item) continue
    const text = plainText(item.html)
    if (text.length < MIN_FEED_ARTICLE_CHARS || TEASER_ENDING.test(text)) {
      console.warn('[feed-article-read] feed carries only a teaser', { url, chars: text.length })
      return { kind: 'refused', httpStatus: null }
    }
    const title = escapeHtml(item.title)
    const html = `<!doctype html><html><head><title>${title}</title></head>`
      + `<body><article><h1>${title}</h1>\n<div>${item.html}</div></article></body></html>`
    return { kind: 'page', html, finalUrl: url }
  }
  // Not in the feed any more (feeds carry the latest 10–50 items), or no feed answered.
  return { kind: 'refused', httpStatus: null }
}
