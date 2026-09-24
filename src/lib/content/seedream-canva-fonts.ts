import { SEEDREAM_CANVA_FONT_METRICS } from './fonts/seedream-canva-font-metrics'

const SERIF_FAMILIES = new Set(['Playfair Display', 'Lora', 'Merriweather', 'DM Serif Display'])
const HANDWRITTEN_FAMILIES = new Set([
  'Permanent Marker', 'Caveat', 'Patrick Hand', 'Shadows Into Light', 'Architects Daughter', 'Kalam',
])
/**
 * The model's own pick stays when its widths are this close to the lettering.
 *
 * Kept tight on purpose (ENG-802). Whatever font is chosen, the size is then pulled down until no
 * line runs wider than it does in the picture, so a font 5% wider than the real one costs 5% of the
 * letter height — which reads on the slide as text that no longer fills its panel. A name the model
 * offers is worth keeping only while it costs the lettering nothing.
 */
const KEEP_GUESS_WITHIN = 0.02
/**
 * How far a font's letters may be pulled together, or pushed apart, to match the width of the
 * lettering in the picture.
 *
 * No two fonts set the same words to the same width, so a font picked on its letter shapes is a few
 * percent out either way. Taking that out of the letter gaps keeps the letter height the picture
 * shows; taking it out of the size instead is what leaves text no longer filling its panel. Past
 * this the two fonts are simply different shapes, and the size has to give after all.
 */
const TRACKING_LIMIT_EM = 0.05
/** A font of another style (serif, marker script, plain sans) must fit this much better to win. */
const CROSS_STYLE_MARGIN = 0.15
/**
 * How much better another family must fit before a block breaks with the family the rest of the
 * slide is already set in.
 *
 * Inter, Archivo, Poppins and Urbanist set the same words to within a few percent of each other, so
 * width alone flips between them on measuring noise, and one slide came back with its headline in
 * Poppins and its standfirst in Urbanist (ENG-823). A slide is designed in one font far more often
 * than not, so a family already chosen here wins every tie.
 *
 * The margin is wide on purpose. At a few percent one headline still came back half Urbanist and
 * half Inter, because two lines of the same headline measure a few percent apart on their letters
 * alone. Only a font that misses by a fifth — a serif where the slide is set in a sans, a condensed
 * face where it is not — is far enough out to be a real second font rather than measuring noise.
 */
const SAME_SLIDE_FAMILY_MARGIN = 0.2
/**
 * When no Canva font comes within this much of the lettering's widths, the measurement itself is
 * wrong (ink from a graphic read as a letter top), so widths cannot pick a font and the model's does.
 */
const UNUSABLE_WIDTH_ERROR = 0.35
/**
 * How far the lettering may sit from the font the model named before the whole catalogue is searched.
 *
 * Letters that miss by a few percent are the same shapes measured imperfectly, and the gaps between
 * them absorb it (see `TRACKING_LIMIT_EM`). Only a miss of a fifth — the same distance
 * `SAME_SLIDE_FAMILY_MARGIN` calls a real second font rather than measuring noise — means the
 * lettering is a different shape altogether, and only then is it worth looking past the names the
 * model gave.
 */
const NAMED_FAMILY_MISFIT = 0.2

function fontStyle(family: string): 'serif' | 'hand' | 'sans' {
  if (SERIF_FAMILIES.has(family)) return 'serif'
  if (HANDWRITTEN_FAMILIES.has(family)) return 'hand'
  return 'sans'
}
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
  /** The size the lettering's height implies, before any shrinking to fit the width. */
  measuredSize: (lines: SeedreamCanvaFontLine[]) => number
  /** The size the letter height implies, shrunk until none of `lines` runs wider than in the picture. */
  fitSize: (lines: SeedreamCanvaFontLine[], trackingEm?: number) => number
  /**
   * Letter spacing, as a share of the font size, that brings this font's lines to the width they
   * have in the picture at `sizePx`. Negative pulls letters together, positive spreads them.
   */
  trackingEm: (lines: SeedreamCanvaFontLine[], sizePx: number) => number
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
  /**
   * Other fonts the model read for the same block of copy, if it read it more than once.
   *
   * Seedream draws a headline as a layer per line, and two words are too little lettering for the
   * model to name a font from, so it can read one line as Urbanist Bold and the next as Inter
   * Regular (ENG-823). Both readings are then in play: a weight near any of them is a candidate, and
   * the widths of all the block's lines together settle which reading was the true one. Given only
   * one reading, a bold headline misread as regular could never be set bold, because every real
   * weight sat outside the window around the one wrong answer.
   */
  otherReadings?: Array<{ family: string; weight: number }>
  /** The family the rest of the slide has already been set in, which wins any tie (see above). */
  preferFamily?: string
}): SeedreamCanvaFontChoice | null {
  const usable = (line: SeedreamCanvaFontLine) => Boolean(line.text.trim()) && line.inkWidthPx > 0 && line.sizePx > 0
  const lines = params.lines.filter(usable)
  if (lines.length === 0) return null
  const readings = [{ family: params.family, weight: params.weight }, ...(params.otherReadings ?? [])]
  /** How far a weight sits from the nearest weight the model read for this block. */
  const weightDistance = (weight: number) => Math.min(...readings.map((read) => Math.abs(weight - read.weight)))
  const guessStyle = fontStyle(params.family)
  const families = [...new Set(Object.keys(SEEDREAM_CANVA_FONT_METRICS).map((key) => key.split('|')[0]))]
  // Each font's own cap or ascender height turns the measured ascent into a size.
  const ownSize = (metrics: FontMetrics, line: SeedreamCanvaFontLine) => (
    line.ascentPx && ascentEm(metrics, line.text) > 0 ? line.ascentPx / ascentEm(metrics, line.text) : null
  )
  /**
   * The size the block's own measured lines were drawn at, which stands in for a line with nothing
   * tall enough to measure.
   *
   * A line of a headline reading `over five years` carries no capital and no `b d h k l`, so there is
   * no letter top to measure a size from — only the rough guess from how tall its ink is, which is a
   * fifth out. Taking it from the lines of the same headline that could be measured keeps every line
   * of one headline at one size, and keeps that size on the ruler the pixels give (ENG-822).
   *
   * The smallest reading wins, not the middle one. A glow, a shadow or a soft edge around coloured
   * lettering only ever adds ink above the letters, never takes any away, so a haloed line measures
   * taller than it is and never shorter. On one slide `Dh10,000` measured 78px tall and the red
   * `Dh2,530` beside it 86px, and the middle reading handed the whole headline the haloed line's
   * size — a tenth too big, which then pulled the font pick toward a lighter, narrower face.
   */
  const blockSize = (metrics: FontMetrics) => {
    const sizes = lines.flatMap((line) => ownSize(metrics, line) ?? []).sort((left, right) => left - right)
    return sizes[0] ?? null
  }
  const sizeOf = (metrics: FontMetrics, line: SeedreamCanvaFontLine) => (
    ownSize(metrics, line) ?? blockSize(metrics) ?? line.sizePx
  )

  const score = (family: string, weight: number) => {
    const metrics = fontMetrics(family, weight)
    if (!metrics) return null
    const widthError = lines.reduce((sum, line) => (
      sum + Math.abs((textWidthEm(metrics, line.text) * sizeOf(metrics, line)) / line.inkWidthPx - 1)
    ), 0) / lines.length
    const extras = (weightDistance(weight) / 100) * WEIGHT_PENALTY_PER_100
    return { family, weight, metrics, widthError, extras, error: widthError + extras }
  }
  const better = (left: NonNullable<ReturnType<typeof score>>, right: NonNullable<ReturnType<typeof score>>) => (
    left.error - right.error
    || weightDistance(left.weight) - weightDistance(right.weight)
  )
  // Weights within 200 of a reading; a family with one weight (Bebas Neue, Anton) offers only that.
  const nearest = (family: string) => weightsOf(family)
    .filter((weight, _, all) => all.length === 1 || weightDistance(weight) <= 200)
    .flatMap((weight) => score(family, weight) ?? [])
    .sort(better)[0]

  // Only a measured cap height gives a size exact enough for widths to tell fonts apart. Otherwise the
  // model's font stays and is just sized to fit. One measured line in the block is enough: it sets the
  // ruler for the rest. Demanding every line meant a single all-lowercase line — `gets you` — threw
  // away the whole headline's measurement, and the headline was then set in whatever weight the model
  // had guessed, which on a bold slide was Regular (ENG-822).
  const measured = lines.some((line) => line.ascentPx)
  // Every reading the model gave this block is a contender; the lettering picks between them.
  const guess = readings
    .flatMap((read) => (measured ? nearest(read.family) : score(read.family, read.weight) ?? nearest(read.family)) ?? [])
    .sort(better)[0]
  const rank = (pool: string[]) => pool.flatMap((family) => nearest(family) ?? []).sort(better)
  /**
   * The families actually in play: the ones the model read off this block, plus the one the rest of
   * the slide is already set in.
   *
   * Letter widths cannot name a font. Measured against a real slide whose headline is a bold
   * geometric sans, a handwriting face matched its lines to within one percent, and a condensed face
   * matched another slide better than the sans it is plainly set in — because a narrow font at a
   * larger size draws the same width as a normal font at the right size, and the size is derived
   * from the font under test. So widths choose between the names the model gave and settle the
   * weight and the size; they get the run of the whole catalogue only when none of those names can
   * be made to fit the lettering at all (ENG-822).
   */
  const named = [...new Set([...readings.map((read) => read.family), ...(params.preferFamily ? [params.preferFamily] : [])])]
  const shortlist = measured ? rank(named) : []
  const ranked = shortlist[0] && shortlist[0].widthError <= NAMED_FAMILY_MISFIT
    ? shortlist
    : measured ? rank(families) : []
  const sameStyle = ranked.find((candidate) => fontStyle(candidate.family) === guessStyle)
  // The model reads a serif, a marker script or a plain sans off the picture more surely than letter
  // widths can. Another style only wins when its letters fit far better, which is what happens when
  // the model fell back to a plain sans for lettering it did not recognise.
  const settled = params.preferFamily
    ? ranked.find((candidate) => candidate.family === params.preferFamily)
    : undefined
  const onMerit = sameStyle && ranked[0] && ranked[0].error + CROSS_STYLE_MARGIN >= sameStyle.error
    ? sameStyle
    : ranked[0]
  // The family the slide is already in, unless the lettering is plainly not that font.
  const best = settled && onMerit && onMerit.error + SAME_SLIDE_FAMILY_MARGIN >= settled.error
    ? settled
    : onMerit
  const trusted = best && best.error <= UNUSABLE_WIDTH_ERROR ? best : null
  const pick = guess && (!trusted || guess.error <= trusted.error + KEEP_GUESS_WITHIN) ? guess : trusted
  if (!pick) return null

  const measuredSize = (fitLines: SeedreamCanvaFontLine[]) => {
    const fitting = fitLines.filter(usable)
    if (fitting.length === 0) return 0
    const sizes = fitting.map((line) => sizeOf(pick.metrics, line)).sort((left, right) => left - right)
    return sizes[Math.floor(sizes.length / 2)]
  }

  /** Letter gaps in a line: what letter spacing is added to. */
  const gapsIn = (text: string) => Math.max(1, [...text].length - 1)
  const median = (values: number[]) => values.sort((left, right) => left - right)[Math.floor(values.length / 2)]

  return {
    fontFamily: pick.family,
    fontWeight: pick.weight,
    measuredSize,
    fitSize: (fitLines, trackingEm = 0) => {
      const fitting = fitLines.filter(usable)
      if (fitting.length === 0) return 0
      // A line whose stored copy does not match what was drawn measures far too narrow, so the
      // typical line, not the narrowest, caps the size. Export shrinks any line that still overruns.
      const byWidth = fitting.map((line) => (
        line.inkWidthPx / (textWidthEm(pick.metrics, line.text) + trackingEm * gapsIn(line.text))
      ))
      return Math.min(measuredSize(fitting), median(byWidth))
    },
    trackingEm: (fitLines, sizePx) => {
      const fitting = fitLines.filter(usable)
      if (fitting.length === 0 || !(sizePx > 0)) return 0
      const needed = fitting.map((line) => (
        (line.inkWidthPx / sizePx - textWidthEm(pick.metrics, line.text)) / gapsIn(line.text)
      ))
      return Math.max(-TRACKING_LIMIT_EM, Math.min(TRACKING_LIMIT_EM, median(needed)))
    },
  }
}
