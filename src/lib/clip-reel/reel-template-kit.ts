/**
 * ENG-1852 — a reel TEMPLATE (a reel video kit with screens and a sequence) from what the reel reader
 * learned from one example (`ReelTemplateRead`, ENG-1851).
 *
 * Positions, sizes, alignment, case and weight come from the example. Identity never does: a solid
 * page becomes the brand's ground, words on it the brand's ink, coloured words the brand's accent;
 * plain white or black words over footage stay white or black (that is layout, not identity). A
 * sponsor tag's corner becomes the brand's logo spot and the end card's big name the brand's name;
 * another outlet's words are never copied.
 *
 * Screens the example never showed are built from the ones it did and listed in `madeByUs`, so staff
 * see "made by us: check it". A title is never invented: a reel without one opens on the main page.
 * Pure.
 */
import type { ReelBox, ReelScreen, ReelTemplateRead } from './reel-template-read-contract'
import {
  VIDEO_CANVAS,
  videoKitSchema,
  type KitColour,
  type KitFontFamily,
  type KitPage,
  type KitTextContent,
  type KitTextSlot,
  type KitWideFit,
  type ReelScreenPageKey,
  type VideoKit,
} from './video-kit'

type Box = { x: number; y: number; width: number; height: number }
type ReadText = ReelScreen['text'][number]

const H = VIDEO_CANVAS.reel.height
const W = VIDEO_CANVAS.reel.width
const FULL: Box = { x: 0, y: 0, width: 1, height: 1 }

function round3(n: number): number {
  return Math.round(n * 1000) / 1000
}

function toBox(b: ReelBox): Box {
  const x = Math.min(0.995, Math.max(0, b.x))
  const y = Math.min(0.995, Math.max(0, b.y))
  return { x: round3(x), y: round3(y), width: round3(Math.max(0.005, Math.min(1 - x, b.w))), height: round3(Math.max(0.005, Math.min(1 - y, b.h))) }
}

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function saturation(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  return max === 0 ? 0 : (max - min) / max
}

const FAMILY: Record<ReadText['font'], KitFontFamily> = { condensed_sans: 'condensed_sans', sans: 'sans', serif: 'serif', script: 'serif', mono: 'monospace' }
const WEIGHT: Record<ReadText['weight'], number> = { light: 300, regular: 400, bold: 700, black: 900 }
/** Average glyph width as a share of the font size, by family: enough to guess the line count. */
// Condensed display caps (Bebas-like) run about 0.36 em: 0.42 put Andre's two-line titles on three (ENG-1852).
const GLYPH: Record<KitFontFamily, number> = { condensed_sans: 0.36, sans: 0.55, serif: 0.52, monospace: 0.6 }

/**
 * The font size (canvas px) and line count that fill the measured box with the words the example
 * showed. Picks the fewest lines whose text fits the box's width. PURE.
 */
export function sizeForBox(box: Box, seen: string, family: KitFontFamily, lineHeight = 1.05): { sizePx: number; lines: number } {
  const chars = Math.max(1, seen.replace(/\s+/g, ' ').trim().length)
  const explicit = seen.split('\n').filter((l) => l.trim()).length
  const width = box.width * W
  const height = box.height * H
  // Lines the example itself broke are the truth (its face may be narrower than our estimate).
  let lines = Math.max(1, explicit)
  for (; explicit <= 1 && lines < 6; lines += 1) {
    const size = height / (lines * lineHeight)
    if ((chars / lines) * GLYPH[family] * size <= width * 1.1) break
  }
  const sizePx = Math.round(Math.min(180, Math.max(10, height / (lines * lineHeight))))
  return { sizePx, lines }
}

const CONTENT: Partial<Record<ReadText['role'], KitTextContent>> = {
  headline: 'headline',
  name_label: 'speaker_name',
  role_line: 'speaker_role',
  handle: 'handle',
  source_credit: 'source_credit',
  end_title: 'brand_name',
}

function textColour(seen: string | null, onPage: boolean): KitColour {
  if (onPage) return seen && saturation(seen) > 0.35 ? 'accent' : 'ink'
  if (!seen) return '#ffffff'
  if (saturation(seen) > 0.35) return 'accent'
  return luminance(seen) > 0.5 ? '#ffffff' : '#000000'
}

/** One learned screen as a kit page. `onPage`: the words sit on a solid page, not on footage. */
export function pageFromScreen(screen: ReelScreen): KitPage {
  const onPage = screen.background.kind === 'solid'
  // ENG-1879 — the page's one media slot is where its own kind of footage plays: a video screen's
  // video, a photo page's photo. Prod, 4 Nov: Khaleej Times' split screen (a darkened photo over the
  // top 44%, the clip under it) was read right, but the photo, listed first, took the slot, so the
  // clip played on top with the headline over it and the bottom 56% was left empty.
  const wanted = screen.kind === 'photo' ? 'photo' : 'video'
  const media = screen.media.find((m) => m.role === wanted) ?? screen.media[0]
  // ENG-2018 (staging, 10 Nov) — the photo beside that footage is the page's still spot, which every reel
  // renderer fills with the story's photo (or folds away when there is none, ENG-1906). Without it, A47
  // News's photo-over-clip reel was copied with a plain black block where its photo sits.
  const photo = wanted === 'video' && media?.role === 'video'
    ? screen.media.find((m) => m.role === 'photo' && !overlapsMuch(m.box, media.box))
    : undefined
  const texts: KitTextSlot[] = []
  let logo: KitPage['logo']
  for (const t of screen.text) {
    if (t.role === 'logo' || t.role === 'sponsor') {
      // The first brand mark on the screen is the brand's logo spot; another outlet's tag never is copied.
      if (!logo) logo = { box: toBox(t.box), shape: 'none' }
      continue
    }
    const content = CONTENT[t.role]
    if (!content) continue
    const family = FAMILY[t.font]
    const box = toBox(t.box)
    const { sizePx, lines } = sizeForBox(box, t.seen, family)
    texts.push({
      content,
      box,
      align: t.align,
      // Display words drawn smaller than the example's (a longer headline, a one-word name) sit in the middle of its space.
      verticalAlign: t.role === 'headline' || t.role === 'end_title' ? 'center' : 'top',
      family,
      weight: WEIGHT[t.weight],
      sizePx,
      lineHeight: 1.05,
      letterSpacingEm: 0,
      case: t.case,
      italic: t.font === 'serif' && t.role === 'role_line',
      skewDeg: 0,
      colour: textColour(t.colour, onPage),
      prefix: 'none',
      maxLines: Math.min(12, lines + 1),
      shadow: !onPage,
    })
  }
  return {
    background: { kind: 'solid', colours: [onPage ? 'ground' : '#000000'] },
    // Words over footage need the footage: a screen with no media box of its own plays it full frame.
    ...(media
      ? { media: { box: toBox(media.box), radiusPx: 0, ...(media.treatment === 'black_and_white' ? { treatment: 'black_and_white' as const } : {}) } }
      : onPage ? {} : { media: { box: FULL, radiusPx: 0 } }),
    scrims: [],
    rules: [],
    ...(photo ? { still: { box: toBox(photo.box), radiusPx: 0 } } : {}),
    ...(logo ? { logo } : {}),
    texts: texts.slice(0, 12),
  }
}

/** Two boxes share more than a tenth of the smaller one: a photo laid over the footage, not beside it. PURE. */
function overlapsMuch(a: ReelBox, b: ReelBox): boolean {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
  return w > 0 && h > 0 && w * h > 0.1 * Math.min(a.w * a.h, b.w * b.h)
}

const WIDE_FIT_FROM_READ: Partial<Record<ReelTemplateRead['wideFit']['fit'], KitWideFit>> = {
  crop_follow_subject: 'crop_follow',
  boxed_blur: 'boxed_blur',
  boxed_page: 'boxed_page',
  headline_card: 'headline_card',
}

const PAGE_FOR: Partial<Record<ReelScreen['kind'], ReelScreenPageKey>> = {
  title: 'reel_title',
  name_card: 'reel_name_card',
  photo: 'reel_photo',
  two_up: 'reel_two_up',
  end_card: 'reel_end',
}

function secondsOf(read: ReelTemplateRead, screen: ReelScreen): number {
  return screen.shots.reduce((sum, i) => sum + (read.shots[i] ? read.shots[i].end - read.shots[i].start : 0), 0)
}

/** The plain end card we build when the example has none: the brand's name and logo on its ground. */
function madeEndCard(): KitPage {
  return {
    background: { kind: 'solid', colours: ['ground'] },
    scrims: [],
    rules: [],
    logo: { box: { x: 0.4, y: 0.52, width: 0.2, height: 0.08 }, shape: 'none' },
    texts: [{
      content: 'brand_name', box: { x: 0.12, y: 0.36, width: 0.76, height: 0.14 }, align: 'center', verticalAlign: 'center', family: 'condensed_sans', weight: 900,
      sizePx: 140, lineHeight: 1.05, letterSpacingEm: 0, case: 'upper', italic: false, skewDeg: 0, colour: 'ink', prefix: 'none', maxLines: 2, shadow: false,
    }],
  }
}

/**
 * The template from one example's read. Throws only when the read has no screen the footage could
 * play on (it always has one after ENG-1851's checks). PURE.
 */
export function kitFromTemplateRead(read: ReelTemplateRead): VideoKit {
  const byKind = (kind: ReelScreen['kind']) => read.screens.filter((s) => s.kind === kind).sort((a, b) => secondsOf(read, b) - secondsOf(read, a))[0]
  // The main page: the video screen the reel spends longest on, else the longest screen that is not an end card.
  const main = byKind('video') ?? [...read.screens].filter((s) => s.kind !== 'end_card').sort((a, b) => secondsOf(read, b) - secondsOf(read, a))[0]
  if (!main) throw new Error('the example has no screen the footage plays on')
  const reel = pageFromScreen(main)
  if (!reel.media) reel.media = { box: FULL, radiusPx: 0 }

  const pages: VideoKit['pages'] = { reel }
  const madeByUs: Array<ReelScreenPageKey> = []
  for (const [kind, key] of Object.entries(PAGE_FOR) as Array<[ReelScreen['kind'], ReelScreenPageKey]>) {
    const screen = byKind(kind)
    if (screen && screen !== main) pages[key] = pageFromScreen(screen)
  }
  // A photo page the reader saw without its picture's box shows the photo full frame.
  if (pages.reel_photo && !pages.reel_photo.media) pages.reel_photo = { ...pages.reel_photo, media: { box: FULL, radiusPx: 0 } }
  // A photo page: where the photo sits is where the video sits. An end card: the brand's name and logo.
  if (!pages.reel_photo) {
    pages.reel_photo = { ...reel, texts: reel.texts.filter((t) => t.content !== 'speaker_name' && t.content !== 'speaker_role') }
    madeByUs.push('reel_photo')
  }
  if (!pages.reel_end) {
    pages.reel_end = madeEndCard()
    madeByUs.push('reel_end')
  }
  // ENG-1853 — how the example fitted landscape footage; a centre crop (or not knowing) is today's way.
  const wideFit = WIDE_FIT_FROM_READ[read.wideFit.fit]

  const opening = read.pace.opening
  const nameCardSeconds = opening.filter((o) => o.kind === 'name_card').reduce((sum, o) => sum + o.seconds, 0)
  const sub = read.subtitles
  const subtitleWords = main.text.find((t) => t.role === 'subtitle')?.seen.split(/\s+/).filter(Boolean).length ?? 3
  const kit = {
    version: 1 as const,
    format: 'reel' as const,
    pages,
    ...(wideFit ? { wideFit } : {}),
    subtitles: {
      show: true,
      style: 'lines' as const,
      box: sub?.onBox ? ('box' as const) : ('none' as const),
      colour: '#ffffff',
      highlight: sub?.highlight ? ('accent' as const) : ('#ffffff' as const),
      case: sub?.case ?? 'as_written',
      wordsPerCue: Math.min(6, Math.max(1, subtitleWords)),
      // The measured box is the ink, ascenders to descenders: the font size is about 80% of a line of it.
      sizePx: sub ? Math.round(Math.min(90, Math.max(24, (0.8 * sub.box.h * H) / sub.lines))) : 46,
      ...(sub ? { position: toBox(sub.box) } : {}),
    },
    sequence: {
      titleSeconds: pages.reel_title ? Math.min(8, round3(read.pace.titleSeconds)) : 0,
      nameCardSeconds: pages.reel_name_card ? Math.min(8, round3(nameCardSeconds)) : 0,
      endCardSeconds: Math.min(6, round3(read.pace.endCardSeconds > 0 ? read.pace.endCardSeconds : 2.5)),
      openerSubtitles: [byKind('title'), byKind('name_card')].some((s) => s?.text.some((t) => t.role === 'subtitle')),
      madeByUs,
    },
    pacing: { minSeconds: 5, maxSeconds: 60 },
  }
  return videoKitSchema.parse(kit)
}

/** "What we learned", in plain words for the staff list. PURE. */
export function describeRead(read: ReelTemplateRead): string[] {
  const SCREEN: Record<string, string> = { title: 'Title over the footage', name_card: 'Name card', video: 'Main video screen', two_up: 'Two clips at once', photo: 'Photo page', end_card: 'End card', other: 'Other screen' }
  const lines: string[] = []
  const opening = read.pace.opening.map((o) => `${SCREEN[o.kind] ?? o.kind} (${o.seconds.toFixed(1)} s)`).join(' → ')
  if (opening) lines.push(`Opens with: ${opening}`)
  for (const s of read.screens) {
    if (s.kind === 'title' || s.kind === 'name_card') continue
    lines.push(`${SCREEN[s.kind] ?? s.kind}: ${s.summary || 'as in the example'}`)
  }
  if (read.subtitles) lines.push(`Subtitles: ${read.subtitles.case === 'upper' ? 'capitals' : 'as spoken'}, ${read.subtitles.onBox ? 'on a box' : 'no box'}, ${Math.round(read.subtitles.box.y * 100)}% down the screen`)
  lines.push(`Pace: a cut every ${read.pace.averageShotSeconds.toFixed(1)} s${read.pace.endCardSeconds ? `, end card ${read.pace.endCardSeconds.toFixed(1)} s` : ''}`)
  if (read.wideFit.note) lines.push(`Landscape footage: ${read.wideFit.note}`)
  return lines.slice(0, 10).map((l) => l.slice(0, 240))
}
