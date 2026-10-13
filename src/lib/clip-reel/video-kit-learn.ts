/**
 * ENG-1274 (V10) — learn a video style from a template picture: the person uploads one page of the
 * look they want (4:5 for a video carousel, 9:16 for a reel); the reference-layout analyser finds
 * its headline, text, logo and the empty box the video goes in, and those replace the matching parts
 * of the closest ready-made look. The page's own colour comes from the picture's edges. The person
 * then sees it drawn in their brand and confirms the video box before the style can be used.
 *
 * What one picture cannot show stays the ready-made look's: the cover and end card of a carousel,
 * subtitles and pacing. A picture with no box the video can go in is refused, never guessed.
 */
import sharp from 'sharp'

import type { ReferenceSlideAnalysis } from '@/lib/content/eval/carousel-reference-analysis'

import { kitPageSchema, videoKitSchema, type KitPage, type KitTextSlot, type VideoFormat, type VideoKit } from './video-kit'
import { videoPreset, type VideoPresetId } from './video-kit-presets'

type Box = { x: number; y: number; width: number; height: number }
type Component = ReferenceSlideAnalysis['components'][number]

/** A video box smaller than this share of the page is a decoration, not where a video plays. */
const MIN_MEDIA_AREA = 0.08
/** The most pixels a template picture may have (a 4K page is ~8M): a bigger one is refused, never decoded. */
export const PICTURE_MAX_PIXELS = 40_000_000

export function formatOfPicture(width: number, height: number): VideoFormat | null {
  const ratio = height / width
  if (ratio > 1.55) return 'reel' // 9:16 is 1.78
  if (ratio > 1.1) return 'carousel' // 4:5 is 1.25
  return null
}

/** The page's own colour: the median of its edge pixels (corners and borders), as a hex. */
export async function groundColourOf(image: Buffer): Promise<string> {
  const { data, info } = await sharp(image, { limitInputPixels: PICTURE_MAX_PIXELS }).resize(64, 64, { fit: 'fill' }).removeAlpha().raw().toBuffer({ resolveWithObject: true })
  const pick: number[][] = []
  for (let i = 0; i < 64; i++) for (const [x, y] of [[i, 0], [i, 63], [0, i], [63, i]]) {
    const o = (y * info.width + x) * 3
    pick.push([data[o], data[o + 1], data[o + 2]])
  }
  const median = (k: number) => pick.map((p) => p[k]).sort((a, b) => a - b)[Math.floor(pick.length / 2)]
  return `#${[0, 1, 2].map((k) => median(k).toString(16).padStart(2, '0')).join('')}`
}

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function clampBox(b: Box): Box {
  const x = Math.min(Math.max(0, b.x), 0.98)
  const y = Math.min(Math.max(0, b.y), 0.98)
  return { x, y, width: Math.max(0.02, Math.min(b.width, 1 - x)), height: Math.max(0.02, Math.min(b.height, 1 - y)) }
}

const area = (b: Box) => b.width * b.height
function overlaps(a: Box, b: Box): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
}

function largest(components: readonly Component[], roles: readonly Component['role'][]): Component | null {
  return components.filter((c) => roles.includes(c.role)).sort((a, b) => area(b.box) - area(a.box))[0] ?? null
}

function textSlot(c: Component, content: 'headline' | 'body', fallback: KitTextSlot | undefined, inkHex: string): KitTextSlot {
  const t = c.typography
  return {
    content,
    box: clampBox(c.box),
    align: c.align ?? fallback?.align ?? 'left',
    verticalAlign: 'top',
    family: t?.family ?? fallback?.family ?? 'sans',
    weight: t?.weight ?? fallback?.weight ?? (content === 'headline' ? 800 : 500),
    sizePx: t?.sizePx ?? fallback?.sizePx ?? (content === 'headline' ? 64 : 32),
    lineHeight: t?.lineHeight ?? fallback?.lineHeight ?? 1.15,
    letterSpacingEm: t?.letterSpacingEm ?? 0,
    case: c.uppercase ? 'upper' : 'as_written',
    italic: false,
    skewDeg: 0,
    colour: t?.color ?? c.colorSemantics?.baseColor ?? inkHex,
    ...(c.colorSemantics?.emphasisColor ? { highlight: { colour: c.colorSemantics.emphasisColor, style: 'text' as const } } : fallback?.highlight ? { highlight: fallback.highlight } : {}),
    prefix: fallback?.prefix ?? 'none',
    maxLines: Math.max(1, Math.min(12, (c.lineCount ?? fallback?.maxLines ?? (content === 'headline' ? 3 : 4)) + 1)),
    shadow: false,
  }
}

export type LearnedPicture =
  | { ok: true; kit: VideoKit; base: VideoPresetId; notes: string[] }
  | { ok: false; reason: string }

/**
 * The analysed picture as a kit. PURE. `ground` is the picture's own page colour. The ready-made
 * look it starts from is the one closest in tone (dark pages: Evolving AI; light pages: cream
 * editorial; a reel: the Evolving AI reel).
 */
export function kitFromPicture(analysis: ReferenceSlideAnalysis, format: VideoFormat, ground: string): LearnedPicture {
  if (analysis.status !== 'analysed') return { ok: false, reason: 'The picture could not be read. Try a sharper or larger picture.' }
  const media = largest(analysis.components, ['media', 'screenshot', 'figure'])
  if (!media || area(media.box) < MIN_MEDIA_AREA) {
    return { ok: false, reason: 'No box for the video was found in this picture. Use a picture with a clear empty or photo box where the video should play.' }
  }
  const dark = luminance(ground) < 0.45
  const base: VideoPresetId = format === 'reel' ? 'evolving_reel' : dark ? 'evolving_carousel' : 'cream_editorial'
  const preset = videoPreset(base)
  const role = format === 'reel' ? 'reel' : 'inside'
  const template = preset.pages[role]!
  const inkHex = dark ? '#ffffff' : '#141414'
  const notes: string[] = [`Started from ${base.replace(/_/g, ' ')}: the parts the picture does not show come from it.`]

  const mediaBox = clampBox(media.box)
  const headline = largest(analysis.components, ['headline'])
  const body = largest(analysis.components.filter((c) => c !== headline), ['body'])
  const logo = largest(analysis.components, ['logo'])
  const learnedTexts: KitTextSlot[] = []
  if (headline) learnedTexts.push(textSlot(headline, 'headline', template.texts.find((t) => t.content === 'headline'), inkHex))
  else notes.push('No headline was found: the ready-made look\'s headline is used.')
  if (body) learnedTexts.push(textSlot(body, 'body', template.texts.find((t) => t.content === 'body'), inkHex))
  const taken = [mediaBox, ...learnedTexts.map((t) => t.box), ...(logo ? [clampBox(logo.box)] : [])]
  // The ready-made look's other words (a page count, the brand's name) stay where nothing learned sits.
  // The ready-made headline stands in only where it sits clear of what was learned.
  const fallbackHeadline = template.texts.find((t) => t.content === 'headline')
  if (!headline && (!fallbackHeadline || taken.some((b) => overlaps(b, fallbackHeadline.box)))) {
    return { ok: false, reason: 'No headline was found in this picture. Use a page that shows where the headline goes.' }
  }
  const kept = template.texts.filter((t) => {
    if (learnedTexts.some((l) => l.content === t.content)) return false
    return !taken.some((b) => overlaps(b, t.box))
  })

  const page: KitPage = kitPageSchema.parse({
    background: { kind: 'solid', colours: [ground] },
    media: { box: mediaBox, radiusPx: Math.min(80, Math.round(media.cornerRadiusPx ?? 0)) },
    ...(format === 'reel' && template.still && !overlaps(template.still.box, mediaBox) ? { still: template.still } : {}),
    scrims: [],
    rules: [],
    ...(logo ? { logo: { box: clampBox(logo.box), shape: 'none' } } : template.logo && !taken.some((b) => overlaps(b, template.logo!.box)) ? { logo: template.logo } : {}),
    texts: [...learnedTexts, ...kept].slice(0, 12),
  })
  const kit = videoKitSchema.safeParse({ ...preset, pages: { ...preset.pages, [role]: page } })
  if (!kit.success) return { ok: false, reason: 'The picture\'s layout could not be turned into a style.' }
  return { ok: true, kit: kit.data, base, notes }
}
