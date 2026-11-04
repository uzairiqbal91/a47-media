/**
 * ENG-1754 — how far a line of words stands out from the colour behind it, measured in pixels
 * (WCAG contrast ratio: 1 is invisible, 21 is black on white).
 */
import sharp from 'sharp'
import { callOpenRouterVisionWithFinishReason, GEMINI_FLASH_MODEL, parseAIResponse } from '@/lib/ai/openrouter'
import type { CostAttribution } from '@/lib/ai/usage-meter'
import { geminiBoxToNormalized } from '@/lib/content/carousel-seedream-canva-vision'

export type TextBox = { x: number; y: number; width: number; height: number }

/** WCAG 2 relative luminance of an sRGB colour. */
export function luminance([r, g, b]: number[]): number {
  const lin = (v: number) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4 }
  return 0.2126 * lin(r!) + 0.7152 * lin(g!) + 0.0722 * lin(b!)
}

const distance = (a: number[], b: number[]) => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!)

/** Whether `colour` lies between `from` and `to`: a blend of the two, as at the edge of a letter. */
function onTheWay(from: number[], to: number[], colour: number[]): boolean {
  const span = [0, 1, 2].map((k) => to[k]! - from[k]!)
  const length = Math.hypot(...span)
  if (length === 0) return false
  const along = [0, 1, 2].reduce((sum, k) => sum + (colour[k]! - from[k]!) * span[k]!, 0) / (length * length)
  if (along <= 0 || along >= 1) return false
  return distance(colour, [0, 1, 2].map((k) => from[k]! + along * span[k]!)) <= SAME_COLOUR
}

export function contrastRatio(a: number[], b: number[]): number {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m)
  return (x! + 0.05) / (y! + 0.05)
}

/** Colours this close are one colour. */
const SAME_COLOUR = 36
/** A colour this close to the ground is the edge of a letter, not the letter. */
const EDGE_DISTANCE = 40
/** A soft edge covers well under this share of the letters it borders. */
const EDGE_SHARE = 0.25
/** The ground must cover this share of the box: below it the words sit on a photo, with no one ground. */
const MIN_GROUND_SHARE = 0.3
/** The words' own colour must cover this share of the box, or the box missed them. */
const MIN_TEXT_SHARE = 0.03

/**
 * The contrast between the words in `box` (fractions of the picture) and their ground: the box's
 * most common colour against the weakest other colour that fills part of it. Null when the box is
 * too small, shows no single ground (words on a photo), or holds only one colour.
 */
export async function measureTextContrast(png: Buffer, box: TextBox): Promise<number | null> {
  return (await measureTextLine(png, box))?.contrast ?? null
}

/** A run of rows with letters in it at least this tall, in pixels, counts as a line of type. */
const MIN_BAND_ROWS = 3

/**
 * ENG-1763 — the contrast, and how tall the lines of letters in the box are as a share of the
 * picture's width: rows of the box that hold something other than the ground, grouped into bands
 * (one per line of type), and the median band's height. Read from the pixels, so it does not
 * depend on how many words the flag named.
 */
export async function measureTextLine(png: Buffer, box: TextBox): Promise<{ contrast: number; inkHeight: number } | null> {
  const meta = await sharp(png).metadata()
  const W = meta.width ?? 0
  const H = meta.height ?? 0
  if (!W || !H) return null
  const left = Math.max(0, Math.floor(box.x * W))
  const top = Math.max(0, Math.floor(box.y * H))
  const width = Math.min(W - left, Math.ceil(box.width * W))
  const height = Math.min(H - top, Math.ceil(box.height * H))
  if (width < 8 || height < 8) return null
  const { data, info } = await sharp(png).extract({ left, top, width, height }).removeAlpha().toColourspace('srgb').raw().toBuffer({ resolveWithObject: true })
  const bins = new Map<string, { n: number; sum: number[] }>()
  for (let i = 0; i < data.length; i += info.channels) {
    const rgb = [data[i]!, data[i + 1]!, data[i + 2]!]
    const key = rgb.map((v) => v >> 4).join(',')
    const bin = bins.get(key) ?? { n: 0, sum: [0, 0, 0] }
    bin.n += 1
    for (let k = 0; k < 3; k++) bin.sum[k]! += rgb[k]!
    bins.set(key, bin)
  }
  // Colours within a few steps of each other are one colour: paint noise and compression spread
  // a flat fill over neighbouring bins. Each colour is its most common bin's: the fill itself, not
  // an average pulled toward the ground by the letters' soft edges.
  const clusters: Array<{ n: number; colour: number[] }> = []
  for (const bin of [...bins.values()].sort((a, b) => b.n - a.n)) {
    const colour = bin.sum.map((v) => v / bin.n)
    const home = clusters.find((cluster) => distance(cluster.colour, colour) <= SAME_COLOUR)
    if (home) home.n += bin.n
    else clusters.push({ n: bin.n, colour })
  }
  const total = width * height
  const ranked = clusters.sort((a, b) => b.n - a.n).map((cluster) => ({ share: cluster.n / total, colour: cluster.colour }))
  const ground = ranked[0]
  if (!ground || ground.share < MIN_GROUND_SHARE) return null
  // Every other colour that fills part of the box, judged by the weakest: a box that also catches a
  // neighbouring line never lets a readable neighbour clear an unreadable line. A colour on the way
  // from the ground to a much bigger colour is the soft edge of those letters; one nearly as big is
  // words of its own (a grey caption under a black headline sits on the same white-to-black line).
  const fills: typeof ranked = []
  for (const cluster of ranked.slice(1)) {
    if (cluster.share < MIN_TEXT_SHARE || distance(cluster.colour, ground.colour) <= EDGE_DISTANCE) continue
    if (fills.some((fill) => cluster.share < fill.share * EDGE_SHARE && onTheWay(ground.colour, fill.colour, cluster.colour))) continue
    fills.push(cluster)
  }
  if (fills.length === 0) return null
  const contrast = Math.min(...fills.map((cluster) => contrastRatio(cluster.colour, ground.colour)))
  const minInk = Math.max(2, Math.round(width * 0.01))
  const bands: number[] = []
  let run = 0
  let gap = 0
  for (let y = 0; y < height; y++) {
    let ink = 0
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * info.channels
      if (distance([data[i]!, data[i + 1]!, data[i + 2]!], ground.colour) > EDGE_DISTANCE) ink++
    }
    if (ink >= minInk) {
      run += gap + 1
      gap = 0
    } else if (run > 0 && gap < 1) {
      gap++
    } else {
      if (run >= MIN_BAND_ROWS) bands.push(run)
      run = 0
      gap = 0
    }
  }
  if (run >= MIN_BAND_ROWS) bands.push(run)
  bands.sort((a, b) => a - b)
  const inkHeight = bands.length ? bands[Math.floor((bands.length - 1) / 2)]! / W : 0
  return { contrast, inkHeight }
}

/** WCAG AA for normal text. A flagged line that measures at least this reads clearly. */
export const READABLE_CONTRAST = 4.5
/** ENG-1763 — WCAG AA for large text (18 pt, or 14 pt bold): big headlines read clearly from this. */
export const LARGE_TEXT_CONTRAST = 3
/**
 * Letters at least this tall, as a share of the slide's width, count as large: WCAG's 14 pt bold
 * (18.66 CSS px) at about 2.6 slide pixels per CSS pixel, a 1080-wide post shown ~410 px wide.
 */
export const LARGE_LETTER_SIZE = 48 / 1080
/** The cap height of those letters (about 0.7 em): the lines of type measured in the pixels must be this tall too. */
export const LARGE_INK_HEIGHT = 34 / 1080
/** The readability look cuts what it lists at 80 characters: a cut line may be longer than counted. */
const CUT_AT = 80

/**
 * How big the letters of `line` are in `box`, as a share of the slide's width. Whatever the number
 * of lines n: the box is about (characters / n) × 0.55 em wide and n × 1.2 em tall, so em² is about
 * width × height / (0.66 × characters). A narrow face reads a little small, which keeps it strict.
 */
export function letterSize(box: TextBox, line: string, heightOverWidth: number): number {
  const characters = Math.max(1, line.replace(/\s+/g, ' ').trim().length)
  return Math.sqrt((box.width * box.height * heightOverWidth) / (0.66 * characters))
}

export const LOCATE_LINES_SYSTEM = [
  'You find lines of words on an Instagram carousel slide.',
  'For each listed text, give the box that tightly holds those words on the slide.',
  'Reply as JSON: {"boxes":[{"text":"…","box_2d":[ymin,xmin,ymax,xmax]}]}, coordinates 0-1000 of the whole slide, one entry per listed text in the same order, and box_2d null when the words are not on the slide.',
].join('\n')

const words = (text: string) => ` ${text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `

/** Whether the look's text names the flagged line: the same words, or one holding the other whole (a line cut at 80 characters). */
function sameWords(text: unknown, line: string): boolean {
  if (typeof text !== 'string') return false
  const [a, b] = [words(text), words(line)]
  return a.trim() !== '' && b.trim() !== '' && (a.includes(b) || b.includes(a))
}

/** One flagged line as measured: its contrast on its ground (null when not found or no single ground) and the bar it needed. */
export interface MeasuredLine {
  line: string
  contrast: number | null
  bar: number
}

/**
 * Each flagged line found on the slide (one finding look) and measured: its contrast against its
 * ground and the bar it must clear — 4.5:1, or 3:1 when its letters are large (ENG-1763: a big
 * headline over part of a photo measured 4.3:1 and read clearly). Null when the finding look itself
 * failed (threw, timed out, or came back unfinished): nothing was measured.
 */
export async function measureFlaggedLines(
  png: Buffer,
  lines: string[],
  options: {
    attribution?: CostAttribution
    onAnswered?: () => void
    timeoutMs?: number
    maxRetries?: number
    tag?: string
    /** A reply that did not finish (`finish_reason` other than stop, or missing) measures nothing. Style sets read it anyway. */
    requireFinished?: boolean
  } = {},
): Promise<MeasuredLine[] | null> {
  if (lines.length === 0) return []
  try {
    const jpeg = (await sharp(png).resize(768, 768, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 80 }).toBuffer()).toString('base64')
    const completion = await callOpenRouterVisionWithFinishReason(
      LOCATE_LINES_SYSTEM,
      [{ base64: jpeg, mimeType: 'image/jpeg', label: 'Slide' }],
      `Texts:\n${lines.map((line, index) => `${index + 1}. ${line}`).join('\n')}`,
      {
        model: GEMINI_FLASH_MODEL,
        temperature: 0,
        maxTokens: 1500,
        timeout: options.timeoutMs ?? 20_000,
        ...(options.maxRetries !== undefined ? { maxRetries: options.maxRetries } : {}),
        responseFormat: { type: 'json_object' },
        tag: options.tag ?? 'style-set.refine-readable-locate',
        attribution: options.attribution,
      },
    )
    options.onAnswered?.()
    if (options.requireFinished && completion.finishReason !== 'stop') return null
    const reply = parseAIResponse<{ boxes?: unknown }>(completion.content)
    const boxes = Array.isArray(reply?.boxes) ? (reply.boxes as Array<{ text?: unknown; box_2d?: unknown }>) : []
    const meta = await sharp(png).metadata()
    const heightOverWidth = meta.width && meta.height ? meta.height / meta.width : 1
    const measured: MeasuredLine[] = []
    for (const line of lines) {
      // By its words only, never by position: a box for another line would measure the wrong words.
      const found = boxes.find((entry) => sameWords(entry?.text, line))
      const raw = found?.box_2d
      const box = Array.isArray(raw) && raw.length === 4 && raw.every((v) => typeof v === 'number') ? geminiBoxToNormalized(raw as number[]) : null
      const reading = box ? await measureTextLine(png, box) : null
      // Large only when the words counted AND the letters in the pixels both say so, and the flag
      // was not cut short: a few words flagged out of a long small line must not look big.
      const counted = Math.max(line.length, typeof found?.text === 'string' ? found.text.length : 0)
      const large = box && reading && line.length < CUT_AT
        && letterSize(box, 'x'.repeat(counted), heightOverWidth) >= LARGE_LETTER_SIZE
        && reading.inkHeight >= LARGE_INK_HEIGHT
      measured.push({ line, contrast: reading?.contrast ?? null, bar: large ? LARGE_TEXT_CONTRAST : READABLE_CONTRAST })
    }
    return measured
  } catch (error) {
    console.error('[text-contrast] readable-line measure failed', { tag: options.tag, error: error instanceof Error ? error.message : String(error) })
    return null
  }
}

/**
 * The flagged lines the pixels do not clear. The readability look (ENG-1732) judges by eye and
 * flagged a readable line on 1 of 12 slides (production, 28 Oct: light blue on navy, 4.6:1 here).
 * Each line is found on the slide and dropped only when its words measure at least their bar (see
 * {@link measureFlaggedLines}). A line that cannot be found or measured stays flagged, and so does
 * every line when the finding look fails: this only ever clears a flag.
 */
export async function linesStillHardToRead(
  png: Buffer,
  lines: string[],
  options: { attribution?: CostAttribution; onAnswered?: () => void } = {},
): Promise<string[]> {
  if (lines.length === 0) return lines
  const measured = await measureFlaggedLines(png, lines, options)
  if (!measured) return lines
  return measured.filter((entry) => entry.contrast === null || entry.contrast < entry.bar).map((entry) => entry.line)
}
