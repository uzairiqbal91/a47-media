/**
 * ENG-1131 — an article read from its publisher's own RSS feed, for a site that blocks our readers.
 *
 * Berita Harian answers every article request from a server — ours and Apify's residential one —
 * with Cloudflare's "Just a moment…" page (7 Oct: three of berita ks's five picks died on it). Its
 * own feed, which our ingest reads every half hour, carries each article's FULL text in
 * `content:encoded`, down to the copyright line. Same publisher, same words, a door it leaves open.
 *
 * A feed holds only its newest ~50 items, which on these sites is 2.5–4 hours, so the ingest KEEPS
 * each full body when it first sees the item (`feed_article_bodies`, 3 days; 8 Oct: an article picked
 * at 04:00 UTC had left Berita Harian's feed by 07:33). The reader reads that kept copy first, then
 * the publisher's catalogued live feed (`knownPublisherForUrl`).
 *
 * Either way the text comes from the site the source is cited as: a body is kept only from a feed the
 * catalogue lists for the article's own publisher. Only an item whose link IS the article counts, and only a body long enough
 * to be the article: some feeds put a teaser in `content:encoded`, and a piece written from a teaser
 * cites words the article may not contain.
 */

import type { SupabaseClient } from '@supabase/supabase-js'

import { knownPublisherForUrl } from '@/lib/feed/known-publishers'
import { looksLikeFeed, parseFeedArticleBodies, readFeedBody } from '@/lib/feed/sources'
import { safeFetch } from '@/lib/net/safe-fetch'
import { createServiceClient } from '@/lib/supabase/service'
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

/** The body's plain text when it is the whole article, else null (too short, or a "read more" teaser). */
function fullArticleText(html: string): string | null {
  const text = plainText(html)
  return text.length < MIN_FEED_ARTICLE_CHARS || TEASER_ENDING.test(text) ? null : text
}

function articlePage(title: string, body: string): string {
  const safeTitle = escapeHtml(title)
  return `<!doctype html><html><head><title>${safeTitle}</title></head>`
    + `<body><article><h1>${safeTitle}</h1>\n<div>${body}</div></article></body></html>`
}

// ── Kept at ingest ─────────────────────────────────────────────────────────────────────────
/** How long a kept body can be read. A card's pieces are made the same day; 3 days spans a weekend. */
export const FEED_BODY_RETENTION_HOURS = 72
/** A body longer than this is not kept (no real article is; it would be a feed bug). */
const MAX_KEPT_HTML_CHARS = 200_000

/** A feed address compared without scheme, `www.` or a trailing slash. */
function feedAddress(url: string): string | null {
  try {
    const u = new URL(url)
    return `${u.hostname.toLowerCase().replace(/^www\./, '')}${u.pathname.replace(/\/+$/, '')}${u.search}`
  } catch {
    return null
  }
}

/**
 * May this feed vouch for this article's text? Only a feed the catalogue lists for the article's
 * own publisher (`knownPublisherForUrl`). A client-added feed is not enough: a feed on a shared or
 * file host can list links to other people's pages with made-up bodies (review of the ENG-1131 PR).
 */
export function feedServesArticleSite(feedUrl: string, articleUrl: string): boolean {
  const feed = feedAddress(feedUrl)
  if (!feed) return false
  return knownPublisherForUrl(articleUrl)?.feeds.some((known) => feedAddress(known.url) === feed) ?? false
}

export interface KeptFeedArticleBody {
  source_url: string
  article_key: string
  feed_url: string
  title: string | null
  html: string
  text_chars: number
}

/** The full article bodies in one fetched feed that may be kept (catalogued feed, full article). Pure. */
export function feedArticleBodiesToKeep(xml: string, feedUrl: string): KeptFeedArticleBody[] {
  const kept = new Map<string, KeptFeedArticleBody>()
  for (const body of parseFeedArticleBodies(xml)) {
    const key = articleKey(body.link)
    if (!key || kept.has(body.link) || body.html.length > MAX_KEPT_HTML_CHARS) continue
    if (!feedServesArticleSite(feedUrl, body.link)) continue
    const text = fullArticleText(body.html)
    if (!text) continue
    kept.set(body.link, { source_url: body.link, article_key: key, feed_url: feedUrl, title: body.title || null, html: body.html, text_chars: text.length })
  }
  return [...kept.values()]
}

/**
 * Keep the full bodies of one fetched feed that are not kept yet. Decided against what is already
 * kept, not against which feed rows are new this run: the article's row may have been stored first
 * by another feed, or an earlier keep may have failed. Never throws: the ingest must not fail over a copy.
 */
export async function keepFeedArticleBodies(service: SupabaseClient, feedUrl: string, xml: string): Promise<number> {
  try {
    const rows = feedArticleBodiesToKeep(xml, feedUrl)
    if (rows.length === 0) return 0
    const { data: existing, error: readError } = await service
      .from('feed_article_bodies')
      .select('source_url')
      .in('source_url', rows.map((row) => row.source_url))
    if (readError) throw new Error(readError.message)
    const have = new Set(((existing ?? []) as { source_url: string }[]).map((row) => row.source_url))
    const missing = rows.filter((row) => !have.has(row.source_url))
    if (missing.length === 0) return 0
    const { error } = await service.from('feed_article_bodies').upsert(missing, { onConflict: 'source_url', ignoreDuplicates: true })
    if (error) throw new Error(error.message)
    return missing.length
  } catch (err) {
    console.warn('[feed-article-read] keeping feed bodies failed', { feed: feedUrl, error: err instanceof Error ? err.message : String(err) })
    return 0
  }
}

/** Drop kept bodies past {@link FEED_BODY_RETENTION_HOURS}. Never throws. */
export async function pruneFeedArticleBodies(service: SupabaseClient, now: Date = new Date()): Promise<void> {
  try {
    const cutoff = new Date(now.getTime() - FEED_BODY_RETENTION_HOURS * 3_600_000).toISOString()
    const { error } = await service.from('feed_article_bodies').delete().lt('captured_at', cutoff)
    if (error) throw new Error(error.message)
  } catch (err) {
    console.warn('[feed-article-read] pruning kept feed bodies failed', { error: err instanceof Error ? err.message : String(err) })
  }
}

/** The kept-copy lookup's own deadline, inside the feed step's {@link FEED_ARTICLE_FETCH_TIMEOUT_MS}. */
const KEPT_LOOKUP_TIMEOUT_MS = 1_500

/** The kept copy of this article, or null (none, expired, or the lookup failed or was slow). Never throws. */
async function readKeptFeedArticle(url: string, key: string): Promise<ProxiedPageRead | null> {
  try {
    const service = await createServiceClient()
    const cutoff = new Date(Date.now() - FEED_BODY_RETENTION_HOURS * 3_600_000).toISOString()
    const { data, error } = await service
      .from('feed_article_bodies')
      .select('source_url, feed_url, title, html')
      .eq('article_key', key)
      .gte('captured_at', cutoff)
      .limit(5)
      .abortSignal(AbortSignal.timeout(KEPT_LOOKUP_TIMEOUT_MS))
    if (error) {
      console.warn('[feed-article-read] kept-body lookup failed', { url, error: error.message })
      return null
    }
    const row = ((data ?? []) as { source_url: string; feed_url: string; title: string | null; html: string }[])
      .find((candidate) => feedServesArticleSite(candidate.feed_url, url) && fullArticleText(candidate.html))
    if (!row) return null
    return { kind: 'page', html: articlePage(row.title ?? '', row.html), finalUrl: url }
  } catch (err) {
    console.warn('[feed-article-read] kept-body lookup failed', { url, error: err instanceof Error ? err.message : String(err) })
    return null
  }
}

/** Read one article from its publisher's own feed: the copy kept at ingest, then the live feed. Never throws, never charges. */
export async function readArticleFromPublisherFeed(url: string): Promise<ProxiedPageRead> {
  const startedAt = Date.now()
  const key = articleKey(url)
  if (!key) return { kind: 'unavailable' }
  const kept = await readKeptFeedArticle(url, key)
  if (kept) return kept

  const feeds = knownPublisherForUrl(url)?.feeds.slice(0, MAX_FEEDS_ASKED) ?? []
  if (feeds.length === 0) return { kind: 'unavailable' }

  // One deadline for the whole step (lookup included), not one per feed: this runs inside the
  // research tool's time budget, which reserved FEED_ARTICLE_FETCH_TIMEOUT_MS for it.
  const signal = AbortSignal.timeout(Math.max(1_000, FEED_ARTICLE_FETCH_TIMEOUT_MS - (Date.now() - startedAt)))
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
    if (!fullArticleText(item.html)) {
      console.warn('[feed-article-read] feed carries only a teaser', { url, chars: plainText(item.html).length })
      return { kind: 'refused', httpStatus: null }
    }
    return { kind: 'page', html: articlePage(item.title, item.html), finalUrl: url }
  }
  // Not in the feed any more (feeds carry the latest 10–50 items), or no feed answered.
  return { kind: 'refused', httpStatus: null }
}
