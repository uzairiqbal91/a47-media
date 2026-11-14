/**
 * Studio's link reader (ENG-829). A link pasted into the prompt becomes a reference picture of the
 * thing it points at, plus what the page says about it (name, brand, colour, material), so a prompt
 * like "this dress but in purple" gets the exact dress, not a guess.
 *
 * One reader per kind of link, all existing ones reused: Amazon through Apify (Amazon answers a
 * plain fetch with a robot check), Instagram/Facebook/Threads through the social-post resolver,
 * X through its syndication feed, YouTube and TikTok through their public thumbnails, a direct
 * picture as itself, and any other page through its product data or share image.
 *
 * A link that cannot be read is a refusal with a plain reason, never a words-only fallback: the
 * person asked for THAT item, and a model guessing at it from the prompt is the failure to avoid.
 */

import * as cheerio from 'cheerio'
import sharp from 'sharp'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database, Json } from '@/types/database'
import { fetchExternalImageBytes } from '@/lib/agent/read-image-url'
import { recordApifyCost, type CostSink } from '@/lib/clip-reel/fetch-instagram-clip'
import { fetchXPost } from '@/lib/ai/x-post'
import { looksLikeLogoUrl, parseOgImage } from '@/lib/content/source-image'
import { validateExternalURL } from '@/lib/net/safe-fetch'
import { apifyClient, hasApifyToken, runActorBounded } from '@/lib/ingest/apify'
import { readPageThroughProxy } from '@/lib/ingest/proxied-page-read'
import { isResolvableSocialPost, resolveSocialPostMedia, SOCIAL_READ_UNCONFIGURED, socialVendorsConfigured } from '@/lib/ingest/social-post-media'
import { fetchYouTubeVideoInfo, youTubeVideoId } from '@/lib/ingest/youtube-metadata'
import { safeFetch } from '@/lib/net/safe-fetch'
import { SIZE_PHOTO_WORDS } from '@/lib/studio/product-size-reader'
import { linkSite } from './links'
import { saveUploadedReference } from './storage'

export { proxyCountryFor } from '@/lib/ingest/proxied-page-read'

type Service = SupabaseClient<Database>
type AssetRow = Database['public']['Tables']['studio_assets']['Row']

export type LinkFailure = 'invalid' | 'unsupported' | 'blocked' | 'not_found' | 'no_image' | 'unreadable' | 'unfinished'

/** What the page said about the item. Stored on the picture as `link_meta`. */
export interface LinkFacts {
  url: string
  site: string
  title: string | null
  /** Short "Label: value" lines, e.g. "Colour: beige", "Material: 100% linen". */
  details: string[]
}

export type LinkRead =
  | { ok: true; imageUrls: string[]; facts: LinkFacts }
  | { ok: false; reason: LinkFailure; message: string }

const BROWSER_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0 Safari/537.36'
const PAGE_TIMEOUT_MS = 15_000
const MAX_PAGE_BYTES = 2_000_000
const AMAZON_ACTOR = 'junglee/amazon-crawler'
/** About $0.005 a product; the cap covers the actor's start fee and one result with room. */
const AMAZON_MAX_CHARGE_USD = 0.05
/**
 * Answers that mean "not for you", not "not here": worth one read from a shopper's connection.
 * Not 401: a login wall refuses a shopper too. ENG-1194 — 418 too: Under Armour answers a server with "I'm a teapot".
 */
const BLOCKING_STATUSES = new Set([403, 418, 429, 451, 503])
/** A robot check, not a page. Not a reCAPTCHA script, which any contact form loads. */
const ROBOT_CHECK = /(?<!re)captcha|robot check|automated access|are you a (human|robot)|verify you are (a )?human/i

/** Formats the byte check accepts. An `.avif` link is read as a page and refused with its reason. */
const IMAGE_PATH = /\.(jpe?g|png|webp|gif)(\?|#|$)/i
const VIDEO_PATH = /\.(mp4|mov|m4v|webm)(\?|#|$)/i
const AMAZON_HOST = /(^|\.)amazon\.[a-z.]{2,6}$|^(amzn\.to|amzn\.eu|amzn\.asia|a\.co)$/i

function failure(reason: LinkFailure, site: string, platform?: string): LinkRead {
  // Every way forward includes taking the link out: while it stays in the idea, Studio reads it again.
  const instead = 'Take the link out of your idea and upload a screenshot of the item instead.'
  const messages: Record<LinkFailure, string> = {
    invalid: 'That doesn’t look like a web link. Check it, or take it out of your idea.',
    unsupported: `Studio can’t use a video link as a picture yet. ${instead}`,
    blocked: `${site} didn’t let Studio read that page. ${instead}`,
    not_found: `That ${site} page doesn’t open (it may have been removed). Check the link, or take it out and upload a screenshot instead.`,
    no_image: `Studio opened the ${site} page but found no picture of the item on it. ${instead}`,
    unreadable: `Studio couldn’t read that ${platform ?? site} link — it may be private, removed, or slow to answer. Try again, or take the link out and upload a screenshot instead.`,
    unfinished: `Studio didn’t finish reading that ${platform ?? site} page in time, so it stopped rather than guess. ${instead}`,
  }
  return { ok: false, reason, message: messages[reason] }
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }

/** Page text arrives HTML-escaped ("Men&#39;s"); the facts are read by people and a model. */
function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code: string) => {
    if (code[0] === '#') {
      const n = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10)
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : whole
    }
    return ENTITIES[code.toLowerCase()] ?? whole
  })
}

function clip(text: string | null | undefined, max: number): string | null {
  const clean = decodeEntities((text ?? '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim()
  if (!clean) return null
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean
}

function asText(value: unknown): string | null {
  if (typeof value === 'string') return value
  if (value && typeof value === 'object' && typeof (value as { name?: unknown }).name === 'string') return (value as { name: string }).name
  return null
}

function asImageList(value: unknown): string[] {
  const out: string[] = []
  for (const item of Array.isArray(value) ? value : [value]) {
    const url = typeof item === 'string' ? item : item && typeof item === 'object' ? (item as { url?: unknown; contentUrl?: unknown }).url ?? (item as { contentUrl?: unknown }).contentUrl : null
    if (typeof url === 'string' && /^https?:\/\//i.test(url)) out.push(url)
  }
  return out
}

interface ProductData {
  name: string | null
  images: string[]
  details: string[]
  category: string | null
}

function asCategory(value: unknown): string | null {
  if (typeof value === 'string') return clip(value, 120)
  if (Array.isArray(value)) {
    for (const item of value) {
      const text = asCategory(item)
      if (text) return text
    }
    return null
  }
  return clip(asText(value), 120)
}

/** The schema.org Product in a page's JSON-LD, which shops publish for search engines. */
export function parseProductJsonLd(html: string): ProductData | null {
  const blocks = html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)
  for (const [, raw] of blocks) {
    let parsed: unknown
    try {
      parsed = JSON.parse(raw.trim())
    } catch {
      continue
    }
    const queue: unknown[] = [parsed]
    while (queue.length > 0) {
      const node = queue.shift()
      if (Array.isArray(node)) {
        queue.push(...node)
        continue
      }
      if (!node || typeof node !== 'object') continue
      const o = node as Record<string, unknown>
      if (Array.isArray(o['@graph'])) queue.push(...o['@graph'])
      const types = Array.isArray(o['@type']) ? o['@type'] : [o['@type']]
      if (!types.some((t) => t === 'Product' || t === 'ProductGroup')) continue
      const details = [
        asText(o.brand) ? `Brand: ${asText(o.brand)}` : null,
        asText(o.color) ? `Colour: ${asText(o.color)}` : null,
        asText(o.material) ? `Material: ${asText(o.material)}` : null,
        clip(asText(o.description), 240) ? `Description: ${clip(asText(o.description), 240)}` : null,
      ].filter((d): d is string => d !== null)
      return {
        name: clip(asText(o.name), 160),
        images: asImageList(o.image),
        details,
        category: asCategory(o.category),
      }
    }
  }
  return null
}

/**
 * Page meta, read with a real HTML parser (as `extract-text.ts` does): attribute order, both quote
 * styles and apostrophes ("Women's Linen Shirt") in linear time. Hand-rolled patterns here once
 * backtracked for minutes on a one-line page and read across tags into a neighbour's content.
 * An empty value counts as absent, so the next source is tried.
 */
function pageMeta(html: string): {
  title: string | null
  shareTitle: string | null
  documentTitle: string | null
  description: string | null
  itemImages: string[]
  namedImages: string[]
  galleryImages: string[]
  namedShareImage: string | null
} {
  const $ = cheerio.load(html)
  const content = (selector: string): string | null => $(selector).first().attr('content')?.trim() || null
  const title = content('meta[property="og:title"]') ?? content('meta[name="twitter:title"]') ?? ($('title').first().text().trim() || null)
  const item = productMicrodata($)
  // Shops without JSON-LD often mark the product up as microdata, and lazy-load its photo in an
  // <img> whose alt is the product's name (Spinneys does both).
  const name = (item.name ?? title?.split(/ [-|–] /)[0] ?? '').trim()
  const named = name ? $('img').toArray().filter((el) => ($(el).attr('alt') ?? '').trim().toLowerCase() === name.toLowerCase()) : []
  const namedImages = named.map((el) => imageSource((n) => $(el).attr(n))).filter((src): src is string => src !== null)
  return {
    // A photo named after the item confirms the name without the shop's " - Site Name" suffix.
    title: item.name ?? (namedImages.length > 0 ? name : title),
    shareTitle: title,
    documentTitle: ($('title').first().text().trim() || null),
    description: content('meta[property="og:description"]') ?? content('meta[name="description"]'),
    itemImages: item.images,
    namedImages,
    galleryImages: galleryImages($),
    // ENG-1194 — Under Armour writes its share image as `name="og:image"`.
    namedShareImage: content('meta[name="og:image"]'),
  }
}

/**
 * ENG-1194 — a shop's gallery, last after its product data and share image: `<img itemprop="image">`
 * outside a typed Product (Under Armour; Apify's copy of a page keeps no <head>, so this is all it
 * has) and WooCommerce's full-size `data-large_image` (BotolHub). Size-chart photos are the size reader's, not the item.
 */
function galleryImages($: cheerio.CheerioAPI): string[] {
  return $('img[itemprop~="image"], img[data-large_image]')
    .toArray()
    // A photo inside a typed Product is that Product's (`productMicrodata`); a list of them is a category
    // page. An untyped `itemscope` is only theme markup (BotolHub wraps its whole product in one).
    .filter((el) => !$(el).parents('[itemtype]').toArray().some((p) => /schema\.org\/Product/i.test($(p).attr('itemtype') ?? '')))
    .filter((el) => !SIZE_PHOTO_WORDS.test(`${$(el).attr('data-large_image') ?? $(el).attr('src') ?? ''} ${$(el).attr('alt') ?? ''}`))
    .map((el) => $(el).attr('data-large_image')?.trim() || imageSource((n) => $(el).attr(n)))
    .filter((src): src is string => src !== null)
}

/**
 * The name and photos of a page's one schema.org Product in microdata, read from its own
 * properties only: not a breadcrumb's, brand's or review's name nested inside it. A page with
 * several Products is a list (a category page a retired product redirected to), so it has none.
 */
function productMicrodata($: cheerio.CheerioAPI): { name: string | null; images: string[] } {
  const products = $('[itemscope][itemtype]').filter((_, el) => /schema\.org\/Product(Group)?(\s|$)/i.test($(el).attr('itemtype') ?? ''))
  if (products.length !== 1) return { name: null, images: [] }
  const product = products.first()
  const own = (prop: string) => product.find(`[itemprop~="${prop}"]`).filter((_, el) => $(el).parent().closest('[itemscope]').is(product))
  const nameEl = own('name').first()
  const name = (nameEl.attr('content') ?? nameEl.text()).trim() || null
  const images = own('image')
    .toArray()
    .map((el) => (el.tagName === 'img' ? imageSource((n) => $(el).attr(n)) : ($(el).attr('content') ?? $(el).attr('href') ?? '').trim() || null))
    .filter((src): src is string => src !== null)
  return { name, images }
}

/** A lazy-loaded <img>'s real photo: its data-src, not the spinner in its src. Never a vector icon. */
function imageSource(attr: (name: string) => string | undefined): string | null {
  const src = ['data-src', 'data-original', 'src'].map((name) => attr(name)?.trim()).find((s) => !!s)
  return src && !/\.svg(\?|$)/i.test(src) ? src : null
}

/**
 * A page that refuses a server (a firewall, a country block, a robot check) read once more through
 * Apify's RAG Web Browser on a residential connection in the page's own country. `pageUrl` is where
 * the refusal came from, after any short-link redirect. `refused` is the answer when that read
 * gets no further.
 */
async function readThroughProxy(pageUrl: string, url: string, site: string, refused: LinkRead, sink: CostSink | undefined): Promise<LinkRead> {
  const read = await readPageThroughProxy(pageUrl, { sink, operation: 'studio_link_page_read', timeoutSecs: 90, waitMs: 85_000 })
  switch (read.kind) {
    case 'page':
      return parsePage(read.html.slice(0, MAX_PAGE_BYTES), read.finalUrl, url, site)
    case 'not_found':
      return failure('not_found', site)
    case 'unfinished':
      return failure('unfinished', site)
    default:
      return refused
  }
}

/** A product photo that is really "no photo": a shop's grey placeholder, default picture or lazy-load spinner. */
const PLACEHOLDER_IMAGE = /(placeholder|no[-_]?image|noimage|default[-_]?(product|image)|image[-_]?coming|lazy[-_]?load|^(blank|spacer|loader|loading|transparent|pixel)\.(gif|png)$)/i

function isPlaceholderImage(url: string): boolean {
  try {
    return PLACEHOLDER_IMAGE.test(new URL(url).pathname.split('/').pop() ?? '')
  } catch {
    return false
  }
}

async function readCappedText(res: Response): Promise<string> {
  const reader = res.body?.getReader()
  if (!reader) return ''
  const decoder = new TextDecoder()
  let text = ''
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done || !value) break
    total += value.length
    text += decoder.decode(value, { stream: true })
    if (total >= MAX_PAGE_BYTES) {
      await reader.cancel().catch(() => {})
      break
    }
  }
  return text
}

/**
 * Shopify publishes product images as sized thumbnails (`…?v=1&width=100`). The same URL without
 * the size is the original upload, which is what a model needs to copy the item exactly.
 */
export function fullSizeImage(url: URL): string {
  if (url.hostname === 'cdn.shopify.com' || url.pathname.includes('/cdn/shop/')) {
    for (const param of ['width', 'height', 'crop']) url.searchParams.delete(param)
  }
  return url.toString()
}

export type ProductPageMeta = {
  name: string | null
  imageUrl: string | null
  categoryText: string | null
  description: string | null
  /** og:title, twitter:title, or the document title. Used for category signals. */
  pageTitle: string | null
}

/** Name, category text and one product image from this page's own HTML. No shared cache. */
export function readProductMeta(html: string, pageUrl: string): ProductPageMeta {
  const product = parseProductJsonLd(html)
  const meta = pageMeta(html)
  const parsed = parsePage(html, pageUrl, pageUrl, '')
  const name = product?.name ?? meta.title
  const description = meta.description
    ?? product?.details.find((line) => line.startsWith('Description: '))?.slice('Description: '.length)
    ?? null
  let imageUrl: string | null = parsed.ok ? parsed.imageUrls[0] ?? null : null
  if (!imageUrl) {
    const fromProduct = (product?.images ?? [])
      .map((url) => absoluteImage(url, pageUrl))
      .find((url): url is string => url !== null && !looksLikeLogoUrl(url))
    const share = parseOgImage(html, pageUrl) ?? meta.namedShareImage
    const shareUrl = share ? absoluteImage(share, pageUrl) : null
    imageUrl = fromProduct ?? (shareUrl && !looksLikeLogoUrl(shareUrl) ? shareUrl : null)
  }
  const pageTitle = clip(
    [meta.shareTitle, meta.documentTitle, meta.title].filter((part, index, all) => part && all.indexOf(part) === index).join(' '),
    240,
  )
  return {
    name: clip(name, 120),
    imageUrl,
    categoryText: product?.category ?? null,
    description: clip(description, 500),
    pageTitle,
  }
}

function absoluteImage(raw: string, base: string): string | null {
  try {
    const url = new URL(raw.trim(), base)
    // An inline `data:` picture is a page's filler, not a photo the item can be saved from.
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
    const absolute = fullSizeImage(url)
    validateExternalURL(absolute)
    return absolute
  } catch {
    return null
  }
}

async function readWebPage(url: string, site: string, sink: CostSink | undefined): Promise<LinkRead> {
  let res: Response
  let finalUrl = url
  try {
    res = await safeFetch(
      url,
      { headers: { 'user-agent': BROWSER_UA, accept: 'text/html,application/xhtml+xml,image/*', 'accept-language': 'en-US,en;q=0.9' }, signal: AbortSignal.timeout(PAGE_TIMEOUT_MS) },
      // A pasted link is a domain anyone can control: check the address again at connect time.
      { onFinalUrl: (u) => (finalUrl = u), connectTimeIpCheck: true },
    )
  } catch {
    return failure('unreadable', site)
  }
  if (res.status === 404 || res.status === 410) return failure('not_found', site)
  if (!res.ok) {
    void res.body?.cancel().catch(() => {})
    // Refused, not missing: many shops block servers or other countries but not a shopper there.
    const refused = failure('blocked', site)
    return BLOCKING_STATUSES.has(res.status) ? readThroughProxy(finalUrl, url, site, refused, sink) : refused
  }

  const type = (res.headers.get('content-type') ?? '').toLowerCase()
  if (type.startsWith('image/')) {
    void res.body?.cancel().catch(() => {})
    return { ok: true, imageUrls: [finalUrl], facts: { url, site, title: null, details: [] } }
  }
  if (type && !type.includes('html')) {
    void res.body?.cancel().catch(() => {})
    return failure('no_image', site)
  }

  let html: string
  try {
    html = await readCappedText(res)
  } catch {
    // The page timer ran out while the body was still arriving.
    return failure('unreadable', site)
  }
  const read = parsePage(html, finalUrl, url, site)
  if (read.ok || read.reason !== 'blocked') return read
  // A robot check served as a 200: the same residential fallback as a refusal.
  return readThroughProxy(finalUrl, url, site, read, sink)
}

/** The item's picture and facts from a page's HTML, however it was fetched. */
export function parsePage(html: string, finalUrl: string, url: string, site: string): LinkRead {
  const product = parseProductJsonLd(html)
  const meta = pageMeta(html)
  const ogImage = parseOgImage(html, finalUrl) ?? meta.namedShareImage
  // A shop's share image is often its logo (a retired product redirects to a category page whose
  // only picture is the logo), so the logo filter applies to the share image only: a product's own
  // photos may well be of a "Logo Tee". A product's placeholder picture is still not the item.
  const ownImages = (urls: string[]) => urls
    .map((u) => absoluteImage(u, finalUrl))
    .filter((u): u is string => u !== null && !isPlaceholderImage(u))
  const productImages = ownImages([...(product?.images ?? []), ...meta.namedImages, ...meta.itemImages])
  const shareImage = ogImage && !looksLikeLogoUrl(ogImage) ? absoluteImage(ogImage, finalUrl) : null
  const images = [...productImages, ...(shareImage ? [shareImage] : []), ...ownImages(meta.galleryImages)]
  if (images.length === 0) {
    return ROBOT_CHECK.test(html.slice(0, 50_000)) ? failure('blocked', site) : failure('no_image', site)
  }
  const title = product?.name ?? clip(meta.title, 160)
  const details = product?.details.length ? product.details : [clip(meta.description, 240)].filter((d): d is string => !!d).map((d) => `Description: ${d}`)
  return { ok: true, imageUrls: [...new Set(images)], facts: { url, site, title, details } }
}

/** Short links (amzn.to, a.co) point at the product page the actor needs. */
async function resolveRedirect(url: string): Promise<string> {
  let finalUrl = url
  try {
    const res = await safeFetch(
      url,
      { method: 'HEAD', headers: { 'user-agent': BROWSER_UA }, signal: AbortSignal.timeout(PAGE_TIMEOUT_MS) },
      { onFinalUrl: (u) => (finalUrl = u), connectTimeIpCheck: true },
    )
    void res.body?.cancel().catch(() => {})
  } catch {
    /* the actor gets the original link and says whether it can read it */
  }
  return finalUrl
}

function attributeValue(attributes: unknown, pattern: RegExp): string | null {
  for (const entry of Array.isArray(attributes) ? attributes : []) {
    const e = entry && typeof entry === 'object' ? (entry as Record<string, unknown>) : {}
    const key = typeof e.key === 'string' ? e.key : typeof e.name === 'string' ? e.name : ''
    if (pattern.test(key) && typeof e.value === 'string') return clip(e.value, 80)
  }
  return null
}

/** `https://www.amazon.com/Some-Name/dp/B0ABC12345/ref=…?th=1…` → `https://www.amazon.com/dp/B0ABC12345`. */
export function amazonProductUrl(url: string): string | null {
  try {
    const u = new URL(url)
    const asin = u.pathname.match(/\/(?:dp|gp\/product|gp\/aw\/d)\/([A-Z0-9]{10})(?:[/?]|$)/i)?.[1]
    return asin ? `${u.protocol}//${u.hostname}/dp/${asin.toUpperCase()}` : null
  } catch {
    return null
  }
}

async function readAmazon(url: string, site: string, sink: CostSink | undefined): Promise<LinkRead> {
  if (!hasApifyToken()) return failure('blocked', site)
  // One product, without the search-page tracking a pasted link carries; short links resolve first.
  const productUrl = amazonProductUrl(url) ?? amazonProductUrl(await resolveRedirect(url))
  if (!productUrl) return failure('no_image', site)
  let run
  try {
    run = await runActorBounded(
      AMAZON_ACTOR,
      { categoryOrProductUrls: [{ url: productUrl }], maxItemsPerStartUrl: 1, scrapeProductDetails: true, maxOffers: 0, scrapeSellers: false },
      { timeoutSecs: 120, waitMs: 110_000, maxChargeUsd: AMAZON_MAX_CHARGE_USD },
    )
  } catch (err) {
    console.error('[studio] amazon read failed to start', err instanceof Error ? err.message : err)
    return failure('unreadable', site, 'Amazon')
  }
  await recordApifyCost(sink, run, 'studio_link_amazon')
  if (run.status !== 'SUCCEEDED' || !run.datasetId) {
    // An unfinished run may still settle and be charged: escalated to the log with its id, and the
    // person is not told to retry, which would start another run on top of an unknown one.
    console.error('[studio] amazon read did not finish', { runId: run.runId, status: run.status, indeterminate: run.indeterminate ?? false })
    return failure('unfinished', site, 'Amazon')
  }
  let items: unknown[]
  try {
    items = (await apifyClient().dataset(run.datasetId).listItems({ limit: 1 })).items
  } catch {
    return failure('unreadable', site, 'Amazon')
  }
  const item = (items[0] ?? null) as Record<string, unknown> | null
  const images = item ? [...asImageList(item.highResolutionImages), ...asImageList(item.thumbnailImage)] : []
  // A link to a product that no longer exists comes back as a row with neither title nor pictures.
  if (!item || (!asText(item.title) && images.length === 0)) return failure('not_found', site)
  if (images.length === 0) return failure('no_image', site)
  // Colour usually sits with the variant ("Color: Charcoal"); material with the product details.
  const attributes = [item.variantAttributes, item.attributes, item.productOverview, item.manufacturerAttributes, item.attributesMapped]
  const colour = attributes.map((a) => attributeValue(a, /colou?r/i)).find(Boolean) ?? null
  const material = attributes.map((a) => attributeValue(a, /material|fabric/i)).find(Boolean) ?? null
  const details = [
    asText(item.brand) ? `Brand: ${asText(item.brand)}` : null,
    colour ? `Colour: ${colour}` : null,
    material ? `Material: ${material}` : null,
    clip(Array.isArray(item.features) ? String(item.features[0] ?? '') : asText(item.description), 240),
  ].filter((d): d is string => !!d)
  return { ok: true, imageUrls: images, facts: { url, site, title: clip(asText(item.title), 160), details } }
}

async function readTikTok(url: string, site: string): Promise<LinkRead> {
  try {
    const res = await safeFetch(
      `https://www.tiktok.com/oembed?url=${encodeURIComponent(url)}`,
      { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(PAGE_TIMEOUT_MS) },
      { connectTimeIpCheck: true },
    )
    if (!res.ok) return failure('unreadable', site, 'TikTok')
    const data = (await res.json()) as { thumbnail_url?: unknown; title?: unknown; author_name?: unknown }
    if (typeof data.thumbnail_url !== 'string') return failure('unreadable', site, 'TikTok')
    const author = typeof data.author_name === 'string' ? [`By: ${data.author_name}`] : []
    return { ok: true, imageUrls: [data.thumbnail_url], facts: { url, site, title: clip(typeof data.title === 'string' ? data.title : null, 160), details: author } }
  } catch {
    return failure('unreadable', site, 'TikTok')
  }
}

/**
 * An X post's picture. Its own photo first. A post without one that links a page (a brand's "new
 * drop") is read through that page, the way a pasted link is: the product's own photos and facts,
 * logo filter included. Only then its video's first frame, a quoted post's photo or its large card.
 */
async function readXPost(url: string, site: string, followLinks: boolean, sink: CostSink | undefined): Promise<LinkRead> {
  const result = await fetchXPost(url, { allowMediaOnly: true })
  if (!result.ok) {
    if (result.reason === 'not_configured') {
      return {
        ok: false,
        reason: 'unreadable',
        message: `Studio can’t read that X link because ${SOCIAL_READ_UNCONFIGURED} Take the link out of your idea, or try again after those are set.`,
      }
    }
    return failure('unreadable', site, 'X')
  }
  const { post } = result
  // X's own short links name nothing; the brackets and space they leave behind go with them.
  const title = clip(
    post.text
      .replace(/https?:\/\/t\.co\/[A-Za-z0-9]+/g, '')
      .replace(/\(\s*\)|\[\s*\]/g, '')
      .replace(/\s+([.,!?;:])/g, '$1'),
    160,
  )
  const by = `By: ${post.authorName}`
  if (post.photos.length > 0) return { ok: true, imageUrls: post.photos, facts: { url, site, title, details: [by] } }
  const linked = followLinks ? post.outboundLinks[0] : undefined
  if (linked) {
    const page = await routeLink(linked, false, sink)
    if (page.ok) {
      return { ok: true, imageUrls: page.imageUrls, facts: { url, site, title: page.facts.title ?? title, details: [...page.facts.details, by, `Links to: ${page.facts.site}`] } }
    }
  }
  if (post.otherPictures.length > 0) return { ok: true, imageUrls: post.otherPictures, facts: { url, site, title, details: [by] } }
  return failure('no_image', site)
}

const YOUTUBE_HOST = /(^|\.)youtube\.com$|^youtu\.be$|(^|\.)youtube-nocookie\.com$/

/**
 * Work out what a link shows, without storing anything. Never throws.
 *
 * `sink` (ENG-843) records every Apify run the read starts (the Amazon crawler, the proxied page
 * read, an Instagram or Facebook post) on `workspace_cost_ledger`. Studio is staff-only and has no
 * client workspace, so the Studio route passes `workspaceId: null` with the staff member as the
 * actor: the rows are the same Apify rows as chat's, reconciled by the same cron, and a Studio row
 * is the one with no workspace.
 */
export async function readLink(url: string, sink?: CostSink): Promise<LinkRead> {
  try {
    return await routeLink(url, true, sink)
  } catch (err) {
    console.error('[studio] link read failed', { url, error: err instanceof Error ? err.message : err })
    return failure('unreadable', linkSite(url))
  }
}

/**
 * `followLinks`: an X post without a photo is read through the page it links to. Off for that page
 * itself, so a post linking a post linking a post stops after one hop.
 */
async function routeLink(url: string, followLinks: boolean, sink: CostSink | undefined): Promise<LinkRead> {
  let parsed: URL
  try {
    parsed = new URL(url)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new Error('protocol')
  } catch {
    return failure('invalid', url)
  }
  const site = linkSite(url)
  const host = parsed.hostname.toLowerCase().replace(/^www\./, '')

  if (VIDEO_PATH.test(parsed.pathname)) return failure('unsupported', site)
  if (IMAGE_PATH.test(parsed.pathname)) return { ok: true, imageUrls: [url], facts: { url, site, title: null, details: [] } }

  // `youTubeVideoId` reads any `?v=` or `/live/` path; only a YouTube host means a YouTube video.
  const videoId = YOUTUBE_HOST.test(host) ? youTubeVideoId(url) : null
  if (videoId) {
    const info = await fetchYouTubeVideoInfo(url, { timeoutMs: 8_000 }).catch(() => null)
    return {
      ok: true,
      imageUrls: [`https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg`, `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`],
      facts: { url, site, title: clip(info?.title, 160), details: [] },
    }
  }

  if (/(^|\.)(x|twitter)\.com$/.test(host) && /\/status\/\d+/.test(parsed.pathname)) return readXPost(url, site, followLinks, sink)

  if (isResolvableSocialPost(url)) {
    const media = await resolveSocialPostMedia(url, sink).catch(() => null)
    const platform = /threads/.test(host) ? 'Threads' : /facebook|fb\./.test(host) ? 'Facebook' : 'Instagram'
    if (!media) {
      if (platform !== 'Threads' && !socialVendorsConfigured()) {
        return {
          ok: false,
          reason: 'unreadable',
          message: `Studio can’t read that ${platform} link because ${SOCIAL_READ_UNCONFIGURED} Take the link out of your idea, or try again after those are set.`,
        }
      }
      return failure('unreadable', site, platform)
    }
    return {
      ok: true,
      imageUrls: [media.imageUrl],
      facts: { url, site, title: clip(media.caption, 160), details: media.authorHandle ? [`By: @${media.authorHandle.replace(/^@/, '')}`] : [] },
    }
  }

  if (/(^|\.)tiktok\.com$/.test(host)) return readTikTok(url, site)
  if (AMAZON_HOST.test(host)) return readAmazon(url, site, sink)
  return readWebPage(url, site, sink)
}

/**
 * Store the link's picture as a Studio reference asset (`source: 'link'`) carrying what the page
 * said about the item. Tries each candidate picture in order (YouTube: full size, then smaller).
 */
export async function saveLinkPicture(
  client: Service,
  userId: string,
  read: Extract<LinkRead, { ok: true }>,
): Promise<{ ok: true; row: AssetRow } | { ok: false; message: string }> {
  let fetched: { buffer: Buffer; mime: string } | null = null
  for (const candidate of read.imageUrls.slice(0, 4)) {
    try {
      // The picture's address came from the page, which anyone can control.
      fetched = await fetchExternalImageBytes(candidate, { connectTimeIpCheck: true })
      break
    } catch {
      /* the next candidate, if any */
    }
  }
  if (!fetched) {
    return { ok: false, message: `${read.facts.site} didn’t let Studio download the picture. Take the link out of your idea and upload a screenshot of the item instead.` }
  }

  // Studio stores JPEG, PNG and WebP; a GIF becomes a JPEG of its first frame.
  const bytes = /^image\/(jpeg|png|webp)$/.test(fetched.mime) ? fetched.buffer : await sharp(fetched.buffer).jpeg({ quality: 90 }).toBuffer()
  const saved = await saveUploadedReference(client, { userId, bytes })
  const { data: row, error } = await client
    .from('studio_assets')
    .insert({
      created_by: userId,
      kind: 'image',
      source: 'link',
      storage_path: saved.storagePath,
      thumbnail_path: saved.thumbnailPath,
      mime_type: saved.mimeType,
      width: saved.width,
      height: saved.height,
      bytes: saved.bytes,
      provider_url: read.facts.url,
      link_meta: read.facts as unknown as Json,
    })
    .select('*')
    .single()
  if (error || !row) return { ok: false, message: 'Studio read the link but could not save its picture. Try again in a moment.' }
  return { ok: true, row }
}
