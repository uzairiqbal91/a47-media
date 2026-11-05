/**
 * ENG-1265 (V1) — a video STYLE KIT: the page templates a style-matched reel or video carousel is
 * drawn with (ENG-1264). Unlike the reel recipe (`reel-style-recipe.ts`, a fixed vocabulary mapped
 * onto three layouts), a kit says where every box sits, so a learned or preset look can be copied
 * closely (Andre, 12–13 Oct: "the user's video reel should look like the reference").
 *
 * A page is a canvas with a background, a media box (the clip or photo goes UNDER the page, through
 * a transparent hole), an optional still box (the A47 News reel's top photo), scrims, thin rules,
 * a logo slot and text slots. Text slots say WHAT they hold (`content`), never the words: the words
 * come from the writer per video. Boxes are fractions of the canvas (`carouselNormalizedBoxSchema`,
 * shared with carousel reference layouts).
 *
 * Colours are a brand ROLE (accent / ground / ink) or a fixed hex: the paper of the cream editorial
 * look or the grey of a caption is part of the layout, while the accent is always the client's own.
 * Fonts are a family class, resolved to the brand's own face when it has one, else a look-alike.
 *
 * Pure: no I/O, safe for client components (no sharp, no vision client).
 */
import { z } from 'zod'

import { carouselNormalizedBoxSchema } from '@/lib/content/carousel-normalized-box'

export const VIDEO_KIT_VERSION = 1 as const

export const VIDEO_FORMATS = ['reel', 'carousel'] as const
export type VideoFormat = (typeof VIDEO_FORMATS)[number]

/** Canvas sizes Instagram takes: reels 9:16, carousel pages 4:5 (every item is cut to the first). */
export const VIDEO_CANVAS: Record<VideoFormat, { width: number; height: number }> = {
  reel: { width: 1080, height: 1920 },
  carousel: { width: 1080, height: 1350 },
}

const hexSchema = z.string().regex(/^#[0-9a-f]{6}$/i)
export const KIT_COLOUR_ROLES = ['accent', 'ground', 'ink'] as const
export const kitColourSchema = z.union([z.enum(KIT_COLOUR_ROLES), hexSchema])
export type KitColour = z.infer<typeof kitColourSchema>

export const KIT_FONT_FAMILIES = ['sans', 'condensed_sans', 'serif', 'monospace'] as const
export type KitFontFamily = (typeof KIT_FONT_FAMILIES)[number]

/** What a text slot holds. The words always come from the video's writer or the brand. */
export const KIT_TEXT_CONTENT = [
  'headline', // the page's headline
  'body', // the page's two sentences
  'dek', // the cover's line under the headline
  'kicker', // the small line by the logo: the desk ("Tech desk") or the page's stat in lower case
  'stat', // the page's short fact line ("20 YEARS · 890 MW")
  'number', // the page's number: 01, 02…
  'page_count', // "02 / 07"
  'brand_name', // the client's name
  'cta_title', // the end card's title
  'cta_body', // the end card's line
  'static', // fixed words from the reference ("SWIPE FOR MORE"), in `text`
  // ENG-1852 — reel templates
  'handle', // the brand's @handle
  'source_credit', // where the footage is from ("Video: Reuters")
  'speaker_name', // the person on screen, for a name card
  'speaker_role', // their role ("Founder of Rostra")
] as const
export type KitTextContent = (typeof KIT_TEXT_CONTENT)[number]

export const kitTextSlotSchema = z.object({
  content: z.enum(KIT_TEXT_CONTENT),
  /** Only for `static`. */
  text: z.string().max(60).optional(),
  box: carouselNormalizedBoxSchema,
  align: z.enum(['left', 'center', 'right']).default('left'),
  verticalAlign: z.enum(['top', 'center', 'bottom']).default('top'),
  family: z.enum(KIT_FONT_FAMILIES).default('sans'),
  weight: z.number().int().min(300).max(900).default(700),
  /** At the canvas size; the renderer shrinks to fit, never cuts a word. */
  sizePx: z.number().min(10).max(180),
  lineHeight: z.number().min(0.8).max(2).default(1.15),
  letterSpacingEm: z.number().min(-0.12).max(0.3).default(0),
  case: z.enum(['as_written', 'upper', 'lower']).default('as_written'),
  italic: z.boolean().default(false),
  /** Slanted caps (the @technology / AI-updater look). */
  skewDeg: z.number().min(-15).max(15).default(0),
  colour: kitColourSchema,
  /** Words the writer marks as the key phrase take this colour (the cream cover's yellow "this week."). */
  highlight: z.object({
    colour: kitColourSchema,
    /** text = coloured words; block = a filled box behind them (the Evolving AI brand label). */
    style: z.enum(['text', 'block']).default('text'),
  }).optional(),
  /** Put before the headline: "01. " (Evolving AI numbered) or "– " (Evolving AI weekly). */
  prefix: z.enum(['none', 'number_dot', 'dash']).default('none'),
  maxLines: z.number().int().min(1).max(12).default(4),
  /** A soft shadow under the words, for text over footage. */
  shadow: z.boolean().default(false),
})
export type KitTextSlot = z.infer<typeof kitTextSlotSchema>

export const kitMediaBoxSchema = z.object({
  box: carouselNormalizedBoxSchema,
  radiusPx: z.number().min(0).max(80).default(0),
  border: kitColourSchema.optional(),
  /** ENG-1852 — the footage or photo drawn in black and white (a template's archive-photo page). Absent: colour. */
  treatment: z.enum(['colour', 'black_and_white']).optional(),
})

export const kitBackgroundSchema = z.object({
  kind: z.enum(['solid', 'vertical_gradient', 'streaks']),
  /** solid: [colour]; vertical_gradient: top → bottom stops; streaks: [ground] with soft diagonal light bands. */
  colours: z.array(kitColourSchema).min(1).max(3),
})

export const kitScrimSchema = z.object({
  box: carouselNormalizedBoxSchema,
  /** The dark (or paper) side of the fade. */
  toward: z.enum(['top', 'bottom']),
  colour: kitColourSchema,
  opacity: z.number().min(0).max(1),
})

export const kitLogoSlotSchema = z.object({
  box: carouselNormalizedBoxSchema,
  /** circle = an avatar (Evolving AI); tile = a rounded square (A47 News); none = the bare mark. */
  shape: z.enum(['circle', 'tile', 'none']).default('none'),
  backing: kitColourSchema.optional(),
})

export const kitPageSchema = z.object({
  background: kitBackgroundSchema,
  /** Where the clip or photo shows. Absent = a text-only page. */
  media: kitMediaBoxSchema.optional(),
  /** A second, still picture (the A47 News reel's top photo). */
  still: kitMediaBoxSchema.optional(),
  scrims: z.array(kitScrimSchema).max(4).default([]),
  rules: z.array(z.object({ box: carouselNormalizedBoxSchema, colour: kitColourSchema })).max(6).default([]),
  logo: kitLogoSlotSchema.optional(),
  texts: z.array(kitTextSlotSchema).max(12).default([]),
})
export type KitPage = z.infer<typeof kitPageSchema>

export const KIT_PAGE_ROLES = ['cover', 'inside', 'photo', 'end', 'reel'] as const
/** Every page a reel kit may hold (ENG-1548 wide page, ENG-1852 template screens). */
export const REEL_PAGE_KEYS = ['reel', 'reel_wide', 'reel_title', 'reel_name_card', 'reel_photo', 'reel_two_up', 'reel_end'] as const
export type KitPageRole = (typeof KIT_PAGE_ROLES)[number]

export const kitSubtitlesSchema = z.object({
  /**
   * ENG-1852 — where a template's subtitles sit (canvas fractions), learned from its example reel.
   * Absent: placed automatically on the footage, clear of the page's words (every older style).
   */
  position: carouselNormalizedBoxSchema.optional(),
  /** On by default when anyone speaks (Andre, 13 Oct); a person can switch it off per style or per video. */
  show: z.boolean().default(true),
  style: z.enum(['lines', 'word_highlight']).default('lines'),
  box: z.enum(['none', 'box']).default('none'),
  colour: kitColourSchema.default('#ffffff'),
  highlight: kitColourSchema.default('accent'),
  case: z.enum(['as_written', 'upper']).default('as_written'),
  wordsPerCue: z.number().int().min(1).max(6).default(3),
  sizePx: z.number().min(24).max(90).default(46),
})

export const videoKitSchema = z.object({
  version: z.literal(VIDEO_KIT_VERSION),
  format: z.enum(VIDEO_FORMATS),
  /** carousel: cover + inside (+ photo, end); reel: reel (+ reel_wide). */
  pages: z.object({
    cover: kitPageSchema.optional(),
    inside: kitPageSchema.optional(),
    photo: kitPageSchema.optional(),
    end: kitPageSchema.optional(),
    reel: kitPageSchema.optional(),
    /**
     * ENG-1548 — the reel page for wide footage (16:9 news clips): a framed or 70/30 layout, so a
     * full-screen style does not crop the clip's own titles away. Absent: the reel page for every clip.
     */
    reel_wide: kitPageSchema.optional(),
    /**
     * ENG-1852 — a reel TEMPLATE's other screens, each drawn over (or instead of) the footage for
     * part of the reel: the opening title, a name card for the person speaking, a photo page, two
     * clips at once, and the closing end card. Absent: that screen is not part of the template.
     */
    reel_title: kitPageSchema.optional(),
    reel_name_card: kitPageSchema.optional(),
    reel_photo: kitPageSchema.optional(),
    reel_two_up: kitPageSchema.optional(),
    reel_end: kitPageSchema.optional(),
  }),
  /** ENG-1853 — how landscape footage fits (`KIT_WIDE_FITS`). Absent: as every style before templates. */
  wideFit: z.enum(['crop_follow', 'boxed_blur', 'boxed_page', 'headline_card']).optional(),
  /**
   * ENG-1852 — how a template's screens follow each other (seconds). Absent: one page for the whole
   * reel, as every style before templates.
   */
  sequence: z.object({
    /** The opening title over the footage; 0 = no title screen. */
    titleSeconds: z.number().min(0).max(8),
    /** The name card after the title, when the reel knows who is speaking; 0 = none. */
    nameCardSeconds: z.number().min(0).max(8).default(0),
    /** The closing end card; 0 = none. */
    endCardSeconds: z.number().min(0).max(6),
    /** Subtitles over the title and name card too. Off: the words start on the main page (the example's openers had none). */
    openerSubtitles: z.boolean().default(false),
    /** Screens we built because the example reel never showed them: shown to staff as "made by us". */
    madeByUs: z.array(z.enum(['reel_title', 'reel_name_card', 'reel_photo', 'reel_two_up', 'reel_end'])).max(5).default([]),
  }).optional(),
  subtitles: kitSubtitlesSchema.default(kitSubtitlesSchema.parse({})),
  pacing: z.object({
    /** Seconds a video page (or the reel) runs: copied from the reference, inside Instagram's limits. */
    minSeconds: z.number().min(3).max(60).default(5),
    maxSeconds: z.number().min(5).max(90).default(60),
  }).default({ minSeconds: 5, maxSeconds: 60 }),
}).superRefine((kit, ctx) => {
  if (kit.format === 'carousel' && !kit.pages.inside) ctx.addIssue({ code: 'custom', message: 'a carousel kit needs an inside page' })
  if (kit.format === 'reel' && !kit.pages.reel) ctx.addIssue({ code: 'custom', message: 'a reel kit needs a reel page' })
  // A page measured on the other format's canvas would be drawn squashed.
  if (kit.format === 'carousel' && (REEL_PAGE_KEYS.some((key) => kit.pages[key]) || kit.sequence || kit.wideFit)) ctx.addIssue({ code: 'custom', message: 'a carousel kit has no reel page' })
  if (kit.format === 'reel' && (kit.pages.cover || kit.pages.inside || kit.pages.photo || kit.pages.end)) ctx.addIssue({ code: 'custom', message: 'a reel kit has only reel pages' })
  if (kit.pacing.minSeconds > kit.pacing.maxSeconds) ctx.addIssue({ code: 'custom', message: 'minSeconds must not exceed maxSeconds' })
})
export type VideoKit = z.infer<typeof videoKitSchema>

/** ENG-1852 — the reel template's screens besides the main page. */
export type ReelScreenPageKey = 'reel_title' | 'reel_name_card' | 'reel_photo' | 'reel_two_up' | 'reel_end'

/**
 * ENG-1853 — how a template fits footage shot landscape into the tall reel: cropped to follow the
 * main subject, boxed whole over a blurred copy of itself, boxed on the page colour, or under a
 * headline card. A clip with its own words burned in is always boxed, never cropped.
 */
export const KIT_WIDE_FITS = ['crop_follow', 'boxed_blur', 'boxed_page', 'headline_card'] as const
export type KitWideFit = (typeof KIT_WIDE_FITS)[number]

/**
 * ENG-1856 — a reel TEMPLATE (ENG-1850): a reel kit with screens in sequence or a landscape fit. Its
 * reels are drawn by the sequence renderer (`renderKitReelSequence`); every other kit as before. PURE.
 */
export function isTemplateKit(kit: VideoKit): boolean {
  return kit.format === 'reel' && Boolean(kit.sequence || kit.wideFit)
}

/** ENG-1921 — the lowest a slideshow photo page's words or photo reach: Instagram's caption strip starts near here. */
const SLIDE_SAFE_FOOT = 1500 / 1920

/**
 * ENG-1921 (production, 5 Nov) — a template's photo page for a SLIDESHOW slide, which has only its
 * photo and its words (no subtitles). The ready-made templates' photo page has no words, so every
 * slide showed a photo alone. A page that already has a headline is kept as is. Otherwise:
 * - a boxed photo gets the headline above it, under the logo, in the template's headline face and
 *   the brand's ink; the photo moves down to make room and stays above the caption strip;
 * - a full-page photo gets the headline in white over a shade, low in the frame.
 * `main` is the template's reel page, whose headline lends its face. PURE.
 */
export function slidePageWithHeadline(page: KitPage, main?: KitPage): KitPage {
  if (!page.media || page.texts.some((t) => t.content === 'headline')) return page
  const lead = main?.texts.find((t) => t.content === 'headline')
  const face = { family: lead?.family ?? 'sans', weight: lead?.weight ?? 800, case: lead?.case ?? 'as_written', italic: lead?.italic ?? false, letterSpacingEm: lead?.letterSpacingEm ?? 0, skewDeg: 0, prefix: 'none' as const }
  const media = page.media.box
  if (media.height >= 0.9) {
    return {
      ...page,
      scrims: [...page.scrims, { box: { x: 0, y: 0.45, width: 1, height: 0.55 }, toward: 'bottom', colour: '#000000', opacity: 0.5 }],
      texts: [...page.texts, { ...face, content: 'headline', box: { x: 90 / 1080, y: 1080 / 1920, width: 900 / 1080, height: 380 / 1920 }, align: 'left', verticalAlign: 'bottom', sizePx: 76, lineHeight: 1.1, colour: '#ffffff', maxLines: 4, shadow: true }],
    }
  }
  const top = Math.max(page.logo ? page.logo.box.y + page.logo.box.height : 0, 0.1) + 0.012
  const band = 0.16
  const photoTop = Math.max(media.y, top + band + 0.02)
  const photoFoot = Math.min(Math.max(media.y + media.height, photoTop + 0.3), SLIDE_SAFE_FOOT)
  const lower = photoTop - media.y
  return {
    ...page,
    media: { ...page.media, box: { ...media, y: photoTop, height: photoFoot - photoTop } },
    // Rules drawn on the photo's edge move with it.
    rules: page.rules.map((rule) => rule.box.y >= media.y ? { ...rule, box: { ...rule.box, y: Math.min(rule.box.y + lower, 1 - rule.box.height) } } : rule),
    texts: [...page.texts, { ...face, content: 'headline', box: { x: media.x, y: top, width: media.width, height: photoTop - 0.02 - top }, align: lead?.align ?? 'left', verticalAlign: 'bottom', sizePx: Math.min(lead?.sizePx ?? 78, 84), lineHeight: 1.1, colour: 'ink', maxLines: 4, shadow: false }],
  }
}

/** ENG-1548 — footage at least this much wider than tall is drawn on a style's wide reel page. */
export const WIDE_CLIP_MIN_ASPECT = 1.2

/** The reel page for this clip: the wide page for wide footage when the style has one. PURE. */
export function reelPageForClip(kit: VideoKit, clip: { width: number; height: number } | null | undefined): KitPage {
  const wide = clip && clip.height > 0 && clip.width / clip.height >= WIDE_CLIP_MIN_ASPECT
  return wide && kit.format === 'reel' && kit.pages.reel_wide ? kit.pages.reel_wide : kitPageFor(kit, 'reel')
}

/** Every page a reel style draws with: the reel page, then its wide page when it has one. PURE. */
export function reelPages(kit: VideoKit): KitPage[] {
  if (kit.format !== 'reel') return []
  return [kitPageFor(kit, 'reel'), ...(kit.pages.reel_wide ? [kit.pages.reel_wide] : [])]
}

/** The page a carousel page of this kind is drawn with: photo and end fall back to inside, cover to inside. PURE. */
export function kitPageFor(kit: VideoKit, role: KitPageRole): KitPage {
  if (kit.format === 'reel') return kit.pages.reel as KitPage
  return kit.pages[role] ?? kit.pages.inside as KitPage
}

/**
 * ENG-1291 — a style's page with nothing for its top picture spot. PURE. A style with a top picture
 * spot and a video box below (the A47 News reel) showed a black half on production (14 Oct) whenever
 * that spot had no picture (a slideshow photo; a morning reel's clip). The one picture fills the whole
 * page instead (Andre, 14 Oct), and what sat at the foot of the top spot (the headline and its shade)
 * moves to the foot of the page. A style with one picture box keeps it.
 *
 * ENG-1906 (Amna, 4 Nov; Andre, 5 Nov: "middle, as the preview shows") — on a reel the words stay
 * where the style puts them. Moved to the foot, A47 News's morning headline sat at 1520–1880 of
 * 1920 px, under Instagram's caption strip, and no preview showed it there. With `keepWords` (every
 * reel caller) the clip fills the page and the words, their shade and rules stay in place, so the
 * subtitles find the band below them inside the safe area. A carousel page folds as before.
 */
/** ENG-1906 — how far below the old photo spot a kept shade fades out (a share of the page). */
const SHADE_FADE_OUT = 0.12

export function fullFrameKitPage(base: KitPage, options: { keepWords?: boolean } = {}): KitPage {
  const still = base.still
  if (!still) return { ...base, still: undefined }
  const gap = options.keepWords ? 0 : 1 - (still.box.y + still.box.height)
  const atFootOfStill = (box: KitPage['texts'][number]['box']) =>
    box.x >= still.box.x - 0.001 && box.x + box.width <= still.box.x + still.box.width + 0.001
    && box.y >= still.box.y - 0.001 && box.y + box.height <= still.box.y + still.box.height + 0.001
    && box.y + box.height / 2 > still.box.y + still.box.height / 2
  const lower = <T extends { box: KitPage['texts'][number]['box'] }>(item: T): T => gap > 0 && atFootOfStill(item.box) ? { ...item, box: { ...item.box, y: Math.min(item.box.y + gap, 1 - item.box.height) } } : item
  // ENG-1906 (staging, 5 Nov) — a shade that darkened toward the foot of the old photo spot now ends in
  // the middle of the clip: it fades out below it instead of stopping on a hard edge.
  const stillFoot = still.box.y + still.box.height
  const fadeOuts = options.keepWords
    ? base.scrims
      .filter((scrim) => scrim.toward === 'bottom' && atFootOfStill(scrim.box) && Math.abs(scrim.box.y + scrim.box.height - stillFoot) < 0.01 && stillFoot < 1)
      .map((scrim) => ({ ...scrim, toward: 'top' as const, box: { ...scrim.box, y: stillFoot, height: Math.min(SHADE_FADE_OUT, 1 - stillFoot) } }))
    : []
  return {
    ...base,
    media: { ...still, box: { x: 0, y: 0, width: 1, height: 1 } },
    still: undefined,
    scrims: [...base.scrims.map(lower), ...fadeOuts],
    rules: base.rules.map(lower),
    texts: base.texts.map(lower),
  }
}

export interface KitBrandColours {
  accent: string
  ground: string
  ink: string
}

/** A kit colour as a hex, in this brand's colours. PURE. */
export function resolveKitColour(colour: KitColour, brand: KitBrandColours): string {
  if (colour === 'accent' || colour === 'ground' || colour === 'ink') return brand[colour]
  return colour
}
