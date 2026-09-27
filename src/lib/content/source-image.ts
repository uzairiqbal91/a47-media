/**
 * Source-image resolution — pull the real photo a news article shows when its link is shared.
 *
 * Content produced from web research (the Mission Control agent's `research_topic` flow) used to get
 * an AI-drawn hero every time, ignoring the actual photo on the source article. This module extracts
 * that photo — the article's Open Graph `og:image` (the picture WhatsApp/Twitter render for a link) —
 * so a story can carry the genuine source image, watermarked with the client's brand, and fall back
 * to AI generation only when no source has a usable one.
 *
 * The cascade (`resolveSourceImageUrl`) walks the cited sources IN ORDER and returns the first one
 * that yields an `og:image`. This matters because real source lists are lopsided: video-player pages
 * and bot-blocked hosts carry no share photo, so the first hit is often several sources down (proven
 * live — an AP/Sky article at position 4/5 after three misses). Everything is best-effort and never
 * throws: a story with no extractable photo simply gets the AI hero, same as before.
 *
 * All fetching goes through `safeFetch` (SSRF-safe: re-validates URL + DNS on every redirect hop),
 * so an attacker-controlled source URL cannot reach an internal address.
 */

import { safeFetch } from '@/lib/net/safe-fetch'
import { isUsableSourcePhoto } from '@/lib/content/source-photo-validation'
import type { Source } from '@/lib/content/sources'
import { readRenderPrep, writeRenderPrep } from '@/lib/ai/render-prep-cache'

/** A real browser UA — some publishers (e.g. news blogs on WAFs) 403 an unknown agent. */
const BROWSER_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'

/** Only parse the head-ish top of a page — og tags live in <head>; caps memory on huge pages. */
const MAX_HTML_BYTES = 512 * 1024
/** Per-source page fetch budget. The cascade may try several, so keep each one short. */
const PAGE_FETCH_TIMEOUT_MS = 12_000

/**
 * Overall wall-clock budget for the whole cascade. Each source can cost a page fetch + an image
 * download (~24s worst case), so an unbounded walk over several slow/bot-blocked sources could add
 * ~120s to the caller. This bound stops one pathological source set from dominating the caller's
 * serverless deadline: once it's spent, the cascade stops walking and returns whatever it has
 * (null → the caller uses the AI hero). The caller ALSO persists best-effort so a slow cascade can
 * never lose the article regardless of this bound.
 */
const CASCADE_TOTAL_BUDGET_MS = 25_000

/**
 * Filename tokens that mark a share image as a site-wide DEFAULT — a masthead logo / placeholder the
 * publisher serves as `og:image` on pages that have no real photo (schedule pages, video players,
 * tag hubs). ESPNcricinfo's `cricinfo-og.png` is the canonical case: it's the network logo, not a
 * match photo. Rejecting these lets the cascade keep walking to a source that has a genuine picture,
 * instead of committing the story to a logo. The download-time density check (hero-image.ts) is the
 * backstop for logos this list misses.
 */
const LOGO_URL_TOKENS = [
  '-og.',
  '_og.',
  'logo',
  'default',
  'placeholder',
  'fallback',
  'favicon',
  'sprite',
  'share-default',
  'share_default',
  'default-share',
  'social-default',
]

/** True when a share-image URL's path looks like a site-wide default/logo rather than a real photo. */
export function looksLikeLogoUrl(url: string): boolean {
  let filename: string
  try {
    // Match tokens against the FILENAME (last path segment), not the whole path — otherwise a
    // directory like `/loan-default-crisis/real-photo.jpg` trips the `default` token even though the
    // actual image (`real-photo.jpg`) is a genuine picture. The download-time density check is the
    // backstop for logos this list still misses.
    const segments = new URL(url).pathname.toLowerCase().split('/')
    filename = segments[segments.length - 1] || ''
  } catch {
    return false
  }
  return LOGO_URL_TOKENS.some((t) => filename.includes(t))
}

/**
 * Pull the `og:image` (or `twitter:image`) URL out of a page's HTML. Handles both attribute orders
 * (`property` before or after `content`) and the `og:image:secure_url` / `twitter:image:src`
 * variants. Returns an ABSOLUTE URL (relative `content` values are resolved against `baseUrl`), or
 * null when there is no such tag or the value isn't a usable http(s) URL.
 */
export function parseOgImage(html: string, baseUrl: string): string | null {
  const patterns: RegExp[] = [
    /<meta[^>]+property=["']og:image(?::secure_url|:url)?["'][^>]+content=["']([^"']+)["']/i,
    /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image(?::secure_url|:url)?["']/i,
    /<meta[^>]+name=["']twitter:image(?::src)?["'][^>]+content=["']([^"']+)["']/i,
    /<meta[^>]+content=["']([^"']+)["'][^>]+name=["']twitter:image(?::src)?["']/i,
  ]
  for (const p of patterns) {
    const m = html.match(p)
    const raw = m?.[1]?.trim()
    if (!raw) continue
    try {
      const abs = new URL(raw, baseUrl)
      if (abs.protocol === 'http:' || abs.protocol === 'https:') return abs.toString()
    } catch {
      // malformed content value — try the next pattern
    }
  }
  return null
}

/**
 * Fetch ONE article page and extract its share photo URL. Best-effort: any failure (bot-block/403,
 * timeout, non-HTML, no tag, SSRF rejection) resolves to null so the cascade moves to the next
 * source. Does not download the image itself — that happens at hero-render time.
 */
export async function extractSourceImageUrl(pageUrl: string): Promise<string | null> {
  try {
    const res = await safeFetch(pageUrl, {
      headers: { 'User-Agent': BROWSER_UA, Accept: 'text/html,application/xhtml+xml' },
      signal: AbortSignal.timeout(PAGE_FETCH_TIMEOUT_MS),
    })
    if (!res.ok) return null
    const contentType = res.headers.get('content-type') || ''
    if (contentType && !contentType.includes('html')) return null

    // Read only the head-ish top of the body — og tags are in <head>, so we never need the whole
    // page, and this bounds memory on pathological documents.
    const reader = res.body?.getReader()
    if (!reader) return null
    const decoder = new TextDecoder()
    let html = ''
    let total = 0
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.length
      html += decoder.decode(value, { stream: true })
      if (total >= MAX_HTML_BYTES || /<\/head>/i.test(html)) {
        await reader.cancel()
        break
      }
    }
    const imageUrl = parseOgImage(html, res.url || pageUrl)
    // Skip a masthead logo / placeholder served as the share image — let the cascade try the next
    // source, which may carry a real photo. Better a genuine picture two sources down than a logo.
    if (imageUrl && looksLikeLogoUrl(imageUrl)) return null
    return imageUrl
  } catch {
    return null
  }
}

/**
 * Walk the cited sources IN ORDER and return the first source whose share photo is a REAL, hero-usable
 * article picture — or null when NONE of them is (→ the caller uses the AI hero). This is the "try
 * source 1, then 2, then 3… all of them" cascade.
 *
 * A source is only accepted when BOTH gates pass: its `og:image` isn't a known logo URL (cheap), AND
 * the image actually downloads to a real photo (`isUsableSourcePhoto`: min dimensions + photo byte
 * density). The download gate is what stops a tiny `social-share` icon on an early source (e.g. the
 * World Bank's 150×150 share graphic at position 1) from winning over a genuine photo further down
 * the list (e.g. a Reuters article at position 5). Never throws.
 */
export async function resolveSourceImageUrl(sources: Source[]): Promise<string | null> {
  const deadline = Date.now() + CASCADE_TOTAL_BUDGET_MS
  for (const source of sources) {
    if (!source?.url) continue
    // Stop walking once the overall budget is spent (→ caller uses the AI hero). Guards against a
    // long list of slow/bot-blocked sources dominating the caller's serverless deadline.
    if (Date.now() >= deadline) break
    const imageUrl = await extractSourceImageUrl(source.url)
    if (!imageUrl) continue
    // Validate the actual bytes — a share icon / flat graphic fails here, so we keep walking to the
    // next source instead of committing the story to it.
    if (await isUsableSourcePhoto(imageUrl)) return imageUrl
  }
  return null
}

export interface ResolvedSourceImage {
  imageUrl: string
  sourceUrl: string
  sourceName?: string
  /** Publisher host. Set by visual-search discovery so provenance survives into the audit record. */
  outlet?: string
}

/**
 * Resolve one usable article photo per verified source, preserving research-source order.
 *
 * Sources are checked concurrently so a multi-image carousel stays within roughly one publisher
 * timeout rather than multiplying latency by the requested slide count. Duplicate share-image URLs
 * collapse, and failures remain best-effort.
 */
export async function resolveSourceImageUrls(
  sources: Source[],
  maxImages: number,
  options: {
    /**
     * ENG-848 (A1) — take a source's photo from the pipeline's prefetch (`prefetchSourcePhotos`)
     * when one is stored for its URL; a source with none is resolved here exactly as before.
     */
    reusePrefetched?: boolean
  } = {},
): Promise<ResolvedSourceImage[]> {
  const limit = Math.max(0, Math.min(Math.floor(maxImages), sources.length))
  if (limit === 0) return []

  const candidates = await Promise.all(
    sources.map(async (source, index) => {
      if (!source?.url) return null
      const prefetched = options.reusePrefetched ? await readPrefetchedSourcePhoto(source.url) : undefined
      const imageUrl = prefetched !== undefined ? prefetched : await usableSourcePhotoUrl(source.url)
      if (!imageUrl) return null
      return {
        index,
        imageUrl,
        sourceUrl: source.url,
        sourceName: source.source_name || source.title,
      }
    }),
  )

  const seen = new Set<string>()
  return candidates
    .filter((candidate): candidate is NonNullable<typeof candidate> => Boolean(candidate))
    .sort((a, b) => a.index - b.index)
    .filter((candidate) => {
      if (seen.has(candidate.imageUrl)) return false
      seen.add(candidate.imageUrl)
      return true
    })
    .slice(0, limit)
    .map(({ imageUrl, sourceUrl, sourceName }) => ({ imageUrl, sourceUrl, sourceName }))
}

/** One source page's usable photo URL, or null — the exact check `resolveSourceImageUrls` makes. */
async function usableSourcePhotoUrl(pageUrl: string): Promise<string | null> {
  const imageUrl = await extractSourceImageUrl(pageUrl)
  if (!imageUrl || !(await isUsableSourcePhoto(imageUrl))) return null
  return imageUrl
}

/**
 * ENG-848 (A1) — the stored answer for one source page. The prefetch runs minutes before the render
 * (while the angles are written), so an hour is generous; an older answer is resolved again.
 */
const SOURCE_PHOTO_CACHE_VERSION = 'og-image-v1'
const SOURCE_PHOTO_CACHE_MAX_AGE_MS = 60 * 60_000

/** The prefetched photo URL, `null` for "this page has no usable photo", undefined when not stored. */
async function readPrefetchedSourcePhoto(pageUrl: string): Promise<string | null | undefined> {
  const stored = await readRenderPrep('source_photo', pageUrl, SOURCE_PHOTO_CACHE_VERSION, {
    maxAgeMs: SOURCE_PHOTO_CACHE_MAX_AGE_MS,
  })
  if (!stored || typeof stored !== 'object' || !('imageUrl' in stored)) return undefined
  const imageUrl = (stored as { imageUrl: unknown }).imageUrl
  if (imageUrl === null) return null
  return typeof imageUrl === 'string' && /^https?:\/\//i.test(imageUrl) ? imageUrl : undefined
}

/**
 * ENG-848 (A1) — resolve every cited source's photo AHEAD of the render and store the answers.
 *
 * The render's photo search needs the final slide copy for everything except this: which photo (if
 * any) each cited source page offers. That depends only on the article, so the pipeline runs it
 * while the angles are written and the render reads it back (`resolveSourceImageUrls` with
 * `reusePrefetched`). Same fetch, same validation, stored per page URL; the render computes any
 * page not stored, exactly as before. Never throws. Returns how many pages it stored.
 */
export async function prefetchSourcePhotos(sources: Source[]): Promise<number> {
  const urls = Array.from(new Set(sources.map((source) => source?.url).filter((url): url is string => Boolean(url))))
  const results = await Promise.all(urls.map(async (url) => {
    try {
      const imageUrl = await usableSourcePhotoUrl(url)
      writeRenderPrep('source_photo', url, SOURCE_PHOTO_CACHE_VERSION, { imageUrl })
      return true
    } catch {
      return false
    }
  }))
  return results.filter(Boolean).length
}
