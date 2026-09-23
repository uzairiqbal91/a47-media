import { SEEDREAM_CANVA_FONT_METRICS } from './fonts/seedream-canva-font-metrics'

const SERIF_FAMILIES = new Set(['Playfair Display', 'Lora', 'Merriweather', 'DM Serif Display'])
/** Gemini's own pick stays when its widths are this close to the lettering. */
const KEEP_GUESS_WITHIN = 0.05
/**
 * Lighter weights are narrower, so width alone drifts toward thin fonts. Each 100 of weight away
 * from what the model saw costs as much as a 5% width miss.
 */
const WEIGHT_PENALTY_PER_100 = 0.05

type FontMetrics = { capHeightEm: number; ascenderEm: number; widthsEm: number[] }

const parsed = new Map<string, FontMetrics>()

function fontMetrics(family: string, weight: number): FontMetrics | null {
  const key = `${family}|${weight}`
  const cached = parsed.get(key)
  if (cached) return cached
  const raw = SEEDREAM_CANVA_FONT_METRICS[key]
  if (!raw) return null
  const metrics = {
    capHeightEm: raw[0] / 1000,
    ascenderEm: raw[1] / 1000,
    widthsEm: raw[2].split(',').map((value) => Number(value) / 1000),
  }
  parsed.set(key, metrics)
  return metrics
}

function weightsOf(family: string): number[] {
  return Object.keys(SEEDREAM_CANVA_FONT_METRICS)
    .filter((key) => key.startsWith(`${family}|`))
    .map((key) => Number(key.split('|')[1]))
}

/** Advance width of a line in ems; characters outside ASCII count as an average letter of their case. */
function textWidthEm(metrics: FontMetrics, text: string): number {
  const glyph = (char: string) => metrics.widthsEm[char.charCodeAt(0) - 32]
  let width = 0
  for (const char of text) {
    const code = char.charCodeAt(0)
    width += code >= 32 && code <= 126
      ? glyph(char)
      : char === char.toLocaleUpperCase() && char !== char.toLocaleLowerCase() ? glyph('O') : glyph('o')
  }
  return width
}

/** Width of `text` set in a Canva font, in pixels, or null when the font is not in the table. */
export function seedreamCanvaTextWidthPx(family: string, weight: number, text: string, sizePx: number): number | null {
  const metrics = fontMetrics(family, weight)
  return metrics ? textWidthEm(metrics, text) * sizePx : null
}

/** A Canva font's cap height and "d" height, as shares of the font size. */
export function seedreamCanvaFontHeights(family: string, weight: number): { capHeightEm: number; ascenderEm: number } | null {
  const metrics = fontMetrics(family, weight)
  return metrics ? { capHeightEm: metrics.capHeightEm, ascenderEm: metrics.ascenderEm } : null
}

const CAPITALS = /[A-Z0-9]/
const TALL_LOWERCASE = /[bdhkl]/

/** Letters whose tops set a line's measured ascent: capitals and digits, and tall lowercase letters. */
export function seedreamCanvaLineHasAscent(text: string): boolean {
  return CAPITALS.test(text) || TALL_LOWERCASE.test(text)
}

/** Share of the font size from a line's baseline to its highest letter top. */
function ascentEm(metrics: FontMetrics, text: string): number {
  return Math.max(CAPITALS.test(text) ? metrics.capHeightEm : 0, TALL_LOWERCASE.test(text) ? metrics.ascenderEm : 0)
}

export type SeedreamCanvaFontLine = {
  text: string
  /** Width of the line's letters in the picture, in canvas pixels. */
  inkWidthPx: number
  /** Rough size from the line's ink height, used when the ascent was not measured. */
  sizePx: number
  /** Baseline to highest letter top, in canvas pixels, when the line has capitals or tall letters. */
  ascentPx?: number
}

export type SeedreamCanvaFontChoice = {
  fontFamily: string
  fontWeight: number
  /** The size the letter height implies, shrunk until none of `lines` runs wider than in the picture. */
  fitSize: (lines: SeedreamCanvaFontLine[]) => number
}

/**
 * Pick the Canva font whose letter widths best match the lettering, staying near the weight and
 * style the model saw. Lines that share one guess (a headline Seedream split into a layer per line)
 * are scored together so they keep one font. A line wider than in the picture wraps in Canva and
 * lands on the line below, so `fitSize` shrinks until every line fits.
 */
export function chooseSeedreamCanvaFont(params: {
  family: string
  weight: number
  lines: SeedreamCanvaFontLine[]
}): SeedreamCanvaFontChoice | null {
  const usable = (line: SeedreamCanvaFontLine) => Boolean(line.text.trim()) && line.inkWidthPx > 0 && line.sizePx > 0
  const lines = params.lines.filter(usable)
  if (lines.length === 0) return null
  const serif = SERIF_FAMILIES.has(params.family)
  const families = [...new Set(Object.keys(SEEDREAM_CANVA_FONT_METRICS).map((key) => key.split('|')[0]))]
    .filter((family) => SERIF_FAMILIES.has(family) === serif)
  // Each font's own cap or ascender height turns the measured ascent into a size.
  const sizeOf = (metrics: FontMetrics, line: SeedreamCanvaFontLine) => (
    line.ascentPx && ascentEm(metrics, line.text) > 0 ? line.ascentPx / ascentEm(metrics, line.text) : line.sizePx
  )

  const score = (family: string, weight: number) => {
    const metrics = fontMetrics(family, weight)
    if (!metrics) return null
    const error = lines.reduce((sum, line) => (
      sum + Math.abs((textWidthEm(metrics, line.text) * sizeOf(metrics, line)) / line.inkWidthPx - 1)
    ), 0) / lines.length + (Math.abs(weight - params.weight) / 100) * WEIGHT_PENALTY_PER_100
    return { family, weight, metrics, error }
  }
  // Weights within 200 of the guess; a family with one weight (Bebas Neue, Anton) offers only that.
  const nearest = (family: string) => weightsOf(family)
    .filter((weight, _, all) => all.length === 1 || Math.abs(weight - params.weight) <= 200)
    .flatMap((weight) => score(family, weight) ?? [])
    .sort((left, right) => left.error - right.error || Math.abs(left.weight - params.weight) - Math.abs(right.weight - params.weight))[0]

  // Only a measured cap height gives a size exact enough for widths to tell fonts apart. Otherwise the
  // model's font stays and is just sized to fit.
  const measured = lines.every((line) => line.ascentPx)
  const guess = measured ? nearest(params.family) : score(params.family, params.weight) ?? nearest(params.family)
  const best = measured
    ? families.flatMap((family) => nearest(family) ?? []).sort((left, right) => left.error - right.error)[0]
    : undefined
  const pick = guess && (!best || guess.error <= Math.max(KEEP_GUESS_WITHIN, best.error)) ? guess : best
  if (!pick) return null

  return {
    fontFamily: pick.family,
    fontWeight: pick.weight,
    fitSize: (fitLines) => {
      const fitting = fitLines.filter(usable)
      if (fitting.length === 0) return 0
      const sizes = fitting.map((line) => sizeOf(pick.metrics, line)).sort((left, right) => left - right)
      const widest = Math.min(...fitting.map((line) => line.inkWidthPx / textWidthEm(pick.metrics, line.text)))
      return Math.min(sizes[Math.floor(sizes.length / 2)], widest)
    },
  }
}
