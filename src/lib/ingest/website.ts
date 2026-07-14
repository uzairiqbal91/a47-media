import * as cheerio from 'cheerio'
import { safeFetch } from '@/lib/net/safe-fetch'
import { extractFontsFromText } from '@/lib/brand/known-fonts'

/**
 * A client's website → palette, typography, logo. No vendor.
 *
 * ─── Why not `apify/website-content-crawler` ───
 *
 * It strips styling and skips images — which is exactly the brand signal we want. It is built
 * to extract *prose* for RAG. Pointing it at a brand site and asking for a palette is asking
 * the wrong tool a question it was designed not to answer.
 *
 * ─── Why not a headless browser either ───
 *
 * The plan reaches for puppeteer + `getComputedStyle`, and computed styles ARE strictly better:
 * they resolve cascades and runtime-set variables. But puppeteer on Vercel needs
 * `@sparticuz/chromium` (~50MB into a 250MB lambda), pays a cold start on every ingest, and
 * wants memory this route does not have. The plan's own words for this unit are "~100 lines,
 * zero marginal cost" — a browser is neither.
 *
 * So: fetch the HTML, follow its stylesheets, and mine what the site DECLARES. A brand site
 * declares its palette — that is what a design system IS. What we give up is a site that paints
 * itself entirely from JS at runtime, which yields less signal. That is a real limitation and
 * it is written down rather than discovered.
 *
 * Every fetch goes through `safeFetch`: the URL is operator-supplied, and it re-validates on
 * each redirect hop, so a public URL that 302s to 169.254.169.254 is rejected AT the hop.
 */

/** Enough to read a brand's CSS; not enough to OOM a lambda on a 40MB bundle. */
const MAX_HTML_BYTES = 2 * 1024 * 1024
const MAX_CSS_BYTES = 1 * 1024 * 1024
/** A brand site declares its palette in the first stylesheet or two, not the twelfth. */
const MAX_STYLESHEETS = 4

export interface WebsiteBrandSignal {
  url: string
  title: string | null
  description: string | null
  /** Hex colours, most-referenced first. */
  colors: string[]
  /** Font families, in declaration order. */
  fonts: string[]
  /** Best guess at the logo — favicon, og:image, or an <img> that says "logo". */
  logoUrl: string | null
  /** CSS custom properties whose names look like brand tokens. */
  tokens: Record<string, string>
}

export async function extractWebsiteBrand(pageUrl: string): Promise<WebsiteBrandSignal> {
  const html = await fetchText(pageUrl, MAX_HTML_BYTES)
  const $ = cheerio.load(html)

  const title = $('meta[property="og:site_name"]').attr('content')?.trim()
    || $('title').first().text().trim()
    || null

  const description = $('meta[name="description"]').attr('content')?.trim()
    || $('meta[property="og:description"]').attr('content')?.trim()
    || null

  // Inline <style> blocks plus the linked stylesheets. A brand's tokens live in one or the other.
  const inlineCss = $('style').map((_, el) => $(el).text()).get().join('\n')
  const linkedCss = await fetchStylesheets($, pageUrl)
  const css = `${inlineCss}\n${linkedCss}`

  const colors = rankColors([
    // `theme-color` is the single most deliberate colour statement a site makes.
    ...toArray($('meta[name="theme-color"]').attr('content')),
    ...findHexColors(css),
    ...findHexColors($('[style]').map((_, el) => $(el).attr('style') ?? '').get().join(';')),
  ])

  const fonts = uniq([
    ...findFontFamilies(css),
    ...extractFontsFromText(css),
  ]).slice(0, 6)

  return {
    url: pageUrl,
    title,
    description,
    colors: colors.slice(0, 8),
    fonts,
    logoUrl: findLogo($, pageUrl),
    tokens: findBrandTokens(css),
  }
}

// ─── Fetching ───

async function fetchText(url: string, maxBytes: number): Promise<string> {
  // A timeout, for the same reason every other fetch in `src/lib/net/` has one: without a signal
  // `fetch` inherits undici's 300s default, per redirect hop, and this runs inside a request with
  // a 300s budget of its own. An unresponsive origin should fail this fetch, not the whole route.
  const response = await safeFetch(url, {
    headers: { accept: 'text/html,text/css,*/*' },
    signal: AbortSignal.timeout(15_000),
  })
  if (!response.ok) throw new Error(`Fetch failed (${response.status}) for ${url}`)

  const buffer = Buffer.from(await response.arrayBuffer())
  // Truncate rather than OOM. A page over the cap still yields its <head>, which is where most
  // of the brand signal is anyway.
  return buffer.subarray(0, maxBytes).toString('utf8')
}

async function fetchStylesheets($: cheerio.CheerioAPI, pageUrl: string): Promise<string> {
  const hrefs = $('link[rel="stylesheet"]')
    .map((_, el) => $(el).attr('href'))
    .get()
    .filter(Boolean)
    .slice(0, MAX_STYLESHEETS)

  const sheets = await Promise.all(
    hrefs.map(async (href) => {
      try {
        return await fetchText(new URL(href!, pageUrl).toString(), MAX_CSS_BYTES)
      } catch {
        // One unreachable stylesheet must not fail the extraction. Partial brand signal beats none.
        return ''
      }
    }),
  )

  return sheets.join('\n')
}

// ─── Extraction ───

/** #fff, #ffffff — normalised to 6-digit lowercase so `#FFF` and `#ffffff` are one colour. */
function findHexColors(css: string): string[] {
  const found: string[] = []
  for (const match of css.matchAll(/#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})\b/g)) {
    found.push(normalizeHex(`#${match[1]}`))
  }
  return found
}

function normalizeHex(hex: string): string {
  const body = hex.slice(1).toLowerCase()
  if (body.length === 3) {
    return `#${body[0]}${body[0]}${body[1]}${body[1]}${body[2]}${body[2]}`
  }
  return `#${body}`
}

/**
 * Most-referenced first, and drop the ones every site has.
 *
 * Pure black and pure white appear in every stylesheet ever written; ranking them into a brand's
 * palette tells the operator nothing they did not know.
 */
const UBIQUITOUS = new Set(['#000000', '#ffffff'])

function rankColors(colors: string[]): string[] {
  const counts = new Map<string, number>()
  for (const c of colors) {
    if (UBIQUITOUS.has(c)) continue
    counts.set(c, (counts.get(c) ?? 0) + 1)
  }
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([color]) => color)
}

function findFontFamilies(css: string): string[] {
  const found: string[] = []
  for (const match of css.matchAll(/font-family\s*:\s*([^;}\n]+)/gi)) {
    const stack = match[1]
    for (const family of stack.split(',')) {
      const name = family.trim().replace(/^["']|["']$/g, '')
      // Generic families are not a brand's typeface.
      if (!name || /^(sans-serif|serif|monospace|cursive|fantasy|system-ui|inherit|initial|unset|var\()/i.test(name)) {
        continue
      }
      found.push(name)
    }
  }
  return found
}

/** CSS custom properties whose NAME suggests a brand token, not a layout one. */
function findBrandTokens(css: string): Record<string, string> {
  const tokens: Record<string, string> = {}
  for (const match of css.matchAll(/(--[\w-]*(?:color|brand|primary|secondary|accent|font)[\w-]*)\s*:\s*([^;}\n]+)/gi)) {
    const name = match[1].trim()
    const value = match[2].trim()
    if (!tokens[name] && value.length < 80) tokens[name] = value
  }
  return tokens
}

function findLogo($: cheerio.CheerioAPI, pageUrl: string): string | null {
  const candidates = [
    $('link[rel="icon"]').attr('href'),
    $('link[rel="shortcut icon"]').attr('href'),
    $('link[rel="apple-touch-icon"]').attr('href'),
    $('meta[property="og:image"]').attr('content'),
    // An <img> that calls itself a logo is usually telling the truth.
    $('img[class*="logo" i], img[alt*="logo" i], img[id*="logo" i]').first().attr('src'),
  ].filter(Boolean) as string[]

  for (const candidate of candidates) {
    try {
      return new URL(candidate, pageUrl).toString()
    } catch {
      continue
    }
  }
  return null
}

// ─── utils ───

function uniq<T>(items: T[]): T[] {
  return Array.from(new Set(items))
}

function toArray(value: string | undefined): string[] {
  return value ? [normalizeHex(value.trim())] : []
}
