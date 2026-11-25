/**
 * Reads one product link into ad facts. A normal browser fetch comes first
 * (og:title, og:image, JSON-LD Product). A shop that blocks that fetch is read
 * again by the existing scrape reader, then Jina. The brief writer matches
 * `/api/ai-videos/ugc-brief`. Nothing here is kept for the next call.
 */

import { callOpenRouter } from '@/lib/ai/openrouter'
import { buildSeedanceEnhanceSystemPrompt } from '@/lib/ai/seedance-enhance-prompt'
import { PROMPT_ENHANCER_MODEL } from '@/lib/ai/text-models'
import {
  parseUgcAdBrief,
  ugcBriefRejectionReason,
  ugcBriefRepairUserPrompt,
  ugcBriefSystemPrompt,
  ugcBriefUserPrompt,
  ugcReadFailureMessage,
  type UgcAdBrief,
} from '@/lib/ai/ugc-ad-brief'
import { factsFromPageTitle, factsFromUgcBrief, inferProductAdCategory, productCategoryCorpus, type AdProductFacts } from '@/lib/ads/ads-from-product-link'
import { checkRateLimit } from '@/lib/api/rate-limit'
import { createPastedLinkPageReader, type ProxiedPageRead } from '@/lib/ingest/proxied-page-read'
import { readPageThroughJina } from '@/lib/ingest/jina-page-read'
import { isSafeFetchRefusal, safeFetch, urlSafeToFetch, validateExternalURL } from '@/lib/net/safe-fetch'
import { parseProductJsonLd, readProductMeta, type ProductPageMeta } from '@/lib/studio/link-reader'
import { stripAdVideoForceFailQuery } from '@/lib/ads/force-ad-video-fail'
import { withoutCredentials } from '@/lib/studio/product-size'
import { fetchPageHtml, pageText } from '@/lib/studio/product-size-reader'
import { createServiceClient } from '@/lib/supabase/server'

const REPAIR_LATEST_MS = 60_000

export type ProductFactsResult = { ok: true; facts: AdProductFacts } | { ok: false; message: string }

type PageHtml = { html: string; url: string }

export type ProductReadDeps = {
  fetchHtml?: (url: string) => Promise<PageHtml | null>
  scrape?: (url: string) => Promise<ProxiedPageRead>
  readJina?: (url: string) => Promise<ProxiedPageRead>
  writeBrief?: (page: { title: string; excerpt: string }) => Promise<string | null>
  /** True when this https URL answers. Default is a short HEAD. */
  supportsHttps?: (url: string) => Promise<boolean>
}

type ProductCard = ProductPageMeta & { pageUrl: string; excerpt: string; jsonLd: string; labelText?: string }

const PACK_LABEL_MAX = 80
/** ENG-2132: how much of the page's own text the ad's benefit lines may draw on. */
const PAGE_TEXT_MAX = 1500

function shortPackLabel(value: string | undefined): string | undefined {
  const text = (value ?? '').replace(/\s+/g, ' ').trim()
  if (!text || text.length > PACK_LABEL_MAX) return undefined
  if (/[.!?]$/.test(text)) return undefined
  return text
}

/**
 * Exact short text printed on the pack, when the page states it.
 * A description sentence ("A face serum.") is not a label.
 */
export function readPackLabel(html: string): string | undefined {
  const meta = html.match(/<meta\b[^>]*(?:name|property)=["'](?:product:label|pack-label)["'][^>]*>/i)?.[0]
  const fromMeta = shortPackLabel(meta?.match(/\bcontent=["']([^"']+)["']/i)?.[1])
  if (fromMeta) return fromMeta
  const itemprop = html.match(/itemprop=["']alternateName["'][^>]*>\s*([^<]{1,80})</i)?.[1]
  const fromItem = shortPackLabel(itemprop)
  if (fromItem) return fromItem
  const found: string[] = []
  const take = (node: unknown) => {
    if (!node || typeof node !== 'object') return
    if (Array.isArray(node)) {
      node.forEach(take)
      return
    }
    const record = node as Record<string, unknown>
    for (const key of ['alternateName', 'slogan']) {
      if (typeof record[key] === 'string') {
        const label = shortPackLabel(record[key])
        if (label) found.push(label)
      }
    }
    for (const value of Object.values(record)) {
      if (value && typeof value === 'object') take(value)
    }
  }
  for (const script of html.matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      take(JSON.parse(script[1]))
    } catch {
      // A broken script is not a label.
    }
  }
  return found[0]
}

/** An http image URL rewritten to https, or null when it should stay as given. */
export function httpsImageCandidate(imageUrl: string): string | null {
  let parsed: URL
  try {
    parsed = new URL(imageUrl)
  } catch {
    return null
  }
  if (parsed.protocol !== 'http:') return null
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(parsed.hostname) || parsed.hostname.includes(':')) return null
  parsed.protocol = 'https:'
  const next = parsed.toString()
  try {
    validateExternalURL(next)
  } catch {
    return null
  }
  return next
}

/** Use https when the host answers on it. A miss keeps the http URL. */
export async function preferHttpsProductImage(
  imageUrl: string,
  supportsHttps: (url: string) => Promise<boolean>,
): Promise<string> {
  const candidate = httpsImageCandidate(imageUrl)
  if (!candidate) return imageUrl
  try {
    return (await supportsHttps(candidate)) ? candidate : imageUrl
  } catch {
    return imageUrl
  }
}

/** A https probe upgrades the image only on 2xx or 3xx. 403, 404 and 5xx keep http. */
export function httpsProbeUpgrades(status: number): boolean {
  return status >= 200 && status < 400
}

async function hostAnswersHttps(url: string): Promise<boolean> {
  try {
    const response = await safeFetch(url, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(4_000) })
    await response.body?.cancel().catch(() => {})
    return httpsProbeUpgrades(response.status)
  } catch {
    return false
  }
}

export const NO_PRODUCT_IMAGE = 'This page had no product image, so the ad was not quoted. Nothing was charged.'
export const PAGE_REFUSED = 'That page was refused, so the ad was not quoted. Nothing was charged.'

function httpUrl(raw: string): string | null {
  const clean = stripAdVideoForceFailQuery(withoutCredentials(raw.trim()))
  if (!clean) return null
  try {
    const parsed = new URL(clean)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
    return parsed.toString()
  } catch {
    return null
  }
}

/** Host and resolved addresses must be public before this URL is fetched or handed to a vendor. */
async function publicHttpUrl(raw: string): Promise<string | null> {
  const pageUrl = httpUrl(raw)
  if (!pageUrl || !(await urlSafeToFetch(pageUrl))) return null
  return pageUrl
}

function cardFrom(page: PageHtml): ProductCard {
  const meta = readProductMeta(page.html, page.url)
  const product = parseProductJsonLd(page.html)
  const jsonLd = [product?.name, product?.category, ...(product?.details ?? [])].filter(Boolean).join(' ')
  const text = pageText(page.html).replace(/\s+/g, ' ').trim().slice(0, 3500)
  const excerpt = [meta.description, text].filter(Boolean).join('\n').slice(0, 4000)
  const labelText = readPackLabel(page.html)
  return { ...meta, pageUrl: page.url, excerpt, jsonLd, ...(labelText ? { labelText } : {}) }
}

function complete(card: ProductCard | null): boolean {
  return Boolean(card?.name && card.imageUrl)
}

/** The first page in this call that has a name and an image. A later page cannot replace it. */
export function pickProductCard(pages: readonly PageHtml[]): ProductCard | null {
  let named: ProductCard | null = null
  for (const page of pages) {
    const card = cardFrom(page)
    if (complete(card)) return card
    if (card.name && !named) named = card
  }
  return named
}

async function defaultScrape(url: string, publisherId: string): Promise<ProxiedPageRead> {
  const service = await createServiceClient()
  const reader = createPastedLinkPageReader(
    { service, workspaceId: null, actorUserId: publisherId },
    'ugc_link_page_read',
  )
  return reader.read(url)
}

async function pageFromRead(read: ProxiedPageRead): Promise<PageHtml | null> {
  if (read.kind !== 'page') return null
  const landed = await publicHttpUrl(read.finalUrl)
  if (!landed) return null
  return { html: read.html, url: landed }
}

/** A product photo on a private host or address is not an image we can quote. Http is upgraded when the host answers on https. */
async function publicImage(card: ProductCard, supportsHttps: (url: string) => Promise<boolean>): Promise<ProductCard> {
  if (!card.imageUrl || !(await urlSafeToFetch(card.imageUrl))) return { ...card, imageUrl: null }
  const imageUrl = await preferHttpsProductImage(card.imageUrl, supportsHttps)
  if (imageUrl !== card.imageUrl && !(await urlSafeToFetch(imageUrl))) return card
  return { ...card, imageUrl }
}

async function briefFromPage(
  page: { title: string; excerpt: string },
  startedAt: number,
  writeBrief: ProductReadDeps['writeBrief'],
): Promise<UgcAdBrief | null> {
  const write = writeBrief ?? (async (next: { title: string; excerpt: string }) => {
    const system = ugcBriefSystemPrompt(buildSeedanceEnhanceSystemPrompt('2.5'))
    const call = (user: string) => callOpenRouter(system, user, {
      model: PROMPT_ENHANCER_MODEL,
      temperature: 0.2,
      maxTokens: 1800,
      timeout: 30_000,
      tag: 'ugc.brief',
    })
    let raw = await call(ugcBriefUserPrompt(next))
    if (!parseUgcAdBrief(raw) && Date.now() - startedAt < REPAIR_LATEST_MS) {
      raw = await call(ugcBriefRepairUserPrompt(next, raw, ugcBriefRejectionReason(raw)))
    }
    return raw
  })
  try {
    const raw = await write(page)
    return raw ? parseUgcAdBrief(raw) : null
  } catch {
    return null
  }
}

export async function readProductFacts(
  url: string,
  publisherId: string,
  deps: ProductReadDeps = {},
): Promise<ProductFactsResult> {
  const pageUrl = await publicHttpUrl(url)
  if (!pageUrl) return { ok: false, message: ugcReadFailureMessage('invalid_url') }

  const rateLimit = checkRateLimit(`mcp:make-ad:${publisherId}`, 8, 60_000)
  if (!rateLimit.allowed) {
    return { ok: false, message: `Too many page reads. Try again in ${rateLimit.retryAfterSec} seconds. Nothing was charged.` }
  }

  const fetchHtml = deps.fetchHtml ?? fetchPageHtml
  const scrape = deps.scrape ?? ((target: string) => defaultScrape(target, publisherId))
  const readJina = deps.readJina ?? readPageThroughJina
  const supportsHttps = deps.supportsHttps ?? hostAnswersHttps
  let named: ProductCard | null = null
  const consider = async (page: PageHtml | null): Promise<ProductCard | null> => {
    if (!page) return null
    const landed = await publicHttpUrl(page.url)
    if (!landed) return null
    const card = await publicImage(cardFrom({ ...page, url: landed }), supportsHttps)
    if (complete(card)) return card
    if (card.name && !named) named = card
    return null
  }
  // A safe-fetch refusal (private redirect, blocked port, connect-time private address) is final.
  // Vendors run only after an ordinary miss, such as a 403, a timeout, or an empty page.
  let direct: PageHtml | null = null
  try {
    direct = await fetchHtml(pageUrl)
  } catch (error) {
    if (isSafeFetchRefusal(error)) return { ok: false, message: PAGE_REFUSED }
    throw error
  }
  let card = await consider(direct)
  if (!card) card = await consider(await pageFromRead(await scrape(pageUrl)))
  if (!card) card = await consider(await pageFromRead(await readJina(pageUrl)))
  card = card ?? named
  if (!card?.name) {
    return { ok: false, message: ugcReadFailureMessage('blocked_both_readers', 'fetch_failed') }
  }

  const category = inferProductAdCategory(productCategoryCorpus({
    title: card.pageTitle,
    name: card.name,
    meta: card.description,
    jsonLd: [card.categoryText, card.jsonLd].filter(Boolean).join(' '),
    pageUrl: card.pageUrl,
  }), { name: card.name, category: card.categoryText, description: card.description })
  let facts: AdProductFacts | null = null
  if (card.excerpt) {
    const brief = await briefFromPage({ title: card.name, excerpt: card.excerpt }, Date.now(), deps.writeBrief)
    if (brief) facts = factsFromUgcBrief(brief)
  }
  if (!facts) facts = factsFromPageTitle(card.name)
  if (!facts) {
    return { ok: false, message: 'The page was read, but it had no product name. Nothing was charged.' }
  }
  return {
    ok: true,
    facts: {
      ...facts,
      product: card.name,
      ...(category ? { category } : {}),
      ...(card.imageUrl ? { imageUrl: card.imageUrl } : {}),
      ...(card.labelText ? { labelText: card.labelText } : {}),
      ...(card.excerpt ? { pageText: card.excerpt.slice(0, PAGE_TEXT_MAX) } : {}),
    },
  }
}
