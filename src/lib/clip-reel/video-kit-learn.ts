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

import { VIDEO_CANVAS, kitPageSchema, videoKitSchema, type KitColour, type KitPage, type KitTextSlot, type VideoFormat, type VideoKit } from './video-kit'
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

/** A box mostly (half or more) inside another. PURE. */
function mostlyInside(a: Box, b: Box): boolean {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
  return w > 0 && h > 0 && w * h >= area(a) / 2
}

const VIDEO_GAP = 0.01
/** The smallest words a slot squeezed beside the video may be drawn at. */
const MIN_CLEAR_TEXT_PX = 16

/** One slot moved above or below the video box, or shrunk to the room there; null when neither side has room. PURE. */
function placedClear(slot: KitTextSlot, media: Box, others: readonly Box[], canvasHeight: number): KitTextSlot | null {
  const b = slot.box
  if (!overlaps(b, media)) return slot
  const line = (slot.sizePx * slot.lineHeight) / canvasHeight
  const sidesMeet = (o: Box) => o.x < b.x + b.width && b.x < o.x + o.width
  const top = media.y - VIDEO_GAP
  const bottom = media.y + media.height + VIDEO_GAP
  const above = { side: 'above', lo: b.y < top ? b.y : Math.max(0, ...others.filter((o) => sidesMeet(o) && o.y + o.height <= top).map((o) => o.y + o.height + VIDEO_GAP)), hi: top }
  const below = { side: 'below', lo: bottom, hi: Math.min(1, ...others.filter((o) => sidesMeet(o) && o.y >= bottom).map((o) => o.y - VIDEO_GAP)) }
  const centreAbove = b.y + b.height / 2 < media.y + media.height / 2
  for (const band of centreAbove ? [above, below] : [below, above]) {
    const height = Math.min(b.height, band.hi - band.lo)
    if (height < 0.02) continue
    const box = { ...b, y: band.side === 'above' ? band.hi - height : band.lo, height }
    const lines = Math.floor(height / line + 1e-6)
    if (lines >= 1) return { ...slot, box, maxLines: Math.min(slot.maxLines, lines) }
    const sizePx = Math.floor((height * canvasHeight) / slot.lineHeight)
    if (sizePx >= MIN_CLEAR_TEXT_PX) return { ...slot, box, sizePx, maxLines: 1 }
  }
  return null
}

/**
 * Words never sit over the video (production, 18 Oct: the learned body ran over the bottom of the
 * video box once the box moved to where the examples agreed). Each slot over it moves above or below
 * it, toward the side its middle was on, and shrinks to the room there; one with no room either side
 * is dropped. Null when the page's title has no room. The title is placed first. PURE.
 */
export function textsClearOfVideo(texts: readonly KitTextSlot[], media: Box, canvasHeight: number, title: KitTextSlot['content']): KitTextSlot[] | null {
  const order = [...texts].sort((a, b) => Number(b.content === title) - Number(a.content === title))
  const placed = new Map<KitTextSlot, KitTextSlot | null>()
  for (const slot of order) {
    const others = order
      .filter((o) => o !== slot && placed.get(o) !== null)
      .map((o) => (placed.get(o) ?? o).box)
      .filter((o) => !overlaps(o, media))
    const next = placedClear(slot, media, others, canvasHeight)
    if (!next && slot.content === title) return null
    placed.set(slot, next)
  }
  return texts.flatMap((t) => placed.get(t) ?? [])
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
  // On an inside page, words inside the video box are the picture's own (a screenshot's text, an
  // app's display), not the page's (production, 18 Oct: a Winamp screenshot's green monospace
  // track list became the learned headline and text). A page that is all picture has no headline.
  const onPage = role === 'inside' && mediaBox ? analysis.components.filter((c) => !mostlyInside(c.box, mediaBox)) : analysis.components
  const headline = largest(onPage, ['headline'])
  const body = largest(onPage.filter((c) => c !== headline), ['body'])
  const logo = largest(onPage, ['logo'])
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
  const texts = role === 'inside' && mediaBox ? textsClearOfVideo([...learnedTexts, ...kept], mediaBox, canvasHeight, titleRole) : [...learnedTexts, ...kept]
  if (!texts) return { ok: false, reason: 'The headline in this picture sits over the video box. Use a page with the headline clear of the video.' }
  const page = kitPageSchema.safeParse({
    background: { kind: 'solid', colours: [ground] },
    ...(mediaBox ? { media: { box: mediaBox, radiusPx: Math.min(80, Math.round(media!.cornerRadiusPx ?? 0)) } } : {}),
    ...(role === 'reel' && template.still && mediaBox && !overlaps(template.still.box, mediaBox) ? { still: template.still } : {}),
    scrims: [],
    rules: [],
    ...(logo ? { logo: { box: clampBox(logo.box), shape: 'none' } } : template.logo && !taken.some((b) => overlaps(b, template.logo!.box)) ? { logo: template.logo } : {}),
    texts: texts.slice(0, 12),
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
  // The words' look comes from the first page whose headline is in the examples' most common font
  // family, so one odd page cannot set it. Its words keep their places; the video box moves to where
  // the pages agree, and words that would then sit over it move clear (else that page's own box stays).
  const familyOf = (p: KitPage) => p.texts.find((t) => t.content === 'headline')?.family
  const counts = new Map<string, number>()
  for (const p of good) { const f = familyOf(p.page); if (f) counts.set(f, (counts.get(f) ?? 0) + 1) }
  const common = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0]
  const lead = (good.find((p) => familyOf(p.page) === common) ?? good[0]).page
  const moved = role === 'inside' ? textsClearOfVideo(lead.texts, agreed, VIDEO_CANVAS[input.format].height, 'headline') : lead.texts
  const inside: KitPage = moved ? { ...lead, media: { ...lead.media!, box: agreed }, texts: moved } : lead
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

/** A fixed colour with a clear hue (not white, black or a grey/beige). PURE. */
function colourful(hex: string): boolean {
  const value = Number.parseInt(hex.slice(1), 16)
  const r = value >> 16, g = (value >> 8) & 255, b = value & 255
  return Math.max(r, g, b) - Math.min(r, g, b) > 64
}

/**
 * ENG-1890 (Andre, 4 Nov) — a look copied from a reference pasted in chat keeps the example's layout,
 * type and treatment, but is drawn in the BRAND's colours: every fixed colour of its pages becomes a
 * brand role, resolved per video from the brand kit (`loadReelBranding`). The page colour is `ground`;
 * words, rules and frames on the page are `ink`, or `accent` where the example's own was a clear hue;
 * a highlight is `accent`. Words over the footage keep their white or black, which reads against the
 * video, not the brand. PURE.
 */
export function inBrandColours(kit: VideoKit): VideoKit {
  const role = (colour: KitColour, fallback: 'ink' | 'accent' = 'ink'): KitColour =>
    typeof colour === 'string' && colour.startsWith('#') ? (colourful(colour) ? 'accent' : fallback) : colour
  const pages = Object.fromEntries(Object.entries(kit.pages).map(([key, page]) => {
    if (!page) return [key, page]
    const video = page.media?.box ?? null
    const texts = page.texts.map((slot) => ({
      ...slot,
      colour: video && overlaps(slot.box, video) ? slot.colour : role(slot.colour),
      ...(slot.highlight ? { highlight: { ...slot.highlight, colour: role(slot.highlight.colour, 'accent') } } : {}),
    }))
    const next: KitPage = {
      ...page,
      background: { ...page.background, colours: page.background.colours.map(() => 'ground' as const) },
      ...(page.media?.border ? { media: { ...page.media, border: role(page.media.border) } } : {}),
      ...(page.still?.border ? { still: { ...page.still, border: role(page.still.border) } } : {}),
      // A fade toward the page melts into the page colour; one toward black over footage stays.
      scrims: page.scrims.map((scrim) => (typeof scrim.colour === 'string' && scrim.colour.startsWith('#') && luminance(scrim.colour) > 0.08 ? { ...scrim, colour: 'ground' as const } : scrim)),
      rules: page.rules.map((rule) => ({ ...rule, colour: role(rule.colour, 'accent') })),
      ...(page.logo?.backing ? { logo: { ...page.logo, backing: role(page.logo.backing, 'accent') } } : {}),
      texts,
    }
    return [key, next]
  })) as VideoKit['pages']
  return {
    ...kit,
    pages,
    subtitles: { ...kit.subtitles, highlight: role(kit.subtitles.highlight, 'accent') },
  }
}
