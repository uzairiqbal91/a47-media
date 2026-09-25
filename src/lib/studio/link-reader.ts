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
import { fetchXPost } from '@/lib/ai/x-post'
import { looksLikeLogoUrl, parseOgImage } from '@/lib/content/source-image'
import { apifyClient, hasApifyToken, runActorBounded } from '@/lib/ingest/apify'
import { isResolvableSocialPost, resolveSocialPostMedia } from '@/lib/ingest/social-post-media'
import { fetchYouTubeVideoInfo, youTubeVideoId } from '@/lib/ingest/youtube-metadata'
import { safeFetch } from '@/lib/net/safe-fetch'
import { linkSite } from './links'
import { saveUploadedReference } from './storage'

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
    unfinished: `${platform ?? site} didn’t finish reading that page in time, so Studio stopped rather than guess. ${instead}`,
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
      return { name: clip(asText(o.name), 160), images: asImageList(o.image), details }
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
function pageMeta(html: string): { title: string | null; description: string | null } {
  const $ = cheerio.load(html)
  const content = (selector: string): string | null => $(selector).first().attr('content')?.trim() || null
  return {
    title: content('meta[property="og:title"]') ?? content('meta[name="twitter:title"]') ?? ($('title').first().text().trim() || null),
    description: content('meta[property="og:description"]') ?? content('meta[name="description"]'),
  }
}

/** A product photo that is really "no photo": a shop's grey placeholder or default picture. */
const PLACEHOLDER_IMAGE = /(placeholder|no[-_]?image|noimage|default[-_]?(product|image)|image[-_]?coming)/i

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

function absoluteImage(raw: string, base: string): string | null {
  try {
    return fullSizeImage(new URL(raw.trim(), base))
  } catch {
    return null
  }
}

async function readWebPage(url: string, site: string): Promise<LinkRead> {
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
  if (!res.ok) return failure('blocked', site)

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
  const product = parseProductJsonLd(html)
  const ogImage = parseOgImage(html, finalUrl)
  // A shop's share image is often its logo (a retired product redirects to a category page whose
  // only picture is the logo), so the logo filter applies to the share image only: a product's own
  // photos may well be of a "Logo Tee". A product's placeholder picture is still not the item.
  const images = [
    ...(product?.images ?? []).map((u) => absoluteImage(u, finalUrl)).filter((u) => u !== null && !isPlaceholderImage(u)),
    ...(ogImage && !looksLikeLogoUrl(ogImage) ? [absoluteImage(ogImage, finalUrl)] : []),
  ].filter((u): u is string => u !== null)
  if (images.length === 0) {
    return /captcha|robot check|automated access|are you a human|verify you are human/i.test(html.slice(0, 50_000)) ? failure('blocked', site) : failure('no_image', site)
  }
  const meta = pageMeta(html)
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

async function readAmazon(url: string, site: string): Promise<LinkRead> {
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

const YOUTUBE_HOST = /(^|\.)youtube\.com$|^youtu\.be$|(^|\.)youtube-nocookie\.com$/

/** Work out what a link shows, without storing anything. Never throws. */
export async function readLink(url: string): Promise<LinkRead> {
  try {
    return await routeLink(url)
  } catch (err) {
    console.error('[studio] link read failed', { url, error: err instanceof Error ? err.message : err })
    return failure('unreadable', linkSite(url))
  }
}

async function routeLink(url: string): Promise<LinkRead> {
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

  if (/(^|\.)(x|twitter)\.com$/.test(host) && /\/status\/\d+/.test(parsed.pathname)) {
    const post = await fetchXPost(url, { allowMediaOnly: true })
    if (!post.ok) return failure('unreadable', site, 'X')
    if (post.post.photos.length === 0) return failure('no_image', site)
    return { ok: true, imageUrls: post.post.photos, facts: { url, site, title: clip(post.post.text, 160), details: [`By: ${post.post.authorName}`] } }
  }

  if (isResolvableSocialPost(url)) {
    const media = await resolveSocialPostMedia(url).catch(() => null)
    const platform = /threads/.test(host) ? 'Threads' : /facebook|fb\./.test(host) ? 'Facebook' : 'Instagram'
    if (!media) return failure('unreadable', site, platform)
    return {
      ok: true,
      imageUrls: [media.imageUrl],
      facts: { url, site, title: clip(media.caption, 160), details: media.authorHandle ? [`By: @${media.authorHandle.replace(/^@/, '')}`] : [] },
    }
  }

  if (/(^|\.)tiktok\.com$/.test(host)) return readTikTok(url, site)
  if (AMAZON_HOST.test(host)) return readAmazon(url, site)
  return readWebPage(url, site)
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
