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

import { VIDEO_CANVAS, kitPageSchema, videoKitSchema, type KitPage, type KitTextSlot, type VideoFormat, type VideoKit } from './video-kit'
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

export function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function clampBox(b: Box): Box {
  const x = Math.min(Math.max(0, b.x), 0.98)
  const y = Math.min(Math.max(0, b.y), 0.98)
  return { x, y, width: Math.max(0.02, Math.min(b.width, 1 - x)), height: Math.max(0.02, Math.min(b.height, 1 - y)) }
}

const area = (b: Box) => b.width * b.height

/** WCAG contrast ratio of two hex colours. PURE. */
export function contrastRatio(a: string, b: string): number {
  const [la, lb] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (la + 0.05) / (lb + 0.05)
}
function overlaps(a: Box, b: Box): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
}

/**
 * A learned title or text box is as big as the reference's words were: one short line. Our words run
 * longer, and the page drawer shrinks them to fit (staging, 13 Oct: a 45 px headline drawn at 24 px).
 * It gets the page's text width (mirroring its margin) and the height of its lines, stopping short of
 * whatever sits below it; never over anything else learned. PURE.
 */
export function withRoom(slot: KitTextSlot, others: readonly Box[], canvasHeight: number): KitTextSlot {
  const b = slot.box
  const margin = slot.align === 'right' ? Math.max(0, 1 - (b.x + b.width)) : slot.align === 'center' ? Math.min(b.x, Math.max(0, 1 - (b.x + b.width))) : b.x
  const wide = slot.align === 'right'
    ? { ...b, x: Math.min(b.x, margin), width: b.x + b.width - Math.min(b.x, margin) }
    : slot.align === 'center'
      ? { ...b, x: margin, width: Math.max(b.width, 1 - 2 * margin) }
      : { ...b, width: Math.max(b.width, Math.min(1 - b.x, 1 - 2 * margin)) }
  const box = others.some((o) => overlaps(wide, o)) ? b : wide
  const need = (slot.sizePx * slot.lineHeight * slot.maxLines) / canvasHeight
  const sidesMeet = (o: Box) => o.x < box.x + box.width && box.x < o.x + o.width
  const ceiling = Math.min(1, ...others.filter((o) => sidesMeet(o) && o.y >= b.y + b.height - 0.005).map((o) => o.y - 0.01))
  const height = Math.max(b.height, Math.min(need, ceiling - b.y))
  return { ...slot, box: clampBox({ ...box, height }) }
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

type PageRole = 'cover' | 'inside' | 'end' | 'reel'
type LearnedPage = { ok: true; page: KitPage } | { ok: false; reason: string }

function baseFor(format: VideoFormat, ground: string): VideoPresetId {
  return format === 'reel' ? 'evolving_reel' : luminance(ground) < 0.45 ? 'evolving_carousel' : 'cream_editorial'
}

/**
 * One analysed page as a kit page of the given role, over the matching page of the ready-made look.
 * An inside page (and a reel) must show where the video goes; a cover may be words only; an end
 * card has no video and takes its title and line from the headline and text it shows. PURE.
 */
export function learnedPage(analysis: ReferenceSlideAnalysis, role: PageRole, base: VideoPresetId, ground: string): LearnedPage {
  if (analysis.status !== 'analysed') return { ok: false, reason: 'The picture could not be read. Try a sharper or larger picture.' }
  const template = videoPreset(base).pages[role]
  if (!template) return { ok: false, reason: 'That page is not part of this look.' }
  const dark = luminance(ground) < 0.45
  const inkHex = dark ? '#ffffff' : '#141414'
  const media = role === 'end' ? null : largest(analysis.components, ['media', 'screenshot', 'figure'])
  const hasMedia = Boolean(media && area(media.box) >= MIN_MEDIA_AREA)
  if ((role === 'inside' || role === 'reel') && !hasMedia) {
    return { ok: false, reason: 'No box for the video was found in this picture. Use a picture with a clear empty or photo box where the video should play.' }
  }
  const mediaBox = hasMedia ? clampBox(media!.box) : null
  const headline = largest(analysis.components, ['headline'])
  const body = largest(analysis.components.filter((c) => c !== headline), ['body'])
  const logo = largest(analysis.components, ['logo'])
  const [titleRole, lineRole] = role === 'end' ? (['cta_title', 'cta_body'] as const) : role === 'cover' ? (['headline', 'dek'] as const) : (['headline', 'body'] as const)
  // Words that sit on the page (not over the video) must read against it: a colour taken from text
  // over a photo can be white on a light page (staging, 13 Oct). Those take the page's ink instead.
  const readable = (slot: KitTextSlot): KitTextSlot => {
    const overVideo = mediaBox && overlaps(slot.box, mediaBox)
    return !overVideo && /^#[0-9a-f]{6}$/i.test(slot.colour) && contrastRatio(slot.colour, ground) < 3 ? { ...slot, colour: inkHex, shadow: false } : slot
  }
  const read: KitTextSlot[] = []
  if (headline) read.push(readable({ ...textSlot(headline, 'headline', template.texts.find((t) => t.content === titleRole), inkHex), content: titleRole }))
  if (body) read.push(readable({ ...textSlot(body, 'body', template.texts.find((t) => t.content === lineRole), inkHex), content: lineRole }))
  const canvasHeight = VIDEO_CANVAS[videoPreset(base).format].height
  // Room never takes what would have stayed: the video, a learned logo, the ready-made look's other
  // words and logo that sit clear of the learned words, and its title when none was learned.
  const clearOfRead = (box: Box) => !read.some((l) => overlaps(l.box, box))
  const stays = [
    ...(mediaBox ? [mediaBox] : []),
    ...(logo ? [clampBox(logo.box)] : template.logo && clearOfRead(template.logo.box) ? [template.logo.box] : []),
    ...template.texts.filter((t) => !read.some((l) => l.content === t.content) && clearOfRead(t.box)).map((t) => t.box),
  ]
  // One after the other, each against the room the ones before it took.
  const learnedTexts: KitTextSlot[] = []
  for (const [i, slot] of read.entries()) {
    learnedTexts.push(withRoom(slot, [...stays, ...learnedTexts.map((t) => t.box), ...read.slice(i + 1).map((t) => t.box)], canvasHeight))
  }
  const taken = [...(mediaBox ? [mediaBox] : []), ...learnedTexts.map((t) => t.box), ...(logo ? [clampBox(logo.box)] : [])]
  // The ready-made title stands in only where it sits clear of what was learned.
  const fallbackTitle = template.texts.find((t) => t.content === titleRole)
  if (!headline && (!fallbackTitle || taken.some((b) => overlaps(b, fallbackTitle.box)))) {
    return { ok: false, reason: 'No headline was found in this picture. Use a page that shows where the headline goes.' }
  }
  // The ready-made look's other words (a page count, the brand's name) stay where nothing learned sits.
  const kept = template.texts.filter((t) => !learnedTexts.some((l) => l.content === t.content) && !taken.some((b) => overlaps(b, t.box)))
  const page = kitPageSchema.safeParse({
    background: { kind: 'solid', colours: [ground] },
    ...(mediaBox ? { media: { box: mediaBox, radiusPx: Math.min(80, Math.round(media!.cornerRadiusPx ?? 0)) } } : {}),
    ...(role === 'reel' && template.still && mediaBox && !overlaps(template.still.box, mediaBox) ? { still: template.still } : {}),
    scrims: [],
    rules: [],
    ...(logo ? { logo: { box: clampBox(logo.box), shape: 'none' } } : template.logo && !taken.some((b) => overlaps(b, template.logo!.box)) ? { logo: template.logo } : {}),
    texts: [...learnedTexts, ...kept].slice(0, 12),
  })
  return page.success ? { ok: true, page: page.data } : { ok: false, reason: 'The picture\'s layout could not be turned into a style.' }
}

/**
 * ENG-1274 part 2 — a look learned from several example pages: the inside pages agree on where the
 * video goes (the median of their boxes) and the first readable one gives the words' look; a cover
 * and an end card, when shown, are learned too; the rest stays the ready-made look's. PURE.
 */
export function kitFromPages(input: { format: VideoFormat; ground: string; inside: readonly ReferenceSlideAnalysis[]; cover?: ReferenceSlideAnalysis | null; end?: ReferenceSlideAnalysis | null }): LearnedPicture {
  const base = baseFor(input.format, input.ground)
  const preset = videoPreset(base)
  const role = input.format === 'reel' ? 'reel' : 'inside'
  const insides = input.inside.map((a) => learnedPage(a, role, base, input.ground))
  const good = insides.filter((p): p is { ok: true; page: KitPage } => p.ok)
  if (!good.length) return { ok: false, reason: insides.find((p): p is { ok: false; reason: string } => !p.ok)?.reason ?? 'No page could be learned.' }
  const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]
  const boxes = good.map((p) => p.page.media!.box)
  const agreed = clampBox({ x: median(boxes.map((b) => b.x)), y: median(boxes.map((b) => b.y)), width: median(boxes.map((b) => b.width)), height: median(boxes.map((b) => b.height)) })
  // The first readable page's words keep their places; only the video box moves to where the pages agree.
  const inside: KitPage = { ...good[0].page, media: { ...good[0].page.media!, box: agreed } }
  const notes = [`Started from ${base.replace(/_/g, ' ')}: the parts the examples do not show come from it.`, `Learned from ${good.length} page${good.length === 1 ? '' : 's'}.`]
  const pages: VideoKit['pages'] = { ...preset.pages, [role]: inside }
  if (input.format === 'carousel') {
    for (const [r, analysis] of [['cover', input.cover], ['end', input.end]] as const) {
      if (!analysis) continue
      const learned = learnedPage(analysis, r, base, input.ground)
      if (learned.ok) pages[r] = learned.page
      else notes.push(`The ${r === 'cover' ? 'cover' : 'last page'} could not be learned, so the ready-made one is used.`)
    }
  }
  const kit = videoKitSchema.safeParse({ ...preset, pages })
  if (!kit.success) return { ok: false, reason: 'The examples\' layout could not be turned into a style.' }
  return { ok: true, kit: kit.data, base, notes }
}

/** One template picture as a look: its page is the inside page (or the reel). PURE. */
export function kitFromPicture(analysis: ReferenceSlideAnalysis, format: VideoFormat, ground: string): LearnedPicture {
  const learned = kitFromPages({ format, ground, inside: [analysis] })
  if (!learned.ok) return learned
  return { ...learned, notes: [`Started from ${learned.base.replace(/_/g, ' ')}: the parts the picture does not show come from it.`] }
}
