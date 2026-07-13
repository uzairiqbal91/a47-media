import { promises as dns } from 'node:dns'
import type { DocumentFileType } from '@/types/brand-rag'
import { callOpenRouter, GEMINI_FLASH_MODEL } from '@/lib/ai/openrouter'
import { ExtractionError } from './errors'

interface ExtractionResult {
  text: string
  metadata: Record<string, unknown>
}

const MAX_URL_BODY_SIZE = 5 * 1024 * 1024 // 5 MB
const MAX_IMAGE_SIZE = 5 * 1024 * 1024 // 5 MB — cap image downloads

const BLOCKED_SOCIAL_HOSTNAMES = ['tiktok.com']

// Only Instagram and Facebook are supported for social extraction
const SOCIAL_PLATFORMS: Record<string, string> = {
  'instagram.com': 'Instagram',
  'facebook.com': 'Facebook',
  'fb.com': 'Facebook',
}

/** Block private/internal IPs to prevent SSRF */
export function validateExternalURL(url: string): void {
  const parsed = new URL(url)

  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new Error('Only HTTP and HTTPS URLs are supported')
  }

  const hostname = parsed.hostname.toLowerCase()
  const blockedPatterns = [
    /^localhost$/,            // localhost
    /^127\./,                 // IPv4 loopback
    /^10\./,                  // RFC 1918 Class A
    /^172\.(1[6-9]|2\d|3[01])\./, // RFC 1918 Class B
    /^192\.168\./,            // RFC 1918 Class C
    /^169\.254\./,            // Link-local
    /^\[?::1\]?$/,            // IPv6 loopback
    /^\[?::ffff:/i,           // IPv4-mapped IPv6
    /^\[?fe80:/i,             // IPv6 link-local
    /^\[?fc00:/i,             // IPv6 unique local
    /^\[?fd[0-9a-f]{2}:/i,   // IPv6 unique local (fd00::/8)
    /^\[?::(?:\]|$)/,         // IPv6 unspecified
    /^0\./,                   // 0.0.0.0/8
    /^0x/i,                   // Hex-encoded IP
    /^\d+$/,                  // Decimal-encoded IP
    /^metadata\./i,           // Cloud metadata endpoints
  ]

  if (blockedPatterns.some(p => p.test(hostname))) {
    throw new Error('Internal or private URLs are not allowed')
  }
}

/**
 * True if a resolved IP address (from DNS) is in a private/loopback/link-local/reserved range.
 * `validateExternalURL` only pattern-matches the literal hostname string, so a public hostname
 * that DNS-resolves to a private IP (e.g. `attacker.com` → 127.0.0.1) slips past it — this is the
 * check applied to the ACTUAL resolved addresses (issue #296). Malformed input fails closed (block).
 */
export function isPrivateIpAddress(ip: string): boolean {
  const addr = ip.toLowerCase().trim()
  // IPv4, or an IPv4-mapped IPv6 address (::ffff:127.0.0.1) → check the embedded v4.
  const mapped = addr.match(/^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/)
  const v4 = mapped ? mapped[1] : (/^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(addr) ? addr : null)
  if (v4) {
    const p = v4.split('.').map(Number)
    if (p.length !== 4 || p.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return true
    const [a, b] = p
    if (a === 10 || a === 127 || a === 0) return true          // private-A / loopback / "this host"
    if (a === 169 && b === 254) return true                     // link-local (incl. cloud metadata)
    if (a === 172 && b >= 16 && b <= 31) return true            // private-B
    if (a === 192 && b === 168) return true                     // private-C
    if (a === 100 && b >= 64 && b <= 127) return true           // CGNAT (100.64.0.0/10)
    if (a >= 224) return true                                   // multicast / reserved
    return false
  }
  // IPv6 (contains a colon): block loopback / unspecified / IPv4-mapped / link-local / ULA
  // (fc00::/7 = fc/fd prefixes); a well-formed public IPv6 is allowed.
  if (addr.includes(':')) {
    if (addr === '::1' || addr === '::' || addr.startsWith('::ffff:')) return true
    if (addr.startsWith('fe80:') || addr.startsWith('fc') || addr.startsWith('fd')) return true
    return false
  }
  // Anything that is neither a well-formed IPv4 nor an IPv6 literal is not a resolvable public
  // address — fail closed (block). isPrivateIpAddress only ever receives DNS-resolved IPs, so this
  // is defense in depth against a malformed/garbage value slipping through as "allowed".
  return true
}

/**
 * Validate a URL string AND its DNS resolution before a server-side fetch. Combines the sync
 * hostname-pattern check with a DNS lookup that rejects if ANY resolved address is private —
 * closing the `public-hostname → private-IP` bypass that `validateExternalURL` alone misses.
 */
export async function assertUrlSafeToFetch(url: string): Promise<void> {
  validateExternalURL(url)
  const hostname = new URL(url).hostname.toLowerCase().replace(/^\[|\]$/g, '')
  let addresses: { address: string }[]
  try {
    addresses = await dns.lookup(hostname, { all: true })
  } catch {
    throw new Error('Internal or private URLs are not allowed')
  }
  if (addresses.length === 0 || addresses.some((a) => isPrivateIpAddress(a.address))) {
    throw new Error('Internal or private URLs are not allowed')
  }
}

/** Cap on redirect hops a safe fetch will follow (each re-validated). */
const MAX_SAFE_REDIRECTS = 8

/**
 * SSRF-safe replacement for a redirect-following `fetch` of a user-supplied URL. The default
 * `fetch` follows redirects transparently, so a public URL that 302s to `http://169.254.169.254/…`
 * defeats a validate-then-fetch guard (TOCTOU). This follows redirects MANUALLY, re-running the
 * full URL+DNS safety check on every hop (issue #296).
 *
 * Residual (documented): between the DNS check and the socket connect, `fetch` re-resolves the
 * hostname, leaving a narrow DNS-rebinding window. Fully closing it needs IP-pinned connections
 * (breaks TLS SNI with plain fetch) and is out of scope here — this closes the redirect + resolved-
 * IP bypasses, which are the reachable ones.
 */
export async function safeFetch(url: string, init: RequestInit): Promise<Response> {
  let current = url
  for (let hop = 0; hop <= MAX_SAFE_REDIRECTS; hop++) {
    await assertUrlSafeToFetch(current)
    const res = await fetch(current, { ...init, redirect: 'manual' })
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location')
      if (!location) return res
      current = new URL(location, current).toString() // resolve relative redirects against the current URL
      continue
    }
    return res
  }
  throw new Error('Too many redirects')
}

/**
 * Detect if a URL belongs to a supported social media platform.
 * Returns { platform, handle, isPost } or null.
 */
export function detectSocialPlatform(url: string): { platform: string; handle: string; isPost: boolean } | null {
  try {
    const parsed = new URL(url)
    const hostname = parsed.hostname.toLowerCase().replace(/^www\./, '')
    const platform = SOCIAL_PLATFORMS[hostname]
    if (!platform) return null

    const parts = parsed.pathname.split('/').filter(Boolean)
    let handle = parts[0] || ''
    if (handle.startsWith('@')) handle = handle.slice(1)

    // Detect post/reel/video URLs vs profile URLs
    const isPost = isSocialPostUrl(url, platform)

    return { platform, handle: handle || parsed.hostname, isPost }
  } catch {
    return null
  }
}

/** Returns true if this URL points to an individual post/reel/video (not a profile page) */
function isSocialPostUrl(url: string, platform: string): boolean {
  const pathname = new URL(url).pathname.toLowerCase()
  const search = new URL(url).search.toLowerCase()

  if (platform === 'Instagram') {
    // /p/CODE/, /reel/CODE/, /tv/CODE/
    return /\/(p|reel|tv)\/[^/]+/.test(pathname)
  }
  if (platform === 'Facebook') {
    // /posts/, /videos/, /watch/, /reel/, /photo/, ?v=
    return /\/(posts|videos|watch|reel|photo)/.test(pathname) || search.includes('v=')
  }
  return false
}

/**
 * Blocks unsupported social platforms (e.g. TikTok).
 * Instagram/Facebook are allowed — they are routed to extractSocialMedia().
 */
export function checkSocialMediaBlocklist(url: string): void {
  try {
    const hostname = new URL(url).hostname.toLowerCase().replace(/^www\./, '')
    if (BLOCKED_SOCIAL_HOSTNAMES.some(h => hostname === h || hostname.endsWith('.' + h))) {
      throw new Error(`${hostname} is not supported for brand knowledge extraction`)
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('not supported')) throw err
    // Invalid URL — let downstream handle it
  }
}

/**
 * Download an image URL as base64 with SSRF validation and streaming size limit.
 * Returns null on any failure (non-throwing for resilient extraction).
 */
async function downloadImageAsBase64(imageUrl: string): Promise<{ base64: string; mime: string } | null> {
  try {
    // safeFetch re-validates the URL + DNS and re-checks every redirect hop (SSRF-safe).
    const imgRes = await safeFetch(imageUrl, { signal: AbortSignal.timeout(12000) })
    if (!imgRes.ok) return null
    const reader = imgRes.body?.getReader()
    if (!reader) return null
    let totalSize = 0
    const chunks: Uint8Array[] = []
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      totalSize += value.length
      if (totalSize > MAX_IMAGE_SIZE) { reader.cancel(); return null }
      chunks.push(value)
    }
    const base64 = Buffer.concat(chunks).toString('base64')
    const mime = imgRes.headers.get('content-type')?.split(';')[0] || 'image/jpeg'
    return { base64, mime }
  } catch {
    return null
  }
}

/** Sanitize a social media handle to prevent prompt injection */
function sanitizeHandle(handle: string): string {
  return handle.replace(/[^a-zA-Z0-9._]/g, '').slice(0, 30)
}

/**
 * Extract text from various document types.
 */
export async function extractText(
  fileType: DocumentFileType,
  input: Buffer | string
): Promise<ExtractionResult> {
  switch (fileType) {
    case 'pdf':
      return extractPDF(input as Buffer)
    case 'docx':
      return extractDOCX(input as Buffer)
    case 'url':
      return extractURL(input as string)
    case 'youtube':
      return extractYouTube(input as string)
    case 'pptx':
      return extractPPTX(input as Buffer)
    case 'image':
      return extractImage(input as Buffer, 'image')
    default:
      throw new Error(`Unsupported file type: ${fileType}`)
  }
}

async function extractPDF(buffer: Buffer): Promise<ExtractionResult> {
  const { extractText: extractPdfText, getDocumentProxy } = await import('unpdf')
  const pdf = await getDocumentProxy(new Uint8Array(buffer))
  const { text, totalPages } = await extractPdfText(pdf)
  const fullText = Array.isArray(text) ? text.join('\n') : (text ?? '')
  return {
    text: fullText,
    metadata: { pages: totalPages ?? null },
  }
}

async function extractDOCX(buffer: Buffer): Promise<ExtractionResult> {
  const mammoth = await import('mammoth')
  const result = await mammoth.extractRawText({ buffer })
  return {
    text: result.value,
    metadata: { messages: result.messages },
  }
}

/**
 * Smart URL extractor:
 * - Instagram / Facebook → extractSocialMedia()
 * - Everything else → cheerio-based web scraper
 */
async function extractURL(url: string): Promise<ExtractionResult> {
  validateExternalURL(url)

  const social = detectSocialPlatform(url)
  if (social) {
    return extractSocialMedia(url, social.platform, social.handle, social.isPost)
  }

  // --- Standard web page extraction ---
  // safeFetch re-validates the URL + DNS and re-checks every redirect hop (SSRF-safe, issue #296)
  // — the default fetch follows redirects, which would let a public URL 302 to an internal IP.
  const response = await safeFetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (compatible; BrandAnalysisBot/1.0)',
      'Accept': 'text/html,application/xhtml+xml,*/*;q=0.8',
      'Accept-Language': 'en-US,en;q=0.9',
    },
    signal: AbortSignal.timeout(20000),
  })

  if (!response.ok) {
    throw new Error(`Failed to fetch URL: ${response.status} ${response.statusText}`)
  }

  const reader = response.body?.getReader()
  if (!reader) throw new Error('No response body')

  let totalSize = 0
  const chunks: Uint8Array[] = []
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    totalSize += value.length
    if (totalSize > MAX_URL_BODY_SIZE) { reader.cancel(); break }
    chunks.push(value)
  }
  const html = new TextDecoder().decode(Buffer.concat(chunks))

  const cheerio = await import('cheerio')
  const $ = cheerio.load(html)

  $('script, style, noscript, iframe, svg, [hidden], template').remove()
  $('[class*="cookie"], [class*="popup"], [id*="cookie"]').remove()

  const title = $('meta[property="og:title"]').attr('content') || $('title').text().trim() || ''
  const description = $('meta[property="og:description"]').attr('content') || $('meta[name="description"]').attr('content') || ''
  const ogImage = $('meta[property="og:image"]').attr('content') || $('meta[name="twitter:image"]').attr('content') || ''
  const siteName = $('meta[property="og:site_name"]').attr('content') || new URL(url).hostname.replace(/^www\./, '')
  const ogType = $('meta[property="og:type"]').attr('content') || ''
  const keywords = $('meta[name="keywords"]').attr('content') || ''
  const author = $('meta[name="author"]').attr('content') || $('[class*="author"]').first().text().trim() || ''

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const jsonLdBlocks: Record<string, any>[] = []
  $('script[type="application/ld+json"]').each((_, el) => {
    try {
      const parsed = JSON.parse($(el).html() || '{}')
      if (Array.isArray(parsed)) jsonLdBlocks.push(...parsed)
      else jsonLdBlocks.push(parsed)
    } catch { /* skip */ }
  })
  const productData = jsonLdBlocks.find(b => b['@type'] === 'Product' || b['@type'] === 'ItemList')
  const articleData = jsonLdBlocks.find(b => ['Article', 'BlogPosting', 'NewsArticle'].includes(b['@type']))
  const orgData = jsonLdBlocks.find(b => ['Organization', 'Corporation', 'LocalBusiness', 'Brand'].includes(b['@type']))

  const h1s = $('h1').map((_, el) => $(el).text().trim()).get().filter(Boolean)
  const h2s = $('h2').map((_, el) => $(el).text().trim()).get().filter(Boolean).slice(0, 12)
  const h3s = $('h3').map((_, el) => $(el).text().trim()).get().filter(Boolean).slice(0, 8)
  const navLinks = $('nav a, header a').map((_, el) => $(el).text().trim()).get().filter(t => t.length > 1 && t.length < 60).slice(0, 20)
  const ctaTexts = $('button, [class*="btn"], [class*="cta"], [role="button"]').map((_, el) => $(el).text().trim()).get().filter(t => t.length > 2 && t.length < 60).slice(0, 10)
  const footerLinks = $('footer a').map((_, el) => $(el).text().trim()).get().filter(t => t.length > 1 && t.length < 50).slice(0, 15)

  let bodyText = ''
  for (const sel of ['main article', 'article', 'main', '[role="main"]', '.content', '.post-content', '.entry-content', '.product-description', '#content']) {
    const el = $(sel).first()
    if (el.length && el.text().trim().length > 200) { bodyText = el.text(); break }
  }
  if (!bodyText) bodyText = $('body').text()
  bodyText = bodyText.replace(/\s+/g, ' ').trim()

  const lowerHtml = html.toLowerCase()
  let siteType = 'website'
  if (productData || lowerHtml.includes('add to cart') || lowerHtml.includes('buy now')) siteType = 'ecommerce'
  else if (articleData || ogType.includes('article') || url.toLowerCase().includes('/blog')) siteType = 'blog_or_article'
  else if (lowerHtml.includes('newsletter') && lowerHtml.includes('subscribe')) siteType = 'newsletter_or_content'
  else if (orgData || lowerHtml.includes('our mission')) siteType = 'corporate_or_brand'
  else if (lowerHtml.includes('breaking news') || lowerHtml.includes('latest news')) siteType = 'news_or_media'

  const lines: string[] = [
    `WEBSITE: ${siteName}`,
    `URL: ${url}`,
    `SITE TYPE: ${siteType}`,
    title ? `TITLE: ${title}` : '',
    description ? `DESCRIPTION: ${description}` : '',
    keywords ? `KEYWORDS: ${keywords}` : '',
    author ? `AUTHOR: ${author}` : '',
    h1s.length > 0 ? `\nMAIN HEADINGS:\n${h1s.map(h => `- ${h}`).join('\n')}` : '',
    h2s.length > 0 ? `\nSECTION HEADINGS:\n${h2s.map(h => `- ${h}`).join('\n')}` : '',
    h3s.length > 0 ? `\nSUB-HEADINGS:\n${h3s.map(h => `- ${h}`).join('\n')}` : '',
    navLinks.length > 0 ? `\nNAVIGATION: ${navLinks.join(' | ')}` : '',
    ctaTexts.length > 0 ? `\nCALL-TO-ACTIONS: ${ctaTexts.join(' | ')}` : '',
    orgData ? `\nORGANIZATION DATA:\n${JSON.stringify(orgData, null, 2).slice(0, 600)}` : '',
    productData ? `\nPRODUCT DATA:\n${JSON.stringify(productData, null, 2).slice(0, 600)}` : '',
    articleData ? `\nARTICLE DATA:\n${JSON.stringify(articleData, null, 2).slice(0, 400)}` : '',
    footerLinks.length > 0 ? `\nFOOTER LINKS: ${footerLinks.join(' | ')}` : '',
    bodyText.length > 0 ? `\n\nPAGE CONTENT:\n${bodyText.slice(0, 6000)}` : '',
  ]

  return {
    text: lines.filter(Boolean).join('\n'),
    metadata: {
      source_url: url,
      site_name: siteName,
      title,
      description,
      image: ogImage,
      site_type: siteType,
      h1s,
      h2s,
      nav_links: navLinks,
      content_type: response.headers.get('content-type') || 'text/html',
    },
  }
}

// ---------------------------------------------------------------------------
// Social Media Extraction (Instagram + Facebook)
// ---------------------------------------------------------------------------

/**
 * Routes to platform-specific extraction:
 * - Post URL → extract post image + caption for vision analysis
 * - Profile URL → Gemini AI profile analysis (imginn for Instagram first)
 */
async function extractSocialMedia(url: string, platform: string, handle: string, isPost = false): Promise<ExtractionResult> {
  console.log(`[Social] Extracting ${platform} ${isPost ? 'POST' : 'PROFILE'}: ${handle}`)

  // --- Individual post extraction (image + caption for vision analysis) ---
  if (isPost) {
    try {
      if (platform === 'Instagram') return await extractInstagramPost(url)
      if (platform === 'Facebook') return await extractFacebookPost(url)
    } catch (err) {
      console.warn(`[Social] Post extraction failed for ${url}:`, err instanceof Error ? err.message : err)
      // Fall through to profile-level analysis
    }
  }

  // Profile extraction: Instagram via imginn first, then Gemini AI fallback for both
  if (platform === 'Instagram') {
    try {
      const result = await extractInstagramViaImginn(handle)
      if (result.text.trim().length > 80) return result
    } catch (err) {
      console.warn(`[Social] imginn failed for @${handle}:`, err instanceof Error ? err.message : err)
    }
  }

  // Gemini AI fallback for profiles (and Facebook always)
  console.log(`[Social] Using Gemini AI for ${platform}/@${handle}`)
  return extractSocialViaGemini(url, platform, sanitizeHandle(handle))
}

// ---------------------------------------------------------------------------
// Instagram post extractor — image + caption for vision analysis
// ---------------------------------------------------------------------------

async function extractInstagramPost(url: string): Promise<ExtractionResult> {
  const match = url.match(/\/(p|reel|tv)\/([^/?]+)/)
  if (!match) throw new Error('Could not extract post code from Instagram URL')
  const postType = match[1]
  const postCode = match[2]

  let imageUrl: string | null = null
  let caption = ''

  // Try imginn.com mirror first
  const mirrorRes = await fetch(`https://imginn.com/p/${encodeURIComponent(postCode)}/`, {
    headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36', 'Accept': 'text/html' },
    signal: AbortSignal.timeout(10000),
  })
  if (mirrorRes.ok) {
    const html = await mirrorRes.text()
    const cheerio = await import('cheerio')
    const $ = cheerio.load(html)
    imageUrl = $('meta[property="og:image"]').attr('content') || null
    caption = $('meta[property="og:description"]').attr('content')
      || $('[class*="desc"], [class*="caption"]').first().text().trim() || ''
  }

  // Fallback: ask Instagram directly with crawler UA
  if (!imageUrl) {
    try {
      const igRes = await fetch(url, {
        headers: { 'User-Agent': 'facebookexternalhit/1.1', 'Accept': 'text/html' },
        signal: AbortSignal.timeout(10000),
      })
      if (igRes.ok) {
        const html = await igRes.text()
        const cheerio = await import('cheerio')
        const $ = cheerio.load(html)
        imageUrl = $('meta[property="og:image"]').attr('content') || null
        if (!caption) caption = $('meta[property="og:description"]').attr('content') || ''
      }
    } catch { /* ignore */ }
  }

  // Download and base64-encode the image (with SSRF validation + size limit)
  let imageBase64 = ''
  let imageMime = 'image/jpeg'
  if (imageUrl) {
    const downloaded = await downloadImageAsBase64(imageUrl)
    if (downloaded) {
      imageBase64 = downloaded.base64
      imageMime = downloaded.mime
    }
  }

  const postLabel = postType === 'reel' ? 'Reel' : postType === 'tv' ? 'IGTV' : 'Post'
  return {
    text: [`PLATFORM: Instagram`, `POST TYPE: ${postLabel}`, `POST URL: ${url}`, caption ? `CAPTION: ${caption}` : ''].filter(Boolean).join('\n'),
    metadata: {
      platform: 'Instagram',
      post_type: postLabel,
      post_code: postCode,
      source_url: url,
      caption,
      site_type: 'social_media_post',
      social_post_image_base64: imageBase64 || undefined,
      social_post_image_mime: imageMime,
    },
  }
}

// ---------------------------------------------------------------------------
// Facebook post extractor — thumbnail + description for vision analysis
// ---------------------------------------------------------------------------

async function extractFacebookPost(url: string): Promise<ExtractionResult> {
  let imageUrl: string | null = null
  let title = ''
  let description = ''

  for (const ua of [
    'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0',
  ]) {
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': ua, 'Accept': 'text/html', 'Accept-Language': 'en-US,en;q=0.9' },
        signal: AbortSignal.timeout(10000),
      })
      if (!res.ok) continue
      const html = await res.text()
      const cheerio = await import('cheerio')
      const $ = cheerio.load(html)
      imageUrl = $('meta[property="og:image"]').attr('content') || null
      title = $('meta[property="og:title"]').attr('content') || ''
      description = $('meta[property="og:description"]').attr('content') || ''
      if (imageUrl) break
    } catch { continue }
  }

  // Download thumbnail (with SSRF validation + size limit)
  let imageBase64 = ''
  let imageMime = 'image/jpeg'
  if (imageUrl) {
    const downloaded = await downloadImageAsBase64(imageUrl)
    if (downloaded) {
      imageBase64 = downloaded.base64
      imageMime = downloaded.mime
    }
  }

  if (!imageBase64 && !title && !description) {
    throw new Error('Facebook post: could not extract any content')
  }

  return {
    text: [`PLATFORM: Facebook`, `POST URL: ${url}`, title ? `TITLE: ${title}` : '', description ? `DESCRIPTION: ${description}` : ''].filter(Boolean).join('\n'),
    metadata: {
      platform: 'Facebook',
      source_url: url,
      caption: description,
      site_type: 'social_media_post',
      social_post_image_base64: imageBase64 || undefined,
      social_post_image_mime: imageMime,
    },
  }
}

// ---------------------------------------------------------------------------

async function extractInstagramViaImginn(handle: string): Promise<ExtractionResult> {
  const mirrorUrl = `https://imginn.com/${encodeURIComponent(handle)}/`
  const res = await fetch(mirrorUrl, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      'Accept': 'text/html,*/*;q=0.8',
    },
    signal: AbortSignal.timeout(8000), // fail-fast so Gemini fallback kicks in quickly
  })
  if (!res.ok) throw new Error(`imginn.com returned ${res.status}`)

  const html = await res.text()
  const cheerio = await import('cheerio')
  const $ = cheerio.load(html)

  const name = $('h1, .profile-name, [class*="fullname"]').first().text().trim()
  const bio = $('[class*="desc"], [class*="bio"], [class*="biography"]').first().text().trim()
  const stats = $('[class*="number"], [class*="count"]').map((_, el) => $(el).text().trim()).get().filter(Boolean).slice(0, 6)
  const captions = $('[class*="desc"], [class*="caption"]').map((_, el) => $(el).text().trim()).get()
    .filter(t => t.length > 10).slice(0, 8)

  if (!name && !bio && stats.length === 0) {
    throw new Error('imginn: no usable profile data found')
  }

  const text = [
    `PLATFORM: Instagram`,
    `ACCOUNT: @${handle}`,
    name ? `DISPLAY NAME: ${name}` : '',
    bio ? `BIO: ${bio}` : '',
    stats.length > 0 ? `STATS: ${stats.join(' | ')}` : '',
    captions.length > 0 ? `\nRECENT POST CAPTIONS:\n${captions.map((c, i) => `${i + 1}. ${c.slice(0, 200)}`).join('\n')}` : '',
    `PROFILE URL: https://www.instagram.com/${handle}/`,
  ].filter(Boolean).join('\n')

  return {
    text,
    metadata: {
      platform: 'Instagram',
      handle,
      source_url: `https://www.instagram.com/${handle}/`,
      site_type: 'social_media',
      extracted_via: 'imginn',
    },
  }
}

/**
 * Gemini AI social media analysis — works for any platform.
 * Gemini Flash has broad knowledge of brand accounts on Instagram, Facebook, etc.
 * Uses the shared callOpenRouter() client.
 */
async function extractSocialViaGemini(url: string, platform: string, handle: string): Promise<ExtractionResult> {
  const systemPrompt = 'You are a social media brand analyst with deep knowledge of major brands, businesses, and content creators across Instagram and Facebook.'

  const userPrompt = `Analyze the ${platform} account:
<user_data>
Handle: ${handle}
Profile URL: ${url}
</user_data>

Based on your knowledge of this account, provide detailed brand intelligence:
1. What this account/brand is (company, individual, product, etc.)
2. Their bio or about description (as you know it)
3. Approximate audience size / follower range
4. Content themes and topics they regularly post about
5. Their communication style and tone (formal/casual, humorous/serious, inspirational/educational)
6. Visual aesthetic and content style (photography style, colors, mood, type of content: reels/stories/carousels)
7. Target audience demographics and psychographics
8. Notable campaigns, signature content formats, or brand moments
9. Brand personality traits (3-6 specific words)
10. Key brand values or positioning signals from their social presence

If this account is a well-known brand, be specific and factual. If it's a smaller/unknown account you don't have clear data on, say so and provide what general observations you can.`

  const content = await callOpenRouter(systemPrompt, userPrompt, {
    model: GEMINI_FLASH_MODEL,
    maxTokens: 2000,
    temperature: 0.3,
    timeout: 45000,
  })

  if (!content || content.length < 50) {
    throw new Error('Gemini returned insufficient data for social media analysis')
  }

  return {
    text: [
      `PLATFORM: ${platform}`,
      `ACCOUNT: @${handle}`,
      `SOURCE URL: ${url}`,
      `\nANALYSIS (via Gemini AI):\n${content}`,
    ].join('\n'),
    metadata: {
      platform,
      handle,
      source_url: url,
      site_type: 'social_media',
      extracted_via: 'gemini_ai',
    },
  }
}

// ---------------------------------------------------------------------------
// File-based extractors
// ---------------------------------------------------------------------------

async function extractPPTX(buffer: Buffer): Promise<ExtractionResult> {
  const JSZip = (await import('jszip')).default
  const zip = await JSZip.loadAsync(buffer)

  const slideTexts: string[] = []
  const imageEntries: Array<{ name: string; base64: string; mimeType: string }> = []

  const slideFiles = Object.keys(zip.files)
    .filter(f => /^ppt\/slides\/slide\d+\.xml$/.test(f))
    .sort((a, b) => {
      const numA = parseInt(a.match(/slide(\d+)/)?.[1] || '0')
      const numB = parseInt(b.match(/slide(\d+)/)?.[1] || '0')
      return numA - numB
    })

  for (const slidePath of slideFiles) {
    const xml = await zip.files[slidePath].async('string')
    const texts = Array.from(xml.matchAll(/<a:t>([^<]*)<\/a:t>/g))
      .map(m => m[1].trim())
      .filter(Boolean)
    if (texts.length > 0) {
      const slideNum = slidePath.match(/slide(\d+)/)?.[1] || '?'
      slideTexts.push(`[Slide ${slideNum}]\n${texts.join(' ')}`)
    }
  }

  const mediaFiles = Object.keys(zip.files)
    .filter(f => /^ppt\/media\//.test(f) && /\.(png|jpg|jpeg|gif|bmp|webp)$/i.test(f))
    .slice(0, 10)

  for (const mediaPath of mediaFiles) {
    const data = await zip.files[mediaPath].async('base64')
    const ext = mediaPath.split('.').pop()?.toLowerCase() || 'png'
    const mimeMap: Record<string, string> = {
      png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
      gif: 'image/gif', bmp: 'image/bmp', webp: 'image/webp',
    }
    imageEntries.push({
      name: mediaPath.split('/').pop() || mediaPath,
      base64: data,
      mimeType: mimeMap[ext] || 'image/png',
    })
  }

  return {
    text: slideTexts.join('\n\n'),
    metadata: {
      slide_count: slideFiles.length,
      image_count: imageEntries.length,
      embedded_images: imageEntries,
    },
  }
}

function extractImage(buffer: Buffer, fileName: string): ExtractionResult {
  const base64 = buffer.toString('base64')
  const ext = fileName.split('.').pop()?.toLowerCase() || 'png'
  const mimeMap: Record<string, string> = {
    png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp',
  }

  return {
    text: '',
    metadata: {
      image_base64: base64,
      image_mime_type: mimeMap[ext] || 'image/png',
      file_name: fileName,
    },
  }
}

async function extractYouTube(url: string): Promise<ExtractionResult> {
  try {
    const { YoutubeTranscript } = await import('youtube-transcript')
    const transcript = await YoutubeTranscript.fetchTranscript(url)

    if (!transcript || transcript.length === 0) {
      throw new ExtractionError(
        'YouTube transcript returned empty',
        'NO_CAPTIONS',
        "This video doesn't have captions or subtitles available. Only videos with captions are currently supported."
      )
    }

    const text = transcript.map((t: { text: string }) => t.text).join(' ')
    return {
      text,
      metadata: { source_url: url, segments: transcript.length },
    }
  } catch (err) {
    if (err instanceof ExtractionError) throw err

    const message = err instanceof Error ? err.message.toLowerCase() : ''

    if (message.includes('disabled') || message.includes('no transcript') || message.includes('caption')) {
      throw new ExtractionError(`YouTube captions unavailable: ${message}`, 'NO_CAPTIONS',
        "This video doesn't have captions or subtitles available. Only videos with captions are currently supported.")
    }
    if (message.includes('private') || message.includes('age') || message.includes('restricted')) {
      throw new ExtractionError(`YouTube video access restricted: ${message}`, 'PRIVATE_VIDEO',
        "This video is private or age-restricted and can't be accessed.")
    }
    if (message.includes('not found') || message.includes('404') || message.includes('unavailable')) {
      throw new ExtractionError(`YouTube video not found: ${message}`, 'NOT_FOUND',
        'This YouTube video could not be found. Check the URL and try again.')
    }
    throw new ExtractionError(`YouTube extraction failed: ${message}`, 'FETCH_FAILED',
      'Could not extract text from this YouTube video. Please try again later.')
  }
}
