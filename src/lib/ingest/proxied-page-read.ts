/**
 * One page read through Apify's RAG Web Browser on a residential connection — the "second reader"
 * for a site that refuses a server (a firewall, a country block, a bot wall).
 *
 * Shared by Studio's link reader (ENG-829, which looks for the item's picture in the HTML) and the
 * chat's pasted-link reader (ENG-998, which extracts the article text with the verifier's own
 * extraction). Both only want the page's HTML back; what they do with it is theirs.
 *
 * Measured 2026-10-02 (runs WWU3nr9pb26xnKuTO, 1emd6D2VMaHwtorst): an NDTV article and a Lovin Dubai
 * article, both refused to a server, read in 9–12 s for $0.0021 each (one `fetch` event at $0.0019
 * plus the $0.000225 start fee). The per-read cap below is twenty times that.
 */

import { recordApifyCost, type CostSink } from '@/lib/clip-reel/fetch-instagram-clip'
import { apifyClient, hasApifyToken, runActorBounded } from '@/lib/ingest/apify'
import { isPrivateFetchTarget, urlSafeToFetch } from '@/lib/net/safe-fetch'
import type { OperatorBlockedPageReader } from '@/lib/ai/read-operator-url'
import { FEED_ARTICLE_FETCH_TIMEOUT_MS, readArticleFromPublisherFeed } from './feed-article-read'
import { JINA_READ_TIMEOUT_MS, readPageThroughJina } from './jina-page-read'

export const PROXIED_PAGE_ACTOR = 'apify/rag-web-browser'
/** Hard cap on what ONE proxied read may charge. About $0.002 measured; the cap leaves room for a retry inside the run. */
export const PROXIED_PAGE_MAX_CHARGE_USD = 0.05

/** Languages a `/xx-yy/` locale path names, so the other half is the country. */
const LOCALE_LANGUAGES = new Set(['en', 'ar', 'fr', 'de', 'es', 'it', 'pt', 'nl', 'ru', 'zh', 'ja', 'ko', 'tr', 'pl', 'sv', 'da', 'fi', 'nb', 'cs', 'el', 'he', 'hi', 'ur', 'fa', 'ro', 'hu', 'th', 'vi'])
/** Country domains sold as vanity names (bit.ly, notion.so): they say nothing about the shop's country. */
const VANITY_TLDS = new Set(['io', 'co', 'ai', 'me', 'tv', 'gg', 'to', 'fm', 'gl', 'sh', 'cc', 'ly', 'so', 'ws', 'la', 'im', 'ac', 'gd', 'nu', 'tk'])
/** Regions that are not countries: the proxy has no IPs "in" them. */
const NOT_COUNTRIES = new Set(['EU', 'EZ', 'UN', 'ZZ', 'QO'])
const REGION_NAMES = new Intl.DisplayNames(['en'], { type: 'region', fallback: 'none' })

function countryCode(code: string): string | null {
  const upper = code.toLowerCase() === 'uk' ? 'GB' : code.toUpperCase()
  return /^[A-Z]{2}$/.test(upper) && !NOT_COUNTRIES.has(upper) && REGION_NAMES.of(upper) ? upper : null
}

/**
 * Country for a proxied read, from the page's address: a locale path (`/en-ae/`, or Apple's
 * country-first `/ae-ar/`) or a country domain like `.ae`. Null lets the proxy pick any country.
 */
export function proxyCountryFor(url: string): string | null {
  try {
    const u = new URL(url)
    const locale = u.pathname.match(/^\/([a-z]{2})[-_]([a-z]{2})(?:\/|$)/i)
    if (locale) {
      const [first, second] = [locale[1].toLowerCase(), locale[2].toLowerCase()]
      const country = countryCode(LOCALE_LANGUAGES.has(first) || !LOCALE_LANGUAGES.has(second) ? second : first)
      if (country) return country
    }
    const tld = u.hostname.split('.').pop()?.toLowerCase() ?? ''
    return VANITY_TLDS.has(tld) ? null : countryCode(tld)
  } catch {
    return null
  }
}

export type ProxiedPageRead =
  /** The page answered 200 and we hold its HTML. `finalUrl` is where it landed after redirects. */
  | { kind: 'page'; html: string; finalUrl: string }
  /** The page is gone (404/410) — a fact about the link, not a refusal. */
  | { kind: 'not_found' }
  /** The second reader was refused too, or came back with nothing usable. */
  | { kind: 'refused'; httpStatus: number | null }
  /**
   * The run's outcome is unknown (it may still settle, or its result could not be fetched). It may
   * have been charged, so this is never a reason to start another paid read.
   */
  | { kind: 'unfinished' }
  /** No Apify token on this deployment, so nothing was attempted and nothing was charged. */
  | { kind: 'unavailable' }

export interface ProxiedPageReadOptions {
  /** Where the run's cost is recorded. Absent, nothing is recorded (the run is still capped). */
  sink?: CostSink
  /** `workspace_cost_ledger.operation` for the run. */
  operation: string
  /** The actor run's own timeout. */
  timeoutSecs: number
  /** How long we wait for it before aborting. */
  waitMs: number
  /**
   * Exit country when the address names none. Absent, the proxy picks any country — fine for a shop,
   * but a news site read from an EU exit can answer with a cookie-consent page instead of the article.
   */
  defaultCountry?: string
}

/** Read one page through the residential proxy. Never throws. */
export async function readPageThroughProxy(pageUrl: string, opts: ProxiedPageReadOptions): Promise<ProxiedPageRead> {
  if (!hasApifyToken()) return { kind: 'unavailable' }
  if (await isPrivateFetchTarget(pageUrl)) return { kind: 'refused', httpStatus: null }
  const country = proxyCountryFor(pageUrl) ?? opts.defaultCountry ?? null
  let item: { html?: unknown; crawl?: { httpStatusCode?: unknown }; metadata?: { redirectedUrl?: unknown } }
  try {
    const run = await runActorBounded(
      PROXIED_PAGE_ACTOR,
      {
        query: pageUrl,
        outputFormats: ['html'],
        // The page as served: Studio's product data lives in scripts and meta, and the article
        // reader runs its own extraction over the same HTML a direct fetch would have given it.
        removeElementsCssSelector: '',
        htmlTransformer: 'none',
        requestTimeoutSecs: 40,
        maxRequestRetries: 1,
        proxyConfiguration: { useApifyProxy: true, apifyProxyGroups: ['RESIDENTIAL'], ...(country ? { apifyProxyCountry: country } : {}) },
      },
      { timeoutSecs: opts.timeoutSecs, waitMs: opts.waitMs, maxChargeUsd: PROXIED_PAGE_MAX_CHARGE_USD },
    )
    // Recorded whatever the outcome: Apify bills a run that found nothing all the same.
    await recordApifyCost(opts.sink, run, opts.operation)
    if (run.status !== 'SUCCEEDED' || !run.datasetId) {
      console.error('[proxied-page-read] run did not finish', { runId: run.runId, status: run.status, indeterminate: run.indeterminate ?? false })
      // A run that may still settle is not a refusal; saying so would invite a second paid read.
      return run.indeterminate ? { kind: 'unfinished' } : { kind: 'refused', httpStatus: null }
    }
    const { items } = await apifyClient().dataset(run.datasetId).listItems({ limit: 1 })
    item = (items[0] ?? {}) as typeof item
  } catch (err) {
    // The run may have started (and been charged) before this: stop, never "try again".
    console.error('[proxied-page-read] read failed', { url: pageUrl, error: err instanceof Error ? err.message : String(err) })
    return { kind: 'unfinished' }
  }
  const status = typeof item.crawl?.httpStatusCode === 'number' ? item.crawl.httpStatusCode : null
  if (status === 404 || status === 410) return { kind: 'not_found' }
  if (typeof item.html !== 'string' || !item.html || status !== 200) return { kind: 'refused', httpStatus: status }
  const finalUrl = typeof item.metadata?.redirectedUrl === 'string' ? item.metadata.redirectedUrl : pageUrl
  if (!(await urlSafeToFetch(finalUrl))) return { kind: 'refused', httpStatus: status }
  return { kind: 'page', html: item.html, finalUrl }
}

/**
 * ENG-998 — the second reader for a link the operator pasted into chat, bound to the workspace's
 * cost ledger. Shorter deadline than Studio's: it runs inside the research tool's own time budget,
 * and the two measured reads finished in 9–12 s.
 */
export function createPastedLinkPageReader(sink?: CostSink, operation = 'chat_link_page_read'): OperatorBlockedPageReader {
  return {
    // A US exit when the address names no country: no EU cookie-consent wall in place of the article.
    read: (url) => readPageThroughProxy(url, { sink, operation, timeoutSecs: 45, waitMs: 40_000, defaultCountry: 'US' }),
    // ENG-1131 — both free, tried in this order when Apify did not get the article: the publisher's
    // own feed (Berita Harian's carries every article in full), then Jina Reader.
    fallbacks: [
      { via: 'feed', read: readArticleFromPublisherFeed, budgetMs: FEED_ARTICLE_FETCH_TIMEOUT_MS },
      { via: 'jina', read: readPageThroughJina, budgetMs: JINA_READ_TIMEOUT_MS },
    ],
  }
}
