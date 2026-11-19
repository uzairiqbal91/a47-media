/**
 * ENG-2152 — the brand book a voice is drafted from (`set_up_brand_voice` with `brandBook`).
 *
 * A brand book is read for its TEXT, and only for the voice. Unlike `link`, it is never saved as the
 * brand's website and its colours and logo are never copied onto the brand: one guidelines site can hold
 * many brands (Fish's ten faceless brands share one), so each would otherwise take that site's look.
 *
 * Only this brand's part of a page is read, and a page that never names the brand is not read at all:
 *   1. a link with a #section reads that section (a heading's chapter, or the heading and what follows
 *      it up to the next heading of its level);
 *   2. else the innermost chapter (article or section) whose OWN heading names the brand;
 *   3. else the whole page, when its title or top heading names the brand (a one-brand guide whose
 *      sections are Voice, Colours and so on);
 *   4. else a page with several chapters is refused as covering several brands, and any other page is
 *      read whole only if its text names the brand.
 *
 * Every request goes through `safeFetch` (SSRF-safe, redirects re-checked), capped like `extractText`.
 */
import { MAX_URL_BODY_SIZE, safeFetch, validateExternalURL } from '@/lib/net/safe-fetch'

/** The most of a brand book the draft reads. One brand's chapter is a few thousand words. */
export const BRAND_BOOK_TEXT_MAX = 15_000
/** Less text than this is a landing page, a link list or a bare heading, not guidelines. */
export const BRAND_BOOK_TEXT_MIN = 400

export type BrandBookRefusal = 'invalid' | 'unreadable' | 'not_html' | 'empty' | 'thin' | 'section_missing' | 'several_brands' | 'not_named'

export type BrandBookRead =
  | { ok: true; text: string; part: 'section' | 'page' }
  | { ok: false; reason: BrandBookRefusal }

export type BrandBookDeps = { fetchPage?: (url: string) => Promise<{ html: string; contentType: string }> }

const CHAPTER = 'article, section'
const HEADING = 'h1, h2, h3, h4, h5, h6'
/** Block elements a separator goes after, so minified pages do not run words together. */
const BLOCKS = 'p, li, dt, dd, h1, h2, h3, h4, h5, h6, div, section, article, header, footer, td, th, tr, br, blockquote, figcaption'

/** Letters and digits only, without a trailing "(MCP)"-style tag: "Low Light Candle Co (MCP)" → "lowlightcandleco". */
export function brandKey(name: string): string {
  return name.replace(/\([^)]*\)\s*$/, '').normalize('NFKD').replace(/&/g, 'and').toLowerCase().replace(/[^a-z0-9]/g, '')
}

/** A heading names the brand when it is the brand's name, or starts with it ("Kettle & Co — guide"). Never a shorter name. */
function namesBrand(heading: string, brandName: string): boolean {
  const h = brandKey(heading)
  const b = brandKey(brandName)
  if (b.length < 3) return false
  return h === b || h.startsWith(b)
}

async function fetchPage(url: string): Promise<{ html: string; contentType: string }> {
  const response = await safeFetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (compatible; BrandAnalysisBot/1.0)',
      Accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
    },
    signal: AbortSignal.timeout(20_000),
  })
  if (!response.ok) throw new Error(`brand book answered ${response.status}`)
  const reader = response.body?.getReader()
  if (!reader) throw new Error('brand book has no body')
  const chunks: Uint8Array[] = []
  let total = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.length
    if (total > MAX_URL_BODY_SIZE) { await reader.cancel(); break }
    chunks.push(value)
  }
  return { html: new TextDecoder().decode(Buffer.concat(chunks)), contentType: response.headers.get('content-type') ?? '' }
}

const tidy = (text: string) => text.replace(/\s+/g, ' ').trim()

/** This brand's part of a brand book page, as text. Never throws. */
export async function readBrandBook(url: string, brandName: string, deps: BrandBookDeps = {}): Promise<BrandBookRead> {
  let parsed: URL
  try {
    parsed = new URL(url.trim())
    validateExternalURL(parsed.toString())
  } catch {
    return { ok: false, reason: 'invalid' }
  }
  let fragment = ''
  try {
    fragment = decodeURIComponent(parsed.hash.replace(/^#/, ''))
  } catch {
    return { ok: false, reason: 'section_missing' }
  }
  let page: { html: string; contentType: string }
  try {
    page = await (deps.fetchPage ?? fetchPage)(parsed.toString())
  } catch (error) {
    console.error('[mcp/brand-book] page could not be read', error instanceof Error ? error.message : 'unknown')
    return { ok: false, reason: 'unreadable' }
  }
  if (page.contentType && !/html|xml|text\/plain/i.test(page.contentType)) return { ok: false, reason: 'not_html' }

  const cheerio = await import('cheerio')
  const $ = cheerio.load(page.html)
  $('script, style, noscript, iframe, svg, img, template, [hidden]').remove()
  $(BLOCKS).append('\n')

  const result = (text: string, part: 'section' | 'page'): BrandBookRead => {
    const clean = tidy(text)
    if (!clean) return { ok: false, reason: 'empty' }
    if (clean.length < BRAND_BOOK_TEXT_MIN) return { ok: false, reason: 'thin' }
    return { ok: true, part, text: clean.slice(0, BRAND_BOOK_TEXT_MAX) }
  }

  if (fragment) {
    const target = $('[id]').filter((_, el) => $(el).attr('id') === fragment).first()
    if (target.length === 0) return { ok: false, reason: 'section_missing' }
    const tag = (target.prop('tagName') ?? '').toLowerCase()
    if (!/^h[1-6]$/.test(tag)) return result(target.text(), 'section')
    const chapter = target.closest(CHAPTER)
    if (chapter.length > 0) return result(chapter.text(), 'section')
    // A heading in a flat page: it and what follows, up to the next heading of its level or higher.
    const level = Number(tag[1])
    const stop = Array.from({ length: level }, (_, i) => `h${i + 1}`).join(', ')
    return result(`${target.text()}\n${target.nextUntil(stop).text()}`, 'section')
  }

  // A chapter's OWN heading: the first heading whose nearest chapter is this one, so a wrapper around
  // all the brands never takes the first brand's heading.
  const chapters = $(CHAPTER).toArray().map((el) => {
    const own = $(el).find(HEADING).filter((_, h) => $(h).closest(CHAPTER).get(0) === el).first()
    return { el, heading: tidy(own.text()) }
  }).filter((chapter) => chapter.heading)
  const named = chapters.filter((chapter) => namesBrand(chapter.heading, brandName))
  // The innermost named chapter: one with no named chapter inside it.
  const innermost = named.find((chapter) => !named.some((other) => other !== chapter && $(chapter.el).find(other.el).length > 0))
  if (innermost) return result($(innermost.el).text(), 'section')

  const body = $('body').text() || $.root().text()
  // A near-empty page is a landing page or link list, whoever it names.
  if (tidy(body).length < BRAND_BOOK_TEXT_MIN) return result(body, 'page')
  const pageNames = [$('title').first().text(), $('h1').first().text()].some((text) => namesBrand(tidy(text), brandName))
  if (pageNames) return result(body, 'page')
  if (chapters.length >= 2) return { ok: false, reason: 'several_brands' }
  if (brandKey(body).includes(brandKey(brandName))) return result(body, 'page')
  return { ok: false, reason: 'not_named' }
}

/** What to tell the person when a brand book could not be used. Nothing is drafted then. */
export function brandBookRefusal(reason: BrandBookRefusal, brandName: string): string {
  switch (reason) {
    case 'invalid':
      return 'That brand book link is not one I can read. Give an http or https link to the brand book page. Nothing was changed.'
    case 'unreadable':
      return 'The brand book page could not be read just now. Check the link opens in a browser, then try again. Nothing was changed.'
    case 'not_html':
      return 'That brand book link is not a web page (a PDF or a file). Give the link to the brand book as a web page. Nothing was changed.'
    case 'empty':
      return 'The brand book page has no text to read (it may be built only from pictures). Leave brandBook out, or give a page with the guidelines as text. Nothing was changed.'
    case 'thin':
      return 'That page or section has almost no guidelines on it (it may only link to the brand book). Give the link to the brand book page itself. Nothing was changed.'
    case 'section_missing':
      return 'The brand book page has no section with that #name. Give the link to the page, or to the section for this brand. Nothing was changed.'
    case 'several_brands':
      return `That brand book covers several brands and none of its chapters is named ${brandName}. Give the link to ${brandName}'s own section (the link ending in #…). Nothing was changed.`
    case 'not_named':
      return `That page never names ${brandName}, so it may be another brand's book. Give the link to ${brandName}'s own brand book or section. Nothing was changed.`
  }
}
