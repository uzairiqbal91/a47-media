/**
 * ENG-1188 — a product's real size, read from its page so the Scale chart (ENG-1191) can draw it to
 * scale. Browser-safe: plain parsing only. The page fetch and the photo read live in
 * `product-size-reader.ts`.
 */

/** Drop credentials before a URL is fetched or handed to a vendor. The original string is kept when there are none. */
export function withoutCredentials(raw: string): string {
  try {
    const url = new URL(raw)
    if (!url.username && !url.password) return raw
    url.username = ''
    url.password = ''
    return url.href
  } catch {
    return raw
  }
}

export type ProductSizeSource = 'text' | 'photo' | 'user'

export interface ProductSize {
  heightCm: number | null
  widthCm: number | null
  depthCm: number | null
  source: ProductSizeSource
}

type Axis = 'height' | 'width' | 'depth'

/** Anything smaller or larger is a misread (a price, a year, a pixel size), not a product. */
const MIN_CM = 0.5
const MAX_CM = 500

const NUMBER = String.raw`(\d+(?:[.,]\d+)?)`
const UNIT = String.raw`(cm|mm|inch(?:es)?|in\b|"|″|”)`
const LABEL = String.raw`(height|width|depth|length|tinggi|lebar|panjang|tebal|[hwdl])`
/** One measurement: an optional label, the number, an optional unit, an optional trailing label. */
const TOKEN = String.raw`(?:\b${LABEL}\s*[:.]?\s*)?${NUMBER}\s*${UNIT}?\s*(?:\b${LABEL}\b)?`
const TOKEN_RE = new RegExp(TOKEN, 'i')
/** Two or three measurements joined by x / × / * / by, then an optional shared unit. */
const RUN_RE = new RegExp(String.raw`${TOKEN}(?:\s*(?:x|×|\*|by)\s*${TOKEN}){1,2}\s*${UNIT}?`, 'gi')
/** A labelled field on its own, e.g. "Height: 46 cm". */
const FIELD_RE = new RegExp(String.raw`\b(height|width|depth|length|tinggi|lebar|panjang)\b\s*[:\-]?\s*${NUMBER}\s*${UNIT}`, 'gi')
/** An order header such as "(H x W x D)" or "L x W x H", read just before an unlabelled run. */
const ORDER_RE = /\b([hwdl])\s*[x×*]\s*([hwdl])(?:\s*[x×*]\s*([hwdl]))?\b/i

function axisOf(label: string | undefined, taken: Partial<Record<Axis, number>>): Axis | null {
  if (!label) return null
  const l = label.toLowerCase()
  if (l === 'h' || l === 'height' || l === 'tinggi') return 'height'
  if (l === 'w' || l === 'width' || l === 'lebar') return 'width'
  if (l === 'd' || l === 'depth' || l === 'tebal') return 'depth'
  // Length is the depth of a bag ("6.9 in L") but the width of a shelf: whichever is still free.
  if (l === 'l' || l === 'length' || l === 'panjang') return taken.depth === undefined ? 'depth' : 'width'
  return null
}

function toCm(value: string, unit: string | undefined): number | null {
  const n = Number(value.replace(',', '.'))
  if (!Number.isFinite(n) || !unit) return null
  const u = unit.toLowerCase()
  const cm = u === 'mm' ? n / 10 : u === 'cm' ? n : n * 2.54
  return cm >= MIN_CM && cm <= MAX_CM ? Math.round(cm * 10) / 10 : null
}

function sizeFrom(found: Partial<Record<Axis, number>>, source: ProductSizeSource): ProductSize | null {
  if (found.height === undefined && found.width === undefined && found.depth === undefined) return null
  return { heightCm: found.height ?? null, widthCm: found.width ?? null, depthCm: found.depth ?? null, source }
}

function readRun(run: string, before: string): Partial<Record<Axis, number>> {
  const parts = run.split(/\s*(?:x|×|\*|\bby\b)\s*/i)
  const shared = parts[parts.length - 1].match(new RegExp(`${UNIT}\\s*$`, 'i'))?.[1]
  const tokens = parts.map(part => part.match(TOKEN_RE)).filter((m): m is RegExpMatchArray => Boolean(m))
  const header = before.match(ORDER_RE)
  const order = header ? [header[1], header[2], header[3]] : []
  const found: Partial<Record<Axis, number>> = {}
  tokens.forEach((token, index) => {
    const axis = axisOf(token[1] ?? token[4] ?? order[index], found)
    const cm = toCm(token[2], token[3] ?? shared)
    if (axis && cm !== null && found[axis] === undefined) found[axis] = cm
  })
  return found
}

/**
 * The size written on a page: "W90 x D48 x H70 cm", "18.3 in H x 11.4 in W x 6.9 in L",
 * "46 x 28.5 x 15 cm (H x W x D)", or separate "Height: 46 cm" fields. An unlabelled run with no
 * order header is skipped: guessing which number is the height is how a bag ends up a metre tall.
 */
export function parseProductSizeText(text: string): ProductSize | null {
  const clean = text.replace(/\s+/g, ' ')
  let best: Partial<Record<Axis, number>> = {}
  for (const match of clean.matchAll(RUN_RE)) {
    const start = match.index ?? 0
    const found = readRun(match[0], clean.slice(Math.max(0, start - 40), start + match[0].length + 40))
    if (Object.keys(found).length > Object.keys(best).length) best = found
    if (Object.keys(best).length === 3) break
  }
  if (Object.keys(best).length < 3) {
    for (const match of clean.matchAll(FIELD_RE)) {
      const axis = axisOf(match[1], best)
      const cm = toCm(match[2], match[3])
      if (axis && cm !== null && best[axis] === undefined) best[axis] = cm
    }
  }
  return sizeFrom(best, 'text')
}

/** Option keys on the product image block. Node options hold only strings, numbers and booleans. */
export const PRODUCT_SIZE_OPTION_KEYS = ['heightCm', 'widthCm', 'depthCm', 'sizeSource'] as const

type NodeOptions = Record<string, string | number | boolean>

/** The block's options with the size replaced: old size keys dropped, the known numbers written. */
export function withProductSizeOptions(options: NodeOptions | undefined, size: ProductSize | null): NodeOptions {
  const next: NodeOptions = {}
  for (const [key, value] of Object.entries(options ?? {})) {
    if (!(PRODUCT_SIZE_OPTION_KEYS as readonly string[]).includes(key)) next[key] = value
  }
  if (!size) return next
  if (size.heightCm !== null) next.heightCm = size.heightCm
  if (size.widthCm !== null) next.widthCm = size.widthCm
  if (size.depthCm !== null) next.depthCm = size.depthCm
  if (size.heightCm !== null || size.widthCm !== null || size.depthCm !== null) next.sizeSource = size.source
  return next
}

/** The size saved on the product block, or null when none is set. */
export function productSizeFromOptions(options: NodeOptions | undefined): ProductSize | null {
  const read = (key: string): number | null => {
    const value = options?.[key]
    return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null
  }
  const source = options?.sizeSource
  const size = {
    heightCm: read('heightCm'),
    widthCm: read('widthCm'),
    depthCm: read('depthCm'),
    source: source === 'text' || source === 'photo' ? source : 'user',
  } satisfies ProductSize
  return size.heightCm === null && size.widthCm === null && size.depthCm === null ? null : size
}

/**
 * ENG-1194 — the line a Seedance run adds for a product reference image with a known size, so the
 * model does not guess the scale from the photo. Only the numbers known are written. The Scale chart
 * block (ENG-1191) will replace this with a full reference line.
 */
export function productSizeLine(imageNumber: number, size: ProductSize): string | null {
  const parts = [
    size.heightCm !== null ? `${size.heightCm} cm tall` : null,
    size.widthCm !== null ? `${size.widthCm} cm wide` : null,
    size.depthCm !== null ? `${size.depthCm} cm deep` : null,
  ].filter((part): part is string => part !== null)
  if (!parts.length) return null
  const dims = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`
  return `@Image ${imageNumber} (the product) is ${dims} in real life. Keep it exactly that size next to the person; do not enlarge or shrink it.`
}

/** A size read by a model or a request body, checked into range. Anything else is null. */
export function coerceProductSize(raw: unknown, source: ProductSizeSource): ProductSize | null {
  if (!raw || typeof raw !== 'object') return null
  const record = raw as Record<string, unknown>
  const read = (key: string): number | null => {
    const value = typeof record[key] === 'string' ? Number(record[key]) : record[key]
    return typeof value === 'number' && Number.isFinite(value) && value >= MIN_CM && value <= MAX_CM
      ? Math.round(value * 10) / 10
      : null
  }
  const found: Partial<Record<Axis, number>> = {}
  const h = read('heightCm')
  const w = read('widthCm')
  const d = read('depthCm')
  if (h !== null) found.height = h
  if (w !== null) found.width = w
  if (d !== null) found.depth = d
  return sizeFrom(found, source)
}
