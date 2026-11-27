import { safeFetch } from '@/lib/net/safe-fetch'
import { isPaidStockUrl } from '@/lib/content/carousel-photo-desk'
import type { ResolvedSourceImage } from '@/lib/content/source-image'
import type { CommonsPhotoSearchResult } from '@/lib/content/wikimedia-commons-photos'
import { isFacebookPostUrl, isInstagramPhotoPostUrl } from '@/lib/ingest/social-post-media'

/**
 * ENG-2444 (ENG-2441 phase 2a) — Google Images, through Serper (serper.dev), for the photo desk. Asad finds a slide's
 * picture by Google-Imaging its one specific subject ("MS Dhoni batting India 2004"); the desk only had Perplexity's
 * page links and each page's og:image, which never returns the photo a picture editor would pick. A manual Serper test
 * found usable real photos for 9 of 10 test subjects. The searches are the picture brief's (`carousel-picture-brief.ts`).
 *
 * A result is a web photo like any other the desk finds: the page it sits on is its source and its site is the credit
 * (`outlet`, printed by the caption as "Photo: …", ENG-845); every desk check still decides whether it is placed.
 * Social posts are left out of the photos (their images rarely download, and a post is not a publisher); phase 2c
 * keeps an Instagram or Facebook photo post aside (`socialByQuery`), and the desk may read one through Apify for a
 * person slide nothing else covered. The key is `SERPER_API_KEY`; without it the search is skipped.
 */

const API = 'https://google.serper.dev/images'
const TIMEOUT_MS = 10_000
const RESULTS_PER_QUERY = 10
const MIN_SHORT_SIDE = 400
const MAX_QUERIES = 8
/** At most this many searches in flight: Serper's free plan answers 429 to a burst (27 Nov: 80 at once). */
const CONCURRENCY = 3
/** One more try after a 429, this long after it. */
const RATE_LIMIT_RETRY_MS = 1_000
/** The whole search's time budget: the photo desk's first round waits on it. */
const DEFAULT_BUDGET_MS = 20_000
/** The any-size retry needs at least this much of the budget left to start. */
const MIN_RETRY_MS = 2_000
/**
 * ENG-2444 phase 2b: Google's "large" size filter. Staging 27 Nov (variant 343a0c53, Mattar Al Tayer): every portrait
 * Google gave was ~400–530 px and the slide's 1048×570 photo window is past the desk's 2× upscale, so the slide got no
 * photo. Each query asks for large photos first and, with fewer than `MIN_LARGE_RESULTS` usable, once more at any size.
 */
const LARGE_ONLY_TBS = 'isz:l'
const MIN_LARGE_RESULTS = 3
/** The caption cuts an outlet at 80 characters (`photo-credits.ts`). */
const MAX_CREDIT_CHARS = 80

/** Social posts and the CDNs their images sit on (their downloads are refused, or the page is a post). */
const SOCIAL_HOST = /(?:^|\.)(?:instagram\.com|cdninstagram\.com|facebook\.com|fbsbx\.com|fbcdn\.net|tiktok\.com|tiktokcdn\.com|threads\.net|threads\.com|x\.com|twitter\.com|twimg\.com|pinimg\.com)$|(?:^|\.)(?:pinterest|lookaside)\./i
/**
 * ENG-2444 2b follow-up — video thumbnails (YouTube): a frame of a clip, usually with the channel's title or logo printed on
 * it, so the desk refuses it as watermarked (staging 27 Nov, Mattar Al Tayer: two of four results). A clip's frames come
 * through the video-stills path instead.
 */
const VIDEO_THUMBNAIL_HOST = /(?:^|\.)(?:ytimg\.com|youtube\.com|youtu\.be|vimeocdn\.com)$/i

interface SerperImage {
  title?: string | null
  imageUrl?: string | null
  imageWidth?: number | null
  imageHeight?: number | null
  thumbnailUrl?: string | null
  source?: string | null
  domain?: string | null
  link?: string | null
  position?: number | null
}

const hostOf = (url: string): string | null => {
  try {
    return new URL(url).hostname.toLowerCase()
  } catch {
    return null
  }
}

/** One Google Images result as a desk candidate, or null when it is not one the desk can use. PURE. */
export function serperImageCandidate(image: SerperImage): ResolvedSourceImage | null {
  const imageUrl = image.imageUrl?.trim() ?? ''
  const sourceUrl = image.link?.trim() ?? ''
  if (!imageUrl.startsWith('https://') || !sourceUrl.startsWith('https://')) return null
  const imageHost = hostOf(imageUrl)
  const pageHost = hostOf(sourceUrl)
  if (!imageHost || !pageHost || SOCIAL_HOST.test(imageHost) || SOCIAL_HOST.test(pageHost)) return null
  if (VIDEO_THUMBNAIL_HOST.test(imageHost) || VIDEO_THUMBNAIL_HOST.test(pageHost)) return null
  // Paid stock is refused by the desk anyway (`keep`): dropped here, it never takes one of the search's places.
  if (isPaidStockUrl(imageUrl) || isPaidStockUrl(sourceUrl)) return null
  // A size Google knows must be big enough; an unknown one is measured by the desk.
  if (image.imageWidth && image.imageHeight && Math.min(image.imageWidth, image.imageHeight) < MIN_SHORT_SIDE) return null
  const title = (image.title ?? '').replace(/\s+/g, ' ').trim()
  const outlet = ((image.source ?? '').replace(/\s+/g, ' ').trim() || pageHost.replace(/^www\./, '')).slice(0, MAX_CREDIT_CHARS)
  return {
    imageUrl,
    sourceUrl,
    sourceName: (title || outlet).slice(0, 200),
    outlet,
    ...(title ? { pageText: title.slice(0, 1200) } : {}),
  }
}

/**
 * ENG-2444 phase 2c — an Instagram or Facebook PHOTO post Google Images found, kept aside: its image is the post's,
 * read only through the post (Apify), never from Google's crawler link. Reels, videos and TikTok are never kept.
 */
export interface SocialPostHit {
  postUrl: string
  platform: 'instagram' | 'facebook'
  title: string
  /** The page a Facebook post's address names (`/ShkHamdan/posts/…`); Instagram's `/p/` address names no one. */
  ownerHint?: string
}

/** One Google Images result as a social photo post to read, or null. PURE. */
export function serperSocialPost(image: SerperImage): SocialPostHit | null {
  const postUrl = image.link?.trim() ?? ''
  if (!postUrl.startsWith('https://')) return null
  if (image.imageWidth && image.imageHeight && Math.min(image.imageWidth, image.imageHeight) < MIN_SHORT_SIDE) return null
  const title = (image.title ?? '').replace(/\s+/g, ' ').trim().slice(0, 300)
  if (isInstagramPhotoPostUrl(postUrl)) return { postUrl, platform: 'instagram', title }
  if (isFacebookPostUrl(postUrl)) {
    const owner = new URL(postUrl).pathname.split('/').filter(Boolean)[0]
    // Review: a malformed %-escape keeps the segment as written (never fails the query).
    const decoded = (() => {
      try {
        return owner ? decodeURIComponent(owner) : undefined
      } catch {
        return owner
      }
    })()
    return { postUrl, platform: 'facebook', title, ...(decoded && decoded !== 'share' ? { ownerHint: decoded } : {}) }
  }
  return null
}

/** The search's result, with the size Google gives for each photo it returns (by `imageUrl`), when it gives one. */
export interface GoogleImagesSearchResult extends CommonsPhotoSearchResult {
  sizes?: Record<string, { width: number; height: number }>
  /**
   * ENG-2444 — every usable photo each query found, in Google's order, aligned with `queries` (a failed query: none):
   * the photo desk takes each slide's photos from its own queries, and a spare when one will not download.
   */
  byQuery?: ResolvedSourceImage[][]
  /** ENG-2444 phase 2c — each query's Instagram and Facebook photo posts, in Google's order, aligned with `queries`. */
  socialByQuery?: SocialPostHit[][]
}

interface QueryFinds {
  photos: ResolvedSourceImage[]
  social: SocialPostHit[]
}

async function searchOnce(apiKey: string, query: string, sizes: Map<string, { width: number; height: number }>, tbs?: string, timeoutMs = TIMEOUT_MS): Promise<QueryFinds> {
  const ask = () => safeFetch(API, {
    method: 'POST',
    headers: { 'X-API-KEY': apiKey, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ q: query, num: RESULTS_PER_QUERY, ...(tbs ? { tbs } : {}) }),
    signal: AbortSignal.timeout(timeoutMs),
  })
  let res = await ask()
  if (res.status === 429) {
    await new Promise((resolve) => setTimeout(resolve, RATE_LIMIT_RETRY_MS))
    res = await ask()
  }
  if (!res.ok) throw new Error(`serper images ${res.status}`)
  const body = await res.json() as { images?: SerperImage[] }
  const images = body.images ?? []
  const photos = images.flatMap((image) => {
    const photo = serperImageCandidate(image)
    if (!photo) return []
    if (image.imageWidth && image.imageHeight && !sizes.has(photo.imageUrl)) sizes.set(photo.imageUrl, { width: image.imageWidth, height: image.imageHeight })
    return [photo]
  })
  const social = images.flatMap((image) => {
    const post = serperSocialPost(image)
    return post ? [post] : []
  })
  return { photos, social }
}

/**
 * One query: large photos first; with fewer than `MIN_LARGE_RESULTS` usable, the same query once more at any size
 * (only while the budget lasts), its photos after the large ones, one per image and page. The large search failing
 * fails the query; the any-size one failing keeps the large photos.
 */
async function searchQuery(apiKey: string, query: string, sizes: Map<string, { width: number; height: number }>, stopAt: number): Promise<QueryFinds> {
  const large = await searchOnce(apiKey, query, sizes, LARGE_ONLY_TBS)
  // Review: the any-size retry never runs past the budget, so a slow one cannot crowd out the later queries.
  const left = stopAt - Date.now()
  if (large.photos.length >= MIN_LARGE_RESULTS || left < MIN_RETRY_MS) return large
  const any = await searchOnce(apiKey, query, sizes, undefined, Math.min(TIMEOUT_MS, left)).catch((): QueryFinds => ({ photos: [], social: [] }))
  const seen = new Set(large.photos.flatMap((photo) => [photo.imageUrl, photo.sourceUrl]))
  const more = any.photos.filter((photo) => {
    if (seen.has(photo.imageUrl) || seen.has(photo.sourceUrl)) return false
    seen.add(photo.imageUrl)
    seen.add(photo.sourceUrl)
    return true
  })
  const posts = new Set(large.social.map((post) => post.postUrl))
  return { photos: [...large.photos, ...more], social: [...large.social, ...any.social.filter((post) => !posts.has(post.postUrl))] }
}

/**
 * Search Google Images with each query (three at a time; a query's any-size retry runs in its own place in the queue
 * and under the same budget) and return up to `limit` distinct photos, each query's first
 * result, then each one's second, so every query is represented. Fails open: no key or an outage leaves the desk its
 * other sources, and one failing query never loses the others' photos.
 */
export async function searchGoogleImages(params: { queries: string[]; limit: number; apiKey?: string; maxMs?: number }): Promise<GoogleImagesSearchResult> {
  const apiKey = (params.apiKey ?? process.env.SERPER_API_KEY ?? '').trim()
  const queries = Array.from(new Set(params.queries.map((query) => query.replace(/\s+/g, ' ').trim()).filter((query) => query.length >= 3))).slice(0, MAX_QUERIES)
  if (!apiKey || queries.length === 0 || params.limit <= 0) return { status: 'skipped', queries, photos: [] }
  const known = new Map<string, { width: number; height: number }>()
  // At most CONCURRENCY at a time, results kept in query order.
  const settled: PromiseSettledResult<QueryFinds>[] = new Array(queries.length)
  let next = 0
  // Review: no new search starts once the budget is spent (each in flight is still capped by its own timeout).
  const stopAt = Date.now() + (params.maxMs ?? DEFAULT_BUDGET_MS)
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, queries.length) }, async () => {
    while (next < queries.length && Date.now() < stopAt) {
      const index = next++
      settled[index] = await searchQuery(apiKey, queries[index], known, stopAt).then(
        (value) => ({ status: 'fulfilled' as const, value }),
        (reason: unknown) => ({ status: 'rejected' as const, reason }),
      )
    }
  }))
  // A search the budget never started counts as failed, not as a hole `map` would skip.
  for (let index = 0; index < queries.length; index++) {
    settled[index] ??= { status: 'rejected', reason: new Error('not searched: out of time') }
  }
  const lists = settled.map((result) => (result.status === 'fulfilled' ? result.value.photos : []))
  const socialLists = settled.map((result) => (result.status === 'fulfilled' ? result.value.social : []))
  const seen = new Set<string>()
  const photos: ResolvedSourceImage[] = []
  for (let round = 0; photos.length < params.limit && lists.some((list) => list.length > round); round++) {
    for (const list of lists) {
      const photo = list[round]
      // One photo per page: the desk's own dedupe keys on the page too (`keep`).
      if (!photo || seen.has(photo.imageUrl) || seen.has(photo.sourceUrl)) continue
      seen.add(photo.imageUrl)
      seen.add(photo.sourceUrl)
      photos.push(photo)
      if (photos.length >= params.limit) break
    }
  }
  const reason = (result: PromiseSettledResult<unknown>) => result.status === 'rejected'
    ? String(result.reason instanceof Error ? result.reason.message : result.reason).slice(0, 200)
    : undefined
  const searches = settled.map((result, index) => ({
    query: queries[index],
    photos: result.status === 'fulfilled' ? result.value.photos.length : 0,
    ...(result.status === 'rejected' ? { error: reason(result) } : {}),
  }))
  if (settled.every((result) => result.status === 'rejected')) {
    return { status: 'failed', queries, photos: [], searches, error: reason(settled[0]) }
  }
  const sizes = Object.fromEntries(photos.flatMap((photo) => {
    const size = known.get(photo.imageUrl)
    return size ? [[photo.imageUrl, size] as const] : []
  }))
  return {
    status: 'completed',
    queries,
    photos,
    searches,
    byQuery: lists,
    ...(socialLists.some((list) => list.length > 0) ? { socialByQuery: socialLists } : {}),
    ...(Object.keys(sizes).length > 0 ? { sizes } : {}),
  }
}
