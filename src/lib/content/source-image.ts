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
export const BROWSER_UA =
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
    // ENG-891 — an attribute value is HTML-escaped: Gulf News, The National and Khaleej Times write
    // `?w=1200&amp;ar=40%3A21…`, and the undecoded URL downloaded to nothing, so their photos were
    // all "unusable" (photo-desk run, 29 Sep).
    const raw = m?.[1]?.trim().replace(/&(?:amp|#0*38|#x0*26);/gi, '&')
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

/** The words of a person's name a picture must carry: letters and digits, two characters or more, lower case. */
function nameTokens(name: string): string[] {
  return name.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').split(/[^\p{L}\p{N}]+/u).filter((token) => token.length >= 2)
}

/**
 * ENG-2245 — on a page with no share photo (a profile or leadership page: RTA's "H.E. Mattar Al Tayer" page, a
 * summit's speaker page), the first in-page `<img>` whose alt text, title or file name carries EVERY word of one of
 * the people's names: their portrait. Never a logo or an SVG. The face check still confirms who it shows. PURE.
 */
export function parseNamedPersonImage(html: string, baseUrl: string, people: readonly string[]): string | null {
  const wanted = people.map(nameTokens).filter((tokens) => tokens.length >= 2)
  if (wanted.length === 0) return null
  for (const tag of html.match(/<img\b[^>]*>/gi) ?? []) {
    const attr = (name: string) => tag.match(new RegExp(`\\b${name}\\s*=\\s*["']([^"']*)["']`, 'i'))?.[1]?.trim().replace(/&(?:amp|#0*38|#x0*26);/gi, '&') ?? ''
    const src = attr('src') || attr('data-src')
    if (!src || /\.svg(?:$|\?)/i.test(src) || /^data:/i.test(src)) continue
    let file = ''
    try { file = decodeURIComponent(new URL(src, baseUrl).pathname.split('/').pop() ?? '') } catch { continue }
    const label = nameTokens(`${attr('alt')} ${attr('title')} ${file}`)
    if (!wanted.some((tokens) => tokens.every((token) => label.includes(token)))) continue
    try {
      const abs = new URL(src, baseUrl)
      if ((abs.protocol === 'http:' || abs.protocol === 'https:') && !looksLikeLogoUrl(abs.toString())) return abs.toString()
    } catch {
      // a malformed src: try the next picture
    }
  }
  return null
}

/** Max characters of page text kept per photo (caption, alt text, title, description). */
const MAX_PAGE_TEXT_CHARS = 1200

/**
 * A numeric entity's character, or the entity left as written when it is not a character: past
 * U+10FFFF or a lone surrogate would make `String.fromCodePoint` throw, and the throw lost the page's
 * og:image for every caller (review, 1 Oct). `&#38;` (the ampersand) is decoded last, with `&amp;`.
 */
function codePointOr(entity: string, code: number): string {
  const valid = Number.isInteger(code) && code >= 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)
  return valid && code !== 38 ? String.fromCodePoint(code) : entity
}

export function decodeEntities(value: string): string {
  return value
    .replace(/&#(\d+);/g, (entity, code: string) => codePointOr(entity, Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (entity, code: string) => codePointOr(entity, parseInt(code, 16)))
    .replace(/&rsquo;|&lsquo;/g, "'").replace(/&rdquo;|&ldquo;/g, '"').replace(/&ndash;|&mdash;/g, '-')
    .replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ')
    .replace(/&amp;|&#0*38;|&#x0*26;/gi, '&')
}

/**
 * ENG-891 — the words a page puts beside its share photo: the image's alt text (`og:image:alt`,
 * `twitter:image:alt`), the page title and its description. The photo desk's right-person rule reads
 * them: a photo of people goes on a slide that names a person only when its own page names them.
 * Head only, like `parseOgImage` — a `<figcaption>` in the body is not read.
 */
export function parsePageText(html: string): string {
  const head = html.slice(0, HEAD_SCAN_CHARS)
  // Every <meta> tag's attributes, each value read to ITS OWN closing quote: a `[^"']+` value stopped
  // at the first apostrophe, so "UAE's President Sheikh Mohamed…" read as "UAE" and the right-person
  // rule refused correct photos (review, 1 Oct).
  const metas = Array.from(head.matchAll(/<meta\b[^>]*>/gi), (match) => metaAttributes(match[0]))
  const metaValue = (keys: string[]): string | undefined => {
    for (const key of keys) {
      const found = metas.find((attributes) => (attributes.property ?? attributes.name)?.toLowerCase() === key)
      const value = found?.content?.trim()
      if (value) return decodeEntities(value)
    }
    return undefined
  }
  const titleTag = head.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1]
  const documentTitle = titleTag ? decodeEntities(titleTag.trim()) : undefined
  const ogTitle = metaValue(['og:title', 'twitter:title'])
  // A share title of a word or two ("UAE", a site name) says less than the page's <title>: use that.
  const title = ogTitle && (ogTitle.split(/\s+/).length >= MIN_TITLE_WORDS || !documentTitle) ? ogTitle : documentTitle ?? ogTitle
  const values = [
    metaValue(['og:image:alt']),
    metaValue(['twitter:image:alt']),
    title,
    metaValue(['og:description', 'description', 'twitter:description']),
  ].filter((value): value is string => Boolean(value))
  return Array.from(new Set(values.map((value) => value.replace(/\s+/g, ' ').trim())))
    .filter(Boolean)
    .join(' — ')
    .slice(0, MAX_PAGE_TEXT_CHARS)
}

/** A <meta> tag's attributes, lower-cased names, each quoted value read up to its own quote type. */
function metaAttributes(tag: string): Record<string, string> {
  const attributes: Record<string, string> = {}
  for (const match of tag.matchAll(/([a-zA-Z:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g)) {
    attributes[match[1].toLowerCase()] = match[2] ?? match[3] ?? match[4] ?? ''
  }
  return attributes
}

/** How much of the page is read for its head (the meta tags and <title>). */
const HEAD_SCAN_CHARS = 200_000
/** An og:title shorter than this many words is checked against the page's <title>. */
const MIN_TITLE_WORDS = 3

/**
 * Fetch ONE article page and extract its share photo URL. Best-effort: any failure (bot-block/403,
 * timeout, non-HTML, no tag, SSRF rejection) resolves to null so the cascade moves to the next
 * source. Does not download the image itself — that happens at hero-render time.
 */
export async function extractSourceImageUrl(pageUrl: string): Promise<string | null> {
  return (await extractSourcePhoto(pageUrl))?.imageUrl ?? null
}

/** ENG-891 — {@link extractSourceImageUrl} with the page's words about the photo (`parsePageText`). */
export async function extractSourcePhoto(
  pageUrl: string,
  /** ENG-2245 — the people the photo is for: with no share photo, their named portrait in the page body is taken. */
  options: { people?: readonly string[] } = {},
): Promise<{ imageUrl: string; pageText?: string } | null> {
  const people = options.people ?? []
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
      // ENG-2245 — looking for a person's portrait reads into the body (still capped); otherwise the head is enough.
      if (total >= MAX_HTML_BYTES || (people.length === 0 && /<\/head>/i.test(html))) {
        await reader.cancel()
        break
      }
    }
    const shareImage = parseOgImage(html, res.url || pageUrl)
    // Skip a masthead logo / placeholder served as the share image — let the cascade try the next
    // source, which may carry a real photo. Better a genuine picture two sources down than a logo.
    const imageUrl = shareImage && !looksLikeLogoUrl(shareImage)
      ? shareImage
      : people.length > 0 ? parseNamedPersonImage(html, res.url || pageUrl, people) : null
    if (!imageUrl) return null
    // The page's words are extra: a page whose text cannot be read still gives its photo.
    let pageText = ''
    try {
      pageText = parsePageText(html)
    } catch {
      pageText = ''
    }
    return pageText ? { imageUrl, pageText } : { imageUrl }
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
  /**
   * Publisher host. Set by visual-search discovery so provenance survives into the audit record.
   * ENG-2401 — a cited article's photo carries its publisher or site here (`citedSourceOutlet`): the
   * caption credits it, never `sourceName`, which falls back to the article's headline.
   */
  outlet?: string
  /** ENG-891 — the page's own words about the photo (alt text, title, description); see `parsePageText`. */
  pageText?: string
  /**
   * ENG-2478 — the story's OWN article photo (its scraped picture, {@link primarySourcePhotoRow}), its words read off the page
   * that shows it: when they name the slide's person in full, that name wins over the matcher's face guess.
   */
  storyPhoto?: true
  /** ENG-1500 — a web photo the slide already showed, kept for its new words: credited as the web photo it is. */
  kept?: true
  /** ENG-2385 — and it is a portrait on an event slide (`named_person_portrait`): still held for a person's check. */
  keptPortrait?: true
  /** ENG-2444 — and it is a portrait its page named on a slide naming no event (`named_person_page_portrait`): held too. */
  keptPagePortrait?: true
  /** ENG-2402 — and its page named the person only by a short form of their name: still held for a person's check. */
  keptShortName?: true
  /** ENG-2459 — and it is a runner-up the reviewer swapped in (a found photo): it may be extended like a first choice. */
  keptSwap?: true
}

/**
 * ENG-2401 — who a photo from a cited article is credited to: the source's publisher name, else its
 * site ("gulfnews.com"), never the article's headline (staging 5dd61d9c: a studio portrait of Kanye
 * West was credited "Photo: Kanye West's January 2 Abu Dhabi Concert: …").
 */
export function citedSourceOutlet(source: Pick<Source, 'url' | 'source_name' | 'title'>): string | undefined {
  const name = (source.source_name ?? '').replace(/\s+/g, ' ').trim()
  if (name && !copiesHeadline(name, source.title ?? '')) return name
  try {
    return new URL(source.url).hostname.replace(/^www\./i, '') || undefined
  } catch {
    return undefined
  }
}

/**
 * The story's own photo (its scraped picture, `image_scrape_url`) as a candidate row: the first cited source's page and
 * publisher. ENG-2385 (production 05ae4797, a1d7c5a5, bbfcf213) — with that page's own words, as every other cited
 * photo has: the words read off the same page when its photo was resolved, else the article's title. Without them the
 * right-person check found "no page naming the person" and refused the article's own photo of Rupa Biswas Sen, of the
 * Ruler of Sharjah and of Kanye West on every slide that names them.
 */
export function primarySourcePhotoRow(
  imageUrl: string,
  source: Partial<Pick<Source, 'url' | 'source_name' | 'title'>> | undefined,
  resolved: readonly (Pick<ResolvedSourceImage, 'sourceUrl' | 'pageText'> & Partial<Pick<ResolvedSourceImage, 'imageUrl'>>)[] = [],
): ResolvedSourceImage {
  const sourceUrl = source?.url || imageUrl
  const pageText = resolved.find((row) => row.sourceUrl === sourceUrl && row.pageText)?.pageText
    ?? (source?.title?.replace(/\s+/g, ' ').trim() || undefined)
  // ENG-2478 — the article photo whose page's own words name its person win over a face guess: only words read off the
  // page that shows this very photo, never its title alone or another photo's page.
  const ownPage = resolved.some((row) => row.sourceUrl === sourceUrl && row.imageUrl === imageUrl && row.pageText === pageText && Boolean(pageText))
  const outlet = citedSourceOutlet({ source_name: source?.source_name, title: source?.title, url: sourceUrl })
  return {
    imageUrl,
    sourceUrl,
    sourceName: source?.source_name || source?.title,
    // ENG-2401 — credited to its publisher or site, never the headline above.
    outlet,
    ...(pageText ? { pageText } : {}),
    ...(ownPage ? { storyPhoto: true as const } : {}),
  }
}

/**
 * ENG-2401 — a publisher name that is the headline again: the same words, the headline with the
 * outlet tacked on ("<headline> - Gulf News"), or the headline cut short ("Kanye West's January 2…").
 * A source's name can be model-written (`src/workflows/agent-turn.ts`), so a near copy is no name.
 */
function copiesHeadline(name: string, title: string): boolean {
  const key = (value: string) => value.replace(/\s+/g, ' ').trim().replace(/\s*(?:…|\.{3})$/, '').trim().toLocaleLowerCase()
  const named = key(name)
  const headline = key(title)
  if (!named || !headline) return false
  return named.startsWith(headline) || named.endsWith(headline) || headline.startsWith(named)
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
      const photo = prefetched !== undefined ? prefetched : await usableSourcePhoto(source.url)
      if (!photo) return null
      return {
        index,
        imageUrl: photo.imageUrl,
        sourceUrl: source.url,
        sourceName: source.source_name || source.title,
        outlet: citedSourceOutlet(source),
        ...(photo.pageText ? { pageText: photo.pageText } : {}),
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
    .map(({ imageUrl, sourceUrl, sourceName, outlet, pageText }) => ({ imageUrl, sourceUrl, sourceName, ...(outlet ? { outlet } : {}), ...(pageText ? { pageText } : {}) }))
}

/** One source page's usable photo (and its page text), or null — the exact check `resolveSourceImageUrls` makes. */
async function usableSourcePhoto(pageUrl: string): Promise<{ imageUrl: string; pageText?: string } | null> {
  const photo = await extractSourcePhoto(pageUrl)
  if (!photo || !(await isUsableSourcePhoto(photo.imageUrl))) return null
  return photo
}

/**
 * ENG-848 (A1) — the stored answer for one source page. The prefetch runs minutes before the render
 * (while the angles are written), so an hour is generous; an older answer is resolved again.
 * ENG-891 — v2 stores the page's text beside the photo URL (the right-person rule reads it).
 */
const SOURCE_PHOTO_CACHE_VERSION = 'og-image-v2'
const SOURCE_PHOTO_CACHE_MAX_AGE_MS = 60 * 60_000

/** The prefetched photo, `null` for "this page has no usable photo", undefined when not stored. */
async function readPrefetchedSourcePhoto(pageUrl: string): Promise<{ imageUrl: string; pageText?: string } | null | undefined> {
  const stored = await readRenderPrep('source_photo', pageUrl, SOURCE_PHOTO_CACHE_VERSION, {
    maxAgeMs: SOURCE_PHOTO_CACHE_MAX_AGE_MS,
  })
  if (!stored || typeof stored !== 'object' || !('imageUrl' in stored)) return undefined
  const imageUrl = (stored as { imageUrl: unknown }).imageUrl
  if (imageUrl === null) return null
  if (typeof imageUrl !== 'string' || !/^https?:\/\//i.test(imageUrl)) return undefined
  const pageText = (stored as { pageText?: unknown }).pageText
  return typeof pageText === 'string' && pageText ? { imageUrl, pageText: pageText.slice(0, MAX_PAGE_TEXT_CHARS) } : { imageUrl }
}

/**
 * ENG-1486 (Today, layout A) — the share picture of each story on the morning card, for the thumbnail
 * beside a pick and each backup a client might swap in.
 *
 * Display only, like a link preview: the publisher's own `og:image`, with no byte check, because the
 * card shows it as the story's picture and never puts it in a post. Stored under its OWN version, so
 * the render's validated answers (`og-image-v2`) are never mistaken for these or the other way round.
 * The store is read first; a page not stored is fetched now, all pages at once, within `budgetMs`.
 * A page the budget ran out on maps to null and is NOT stored, so the next card load tries again.
 * Never throws.
 */
const STORY_THUMB_VERSION = 'story-thumb-v1'
const STORY_THUMB_MAX_AGE_MS = 24 * 60 * 60_000
const STORY_THUMB_MAX_PAGES = 12
const TIMED_OUT = Symbol('timed-out')

export async function storyThumbnails(pageUrls: readonly string[], budgetMs = 8_000): Promise<Record<string, string | null>> {
  const urls = Array.from(new Set(pageUrls.filter((url) => /^https?:\/\//i.test(url)))).slice(0, STORY_THUMB_MAX_PAGES)
  let timer: ReturnType<typeof setTimeout> | undefined
  const budget = new Promise<typeof TIMED_OUT>((resolve) => { timer = setTimeout(() => resolve(TIMED_OUT), budgetMs) })
  try {
    const entries = await Promise.all(urls.map(async (url): Promise<[string, string | null]> => {
      try {
        const stored = await readRenderPrep('source_photo', url, STORY_THUMB_VERSION, { maxAgeMs: STORY_THUMB_MAX_AGE_MS })
        if (stored && typeof stored === 'object' && 'imageUrl' in stored) {
          const imageUrl = (stored as { imageUrl: unknown }).imageUrl
          if (imageUrl === null || (typeof imageUrl === 'string' && /^https:\/\//i.test(imageUrl))) return [url, imageUrl]
        }
        const found = await Promise.race([extractSourceImageUrl(url), budget])
        if (found === TIMED_OUT) return [url, null]
        // An http:// picture would be blocked as mixed content on the card, so it counts as none.
        const imageUrl = found && /^https:\/\//i.test(found) ? found : null
        writeRenderPrep('source_photo', url, STORY_THUMB_VERSION, { imageUrl })
        return [url, imageUrl]
      } catch {
        return [url, null]
      }
    }))
    return Object.fromEntries(entries)
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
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
      const photo = await usableSourcePhoto(url)
      writeRenderPrep('source_photo', url, SOURCE_PHOTO_CACHE_VERSION, {
        imageUrl: photo?.imageUrl ?? null,
        ...(photo?.pageText ? { pageText: photo.pageText } : {}),
      })
      return true
    } catch {
      return false
    }
  }))
  return results.filter(Boolean).length
}
