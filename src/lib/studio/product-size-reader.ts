import { callOpenRouterVision } from '@/lib/ai/openrouter'
import { BROWSER_UA, decodeEntities } from '@/lib/content/source-image'
import { isSafeFetchRefusal, safeFetch, validateExternalURL } from '@/lib/net/safe-fetch'
import { coerceProductSize, parseProductSizeText, withoutCredentials, type ProductSize } from '@/lib/studio/product-size'

/**
 * ENG-1188 — read a product's real size from its page, cheapest first:
 *  1. the shop's own product data (JSON-LD height / width / depth),
 *  2. the page text ("W90 x D48 x H70 cm", "18.3 in H x 11.4 in W"),
 *  3. a size photo, read by a vision model (BotolHub prints "7.3 cm" on a photo and nowhere else),
 *  4. the text the brief was written from, for a page that refused this fetch.
 * Never throws: no size means the Fill-in panel asks the customer to type it.
 */

const PAGE_FETCH_TIMEOUT_MS = 12_000
const MAX_PAGE_BYTES = 1_500_000
const MAX_SIZE_PHOTOS = 3
const SIZE_PHOTO_TIMEOUT_MS = 25_000
/** A photo whose file name or alt text says it shows the size. */
export const SIZE_PHOTO_WORDS = /size|ukuran|saiz|dimension|measure|spec|guide/i

const UNIT_CODES: Record<string, string> = { CMT: 'cm', MMT: 'mm', INH: 'in', MTR: 'm' }

function isPublicHttpUrl(raw: string): boolean {
  try {
    validateExternalURL(raw)
    return true
  } catch {
    return false
  }
}

export async function fetchPageHtml(pageUrl: string): Promise<{ html: string; url: string } | null> {
  const target = withoutCredentials(pageUrl)
  if (!isPublicHttpUrl(target)) return null
  try {
    // A pasted shop is a domain anyone can control: re-check the resolved address at connect time,
    // the same way the product photo download does. onFinalUrl is the hop after redirects.
    let finalUrl = target
    const res = await safeFetch(target, {
      headers: { 'User-Agent': BROWSER_UA, Accept: 'text/html,application/xhtml+xml' },
      signal: AbortSignal.timeout(PAGE_FETCH_TIMEOUT_MS),
    }, { connectTimeIpCheck: true, onFinalUrl: (url) => { finalUrl = url } })
    const type = (res.headers.get('content-type') ?? '').toLowerCase()
    const looksLikeHtml = type.length === 0 || type.includes('html') || type.includes('xhtml')
    if (!res.ok || !looksLikeHtml) {
      await res.body?.cancel().catch(() => undefined)
      return null
    }
    const reader = res.body?.getReader()
    if (!reader) return null
    const decoder = new TextDecoder()
    let html = ''
    let total = 0
    while (total < MAX_PAGE_BYTES) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      html += decoder.decode(value, { stream: true })
      if (total >= MAX_PAGE_BYTES) break
    }
    html += decoder.decode()
    await reader.cancel().catch(() => undefined)
    const landed = withoutCredentials(finalUrl)
    return isPublicHttpUrl(landed) ? { html, url: landed } : null
  } catch (error) {
    // A private redirect, a blocked port, or a connect-time private address is a refusal.
    // Callers that fall back to another reader must see it, not an empty page.
    if (isSafeFetchRefusal(error)) throw error
    return null
  }
}

/** Page text with a space where every tag was, so a spec-table "Height" cell stays apart from "46 cm". */
export function pageText(html: string): string {
  return decodeEntities(
    html
      .replace(/<(script|style|noscript)\b[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<[^>]+>/g, ' '),
  )
}

function quantityText(value: unknown): string | null {
  if (typeof value === 'number') return null
  if (typeof value === 'string') return value
  if (value && typeof value === 'object') {
    const q = value as { value?: unknown; unitCode?: unknown; unitText?: unknown }
    const unit = typeof q.unitCode === 'string' ? UNIT_CODES[q.unitCode.toUpperCase()] : typeof q.unitText === 'string' ? q.unitText : null
    if ((typeof q.value === 'number' || typeof q.value === 'string') && unit) return `${q.value} ${unit}`
  }
  return null
}

function productNodes(value: unknown, out: Record<string, unknown>[] = []): Record<string, unknown>[] {
  if (Array.isArray(value)) value.forEach(item => productNodes(item, out))
  else if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>
    if ('height' in record || 'width' in record || 'depth' in record) out.push(record)
    if (record['@graph']) productNodes(record['@graph'], out)
  }
  return out
}

/** Height / width / depth from the page's JSON-LD, written as text and read by the text parser. */
export function productSizeFromJsonLd(html: string): ProductSize | null {
  for (const block of html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    let parsed: unknown
    try {
      parsed = JSON.parse(block[1])
    } catch {
      continue
    }
    for (const node of productNodes(parsed)) {
      const fields = (['height', 'width', 'depth'] as const)
        .map(key => {
          const text = quantityText(node[key])
          return text ? `${key}: ${text}` : null
        })
        .filter(Boolean)
      const size = fields.length ? parseProductSizeText(fields.join('. ')) : null
      if (size) return size
    }
  }
  return null
}

/** Product photos that say they show the size, absolute and de-duplicated. */
export function sizePhotoCandidates(html: string, pageUrl: string): string[] {
  const urls: string[] = []
  for (const tag of html.matchAll(/<img\b[^>]*>/gi)) {
    const attr = (name: string) => tag[0].match(new RegExp(`\\s${name}\\s*=\\s*["']([^"']+)["']`, 'i'))?.[1]
    const src = attr('data-large_image') ?? attr('data-src') ?? attr('src')
    if (!src || src.startsWith('data:')) continue
    const alt = decodeEntities(attr('alt') ?? '')
    let url: URL
    try {
      url = new URL(withoutCredentials(decodeEntities(src)), pageUrl)
      url.username = ''
      url.password = ''
    } catch {
      continue
    }
    if (!/^https?:$/.test(url.protocol) || /\.svg$/i.test(url.pathname)) continue
    // The vision vendor fetches this URL. Refuse a private or internal address before it is sent.
    if (!isPublicHttpUrl(url.href)) continue
    if (!SIZE_PHOTO_WORDS.test(`${url.pathname} ${alt}`)) continue
    if (!urls.includes(url.href)) urls.push(url.href)
    if (urls.length === MAX_SIZE_PHOTOS) break
  }
  return urls
}

const SIZE_PHOTO_SYSTEM = [
  'You read product photos that show the product\'s measurements.',
  'Report only numbers printed on the photo as dimension labels. Never estimate from how the product looks.',
  'heightCm is the product standing upright, top to bottom. widthCm is left to right from the front. depthCm is front to back.',
  'Convert mm and inches to cm. A label you cannot place is null.',
  'Reply with JSON only: {"heightCm": number|null, "widthCm": number|null, "depthCm": number|null}',
].join('\n')

async function readSizePhotos(urls: string[]): Promise<ProductSize | null> {
  if (!urls.length) return null
  try {
    const reply = await callOpenRouterVision(
      SIZE_PHOTO_SYSTEM,
      urls.map((url, index) => ({ url, label: `Photo ${index + 1}:` })),
      'What size is this product? If no photo shows printed measurements, reply with all three null.',
      { temperature: 0, maxTokens: 200, timeout: SIZE_PHOTO_TIMEOUT_MS, tag: 'ugc.product_size' },
    )
    const json = reply.match(/\{[\s\S]*\}/)?.[0]
    return json ? coerceProductSize(JSON.parse(json), 'photo') : null
  } catch {
    return null
  }
}

export async function readProductSize(pageUrl: string, fallbackText = ''): Promise<ProductSize | null> {
  let page: { html: string; url: string } | null = null
  try {
    page = await fetchPageHtml(pageUrl)
  } catch (error) {
    if (!isSafeFetchRefusal(error)) throw error
  }
  if (page) {
    const size =
      productSizeFromJsonLd(page.html) ??
      parseProductSizeText(pageText(page.html)) ??
      (await readSizePhotos(sizePhotoCandidates(page.html, page.url)))
    if (size) return size
  }
  return fallbackText ? parseProductSizeText(fallbackText) : null
}
