import * as cheerio from 'cheerio'
import { safeFetch } from '@/lib/net/safe-fetch'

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
  /** Best guess at the logo. Persisted into `website_signal` (http/https only) and read by the Brand Book. */
  logoUrl: string | null
  /** CSS custom properties whose names look like brand tokens. */
  tokens: Record<string, string>
  extracted_at: string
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
  const tokens = findBrandTokens(css)
  const semanticColors = findSemanticTokenColors(tokens)
  const themeColor = parseCssColor($('meta[name="theme-color"]').attr('content')?.trim() ?? '')

  // Explicit design tokens are stronger brand evidence than incidental declarations such as
  // social-network icon colours. Two or more semantic colours constitute a declared palette;
  // only fall back to declaration frequency when the site does not expose one.
  const colors = uniq([
    ...semanticColors,
    ...toArray(themeColor),
    ...(semanticColors.length >= 2 ? [] : rankColors([
      ...findColors(stripCustomPropertyDeclarations(css)),
      ...findColors($('[style]').map((_, el) => $(el).attr('style') ?? '').get().join(';')),
    ])),
  ]).filter((color) => !UBIQUITOUS.has(color))

  const tokenFonts = findSemanticTokenFonts(tokens)
  const fonts = (tokenFonts.length > 0 ? tokenFonts : uniq(findFontFamilies(css)))
    .filter(isBrandFontFamily)
    .slice(0, 6)

  return {
    url: pageUrl,
    title,
    description,
    colors: colors.slice(0, 8),
    fonts,
    logoUrl: findLogo($, pageUrl),
    tokens,
    extracted_at: new Date().toISOString(),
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

  const reader = response.body?.getReader()
  if (!reader) throw new Error(`Fetch returned no body for ${url}`)

  const chunks: Uint8Array[] = []
  let collectedBytes = 0
  while (collectedBytes < maxBytes) {
    const { done, value } = await reader.read()
    if (done) break

    const remaining = maxBytes - collectedBytes
    const accepted = value.byteLength <= remaining ? value : value.subarray(0, remaining)
    chunks.push(accepted)
    collectedBytes += accepted.byteLength

    if (accepted.byteLength < value.byteLength || collectedBytes >= maxBytes) {
      await reader.cancel()
      break
    }
  }

  // Truncate rather than reject. A page over the cap still yields its <head>, which is where most
  // of the brand signal is anyway, without first buffering the complete response.
  return Buffer.concat(chunks, collectedBytes).toString('utf8')
}

async function fetchStylesheets($: cheerio.CheerioAPI, pageUrl: string): Promise<string> {
  const hrefs = $('link[rel="stylesheet"]')
    .map((_, el) => $(el).attr('href'))
    .get()
    .filter(Boolean)
  const selectedUrls = selectStylesheetUrls(hrefs, pageUrl)

  const sheets = await Promise.all(
    selectedUrls.map(async (url) => {
      try {
        return await fetchText(url, MAX_CSS_BYTES)
      } catch {
        // One unreachable stylesheet must not fail the extraction. Partial brand signal beats none.
        return ''
      }
    }),
  )

  return sheets.join('\n')
}

function selectStylesheetUrls(hrefs: string[], pageUrl: string): string[] {
  const page = new URL(pageUrl)
  const scored = hrefs.flatMap((href, index) => {
    try {
      const url = new URL(href, page)
      const path = url.pathname.toLowerCase()
      let score = url.origin === page.origin ? 700 : 500

      if (path.includes('/wp-content/themes/')) score = 1_000
      else if (/\/wp-content\/uploads\/(?:elementor\/css\/)?post-/.test(path)) score = 950
      else if (path.includes('/wp-content/uploads/elementor/css/')) score = 900
      else if (path.includes('/wp-content/plugins/') || path.includes('/wp-includes/')) score = 100
      else if (url.hostname === 'fonts.googleapis.com') score = 50

      return [{ url: url.toString(), score, index }]
    } catch {
      return []
    }
  })

  // When site-authored CSS exists, vendor/plugin sheets are noise rather than useful fallback.
  const authored = scored.filter(({ score }) => score >= 500)
  return (authored.length > 0 ? authored : scored)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, MAX_STYLESHEETS)
    .map(({ url }) => url)
}

// ─── Extraction ───

function findColors(css: string): string[] {
  return [
    ...findHexColors(css),
    ...findRgbColors(css),
    ...findHslColors(css),
  ]
}

/** #fff, #ffffff — normalized to 6-digit lowercase so `#FFF` and `#ffffff` are one color. */
function findHexColors(css: string): string[] {
  const found: string[] = []
  for (const match of css.matchAll(/#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})\b/g)) {
    found.push(parseHexColor(`#${match[1]}`) as string)
  }
  return found
}

function parseHexColor(hex: string): string | null {
  if (!/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(hex)) return null
  const body = hex.slice(1).toLowerCase()
  if (body.length === 3) {
    return `#${body[0]}${body[0]}${body[1]}${body[1]}${body[2]}${body[2]}`
  }
  return `#${body}`
}

function parseCssColor(value: string): string | null {
  const directHex = parseHexColor(value)
  if (directHex) return directHex

  const functional = findColors(value)[0]
  if (functional) return functional

  // Tailwind and similar systems commonly store HSL channels without the `hsl(...)` wrapper.
  if (/^-?\d+(?:\.\d+)?(?:deg|turn|rad)?\s+\d+(?:\.\d+)?%\s+\d+(?:\.\d+)?%(?:\s*\/\s*[^\s]+)?$/i.test(value)) {
    return findHslColors(`hsl(${value})`)[0] ?? null
  }

  return null
}

function findRgbColors(css: string): string[] {
  const found: string[] = []
  for (const match of css.matchAll(/rgba?\(([^)]+)\)/gi)) {
    const channels = parseColorFunctionArgs(match[1]).slice(0, 3).map(parseRgbChannel)
    if (channels.length === 3 && channels.every((c): c is number => c != null)) {
      found.push(rgbToHex(channels[0], channels[1], channels[2]))
    }
  }
  return found
}

function findHslColors(css: string): string[] {
  const found: string[] = []
  for (const match of css.matchAll(/hsla?\(([^)]+)\)/gi)) {
    const [hueRaw, saturationRaw, lightnessRaw] = parseColorFunctionArgs(match[1])
    const hue = parseHue(hueRaw)
    const saturation = parsePercent(saturationRaw)
    const lightness = parsePercent(lightnessRaw)
    if (hue != null && saturation != null && lightness != null) {
      found.push(hslToHex(hue, saturation, lightness))
    }
  }
  return found
}

function parseColorFunctionArgs(raw: string): string[] {
  const withoutAlpha = raw.split('/')[0].trim()
  return withoutAlpha.includes(',')
    ? withoutAlpha.split(',').map((part) => part.trim()).filter(Boolean)
    : withoutAlpha.split(/\s+/).map((part) => part.trim()).filter(Boolean)
}

function parseRgbChannel(raw: string | undefined): number | null {
  if (!raw) return null
  if (/^\d+(?:\.\d+)?%$/.test(raw)) {
    return clampByte((Number.parseFloat(raw) / 100) * 255)
  }
  if (!/^\d+(?:\.\d+)?$/.test(raw)) return null
  return clampByte(Number.parseFloat(raw))
}

function parseHue(raw: string | undefined): number | null {
  if (!raw) return null
  const match = raw.match(/^(-?\d+(?:\.\d+)?)(deg|turn|rad)?$/i)
  if (!match) return null
  const value = Number.parseFloat(match[1])
  const unit = match[2]?.toLowerCase()
  const degrees = unit === 'turn'
    ? value * 360
    : unit === 'rad'
      ? value * (180 / Math.PI)
      : value
  return ((degrees % 360) + 360) % 360
}

function parsePercent(raw: string | undefined): number | null {
  if (!raw || !/^\d+(?:\.\d+)?%$/.test(raw)) return null
  return Math.min(100, Math.max(0, Number.parseFloat(raw))) / 100
}

function clampByte(value: number): number {
  return Math.min(255, Math.max(0, Math.round(value)))
}

function rgbToHex(r: number, g: number, b: number): string {
  return `#${[r, g, b].map((channel) => channel.toString(16).padStart(2, '0')).join('')}`
}

function hslToHex(h: number, s: number, l: number): string {
  const c = (1 - Math.abs(2 * l - 1)) * s
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1))
  const m = l - c / 2
  const [r1, g1, b1] =
    h < 60 ? [c, x, 0]
      : h < 120 ? [x, c, 0]
        : h < 180 ? [0, c, x]
          : h < 240 ? [0, x, c]
            : h < 300 ? [x, 0, c]
              : [c, 0, x]

  return rgbToHex(
    clampByte((r1 + m) * 255),
    clampByte((g1 + m) * 255),
    clampByte((b1 + m) * 255),
  )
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

/**
 * Custom-property definitions are evidence only when their names are semantic brand tokens.
 * Excluding them from the generic fallback prevents framework defaults (notably WordPress's
 * preset rainbow) from masquerading as colours that the site actually uses.
 */
function stripCustomPropertyDeclarations(css: string): string {
  return css.replace(/--[\w-]+\s*:\s*[^;}\n]+;?/g, '')
}

function findFontFamilies(css: string): string[] {
  const found: string[] = []
  for (const match of css.matchAll(/font-family\s*:\s*([^;}\n]+)/gi)) {
    found.push(...parseFontStack(match[1]))
  }
  return found
}

function findSemanticTokenFonts(tokens: Record<string, string>): string[] {
  return uniq(Object.entries(tokens)
    .filter(([name]) => /font/i.test(name) && !NON_BRAND_TOKEN.test(name))
    .flatMap(([, value]) => parseFontStack(value)))
}

function parseFontStack(stack: string): string[] {
  return stack.split(',')
    .map((family) => family.trim().replace(/^["']|["']$/g, ''))
    .filter(isBrandFontFamily)
}

function isBrandFontFamily(name: string): boolean {
  return Boolean(name)
    && !/^-?\d+(?:\.\d+)?(?:px|rem|em|%|pt)?$/i.test(name)
    && !/^(sans-serif|serif|monospace|cursive|fantasy|system-ui|-apple-system|inherit|initial|unset|var\(|ui-|SFMono-)/i.test(name)
    && !/^(Menlo|Monaco|Consolas|Liberation Mono|Courier New|Georgia|Times|Times New Roman|Cambria)$/i.test(name)
    && !/\sFallback$/i.test(name)
}

/** CSS custom properties whose NAME suggests a brand token, not a layout one. */
function findBrandTokens(css: string): Record<string, string> {
  const tokens: Record<string, string> = {}
  for (const match of css.matchAll(/(--[\w-]*(?:color|brand|primary|secondary|accent|font)[\w-]*)\s*:\s*([^;}\n]+)/gi)) {
    const name = match[1].trim()
    const value = match[2].trim()
    if (/^--wp--preset--/i.test(name)) continue
    if (!tokens[name] && value.length < 80) tokens[name] = value
    if (Object.keys(tokens).length >= 40) break
  }
  return tokens
}

const NON_BRAND_TOKEN = /(?:^--tw-|^--wp--preset--|^--swiper-|^--iti-|foreground|shadow|ring|border|muted|disabled|sidebar|dark)/i

function findSemanticTokenColors(tokens: Record<string, string>): string[] {
  const names = Object.keys(tokens)
    .filter((name) => /(?:brand|primary|secondary|accent|color)/i.test(name))
    .filter((name) => !NON_BRAND_TOKEN.test(name))
    .sort((a, b) => tokenPriority(a) - tokenPriority(b))

  return uniq(names.flatMap((name) => {
    const color = resolveTokenColor(name, tokens, new Set())
    return color ? [color] : []
  }))
}

function tokenPriority(name: string): number {
  if (/primary/i.test(name)) return 0
  if (/brand/i.test(name)) return 1
  if (/secondary/i.test(name)) return 2
  if (/accent/i.test(name)) return 3
  return 4
}

function resolveTokenColor(
  name: string,
  tokens: Record<string, string>,
  seen: Set<string>,
): string | null {
  if (seen.has(name) || seen.size >= 5) return null
  seen.add(name)

  const value = tokens[name]
  if (!value) return null

  const reference = value.match(/^var\(\s*(--[\w-]+)(?:\s*,[^)]*)?\s*\)$/i)?.[1]
  if (reference) return resolveTokenColor(reference, tokens, seen)

  return parseCssColor(value)
}

function findLogo($: cheerio.CheerioAPI, pageUrl: string): string | null {
  const candidates = [
    $('link[rel="icon"]').attr('href'),
    $('link[rel="shortcut icon"]').attr('href'),
    $('link[rel="apple-touch-icon"]').attr('href'),
    $('meta[property="og:image"]').attr('content'),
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

function toArray(value: string | null): string[] {
  return value ? [value] : []
}
