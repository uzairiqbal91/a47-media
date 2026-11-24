/**
 * ENG-2007 — how burned-in ad captions and the closing end card look.
 *
 * Pure helpers only: no database, no ffmpeg. `burn-ad-captions.ts` writes the ASS script from these.
 * The brand's font, colours and logo are read by `ad-caption-brand.ts`, which the burn loads late.
 *
 * Ken's rules (ENG-2016, Q17–Q19):
 * - The brand's font when it has one, else Inter (the one approved default). One font per ad.
 * - Captions always sit on a box. At most two lines: a long line gets a smaller size, never a third line.
 * - Emoji are left out. libass draws no colour emoji, and the caption function has no emoji face, so an
 *   emoji burns as a blank gap (tested on 11 Nov). Words are never removed with them.
 * - A brand with nothing set gets the plain look: Inter 68, white on a dark box, upper third.
 */
import { colorContrastRatio, isBrandHex } from '@/lib/brand/brand-color-overrides'

export const DEFAULT_CAPTION_FONT = 'Inter'
/** Same size and box as the drawtext look (`AD_CAPTION_BURN_STYLE`, #2471). */
export const CAPTION_FONT_SIZE = 68
const MIN_CAPTION_FONT_SIZE = 40
/** Box padding around the text, in the 1080×1920 play space. */
export const CAPTION_BOX_PAD = 16
/** Width a caption line may use: the safe rect (950 px) less the box padding. */
const CAPTION_LINE_WIDTH = 950 - CAPTION_BOX_PAD * 2
/** Average glyph width as a share of the font size. Inter Bold measures 0.34 on real captions; this errs wide for brand faces. */
const GLYPH_WIDTH_RATIO = 0.42

export const END_CARD_SECONDS = 2.5

/**
 * The longest ad the end card may make: Meta feed's 30 s cap (`DEFAULT_AD_LENGTH_RANGES.meta_feed` in
 * `ad-review.ts`). A file past it fails check_ad's length check, so the card is left off instead.
 * Kept here, not imported, so the caption route's import graph stays small (ENG-2032).
 */
export const END_CARD_MAX_AD_SECONDS = 30

export type AdCaptionLook = {
  /** Family name the ASS script asks libass for. */
  fontName: string
  /** The brand's font file, copied next to the script. Null uses the bundled Inter. */
  fontFile: { fileName: string; bytes: Buffer } | null
  textHex: string
  boxHex: string
  /** 0 = solid, 255 = invisible. */
  boxAlpha: number
  accentHex: string
  accentTextHex: string
  /** PNG/JPEG/WebP bytes of the brand logo, or null. */
  logo: Buffer | null
  /** Account named on the end card, without the @. */
  handle: string | null
  source: 'default' | 'brand'
}

/** The 2410 look. A brand with no font, colours or logo gets exactly this. */
export const DEFAULT_AD_CAPTION_LOOK: AdCaptionLook = {
  fontName: DEFAULT_CAPTION_FONT,
  fontFile: null,
  textHex: '#FFFFFF',
  boxHex: '#000000',
  /** 62% opaque, as drawtext's `black@0.62`. */
  boxAlpha: 0x61,
  accentHex: '#FFFFFF',
  accentTextHex: '#000000',
  logo: null,
  handle: null,
  source: 'default',
}

export type BrandCaptionInputs = {
  roles: { background: string; foreground: string; accent: string } | null
  font: { family: string; fileName: string; bytes: Buffer } | null
  logo: Buffer | null
  handle: string | null
}

function readable(text: string, ground: string): boolean {
  return (colorContrastRatio(text, ground) ?? 0) >= 4.5
}

/** The light ink, for callers that only need white. */
export const WHITE_INK = '#FFFFFF'

/** Black or white, whichever stands out more on `ground`. */
export function inkOn(ground: string): string {
  return (colorContrastRatio('#FFFFFF', ground) ?? 0) >= (colorContrastRatio('#000000', ground) ?? 0) ? '#FFFFFF' : '#000000'
}

/** Brand inputs to a caption look. Text that would be hard to read on its box falls back to black or white. */
export function captionLookFromBrand(inputs: BrandCaptionInputs): AdCaptionLook {
  const look: AdCaptionLook = { ...DEFAULT_AD_CAPTION_LOOK, logo: inputs.logo, handle: inputs.handle }
  const family = inputs.font?.family.split(',')[0]?.replace(/["']/g, '').trim()
  if (inputs.font && family && !/[,{}\\]/.test(family)) {
    look.fontName = family
    look.fontFile = { fileName: inputs.font.fileName, bytes: inputs.font.bytes }
  }
  const roles = inputs.roles
  if (roles && isBrandHex(roles.background) && isBrandHex(roles.foreground)) {
    look.boxHex = roles.background
    look.textHex = readable(roles.foreground, roles.background) ? roles.foreground : inkOn(roles.background)
    look.boxAlpha = 0x26
  }
  if (roles && isBrandHex(roles.accent)) {
    look.accentHex = roles.accent
    look.accentTextHex = inkOn(roles.accent)
  }
  const changed = look.fontFile || look.logo || look.handle || look.boxHex !== DEFAULT_AD_CAPTION_LOOK.boxHex ||
    look.textHex !== DEFAULT_AD_CAPTION_LOOK.textHex || look.accentHex !== DEFAULT_AD_CAPTION_LOOK.accentHex
  return { ...look, source: changed ? 'brand' : 'default' }
}

/** `#RRGGBB` and an alpha byte as an ASS colour (`&HAABBGGRR`). */
export function assColour(hex: string, alpha = 0): string {
  const clean = isBrandHex(hex) ? hex.slice(1).toUpperCase() : 'FFFFFF'
  const a = Math.max(0, Math.min(255, Math.round(alpha))).toString(16).toUpperCase().padStart(2, '0')
  return `&H${a}${clean.slice(4, 6)}${clean.slice(2, 4)}${clean.slice(0, 2)}`
}

/**
 * Same match as `sanitizeReelHeadline` (src/lib/clip-reel/render-brand-reel-overlay.ts). Copied, not
 * imported: that module loads sharp and the overlay text engine, which the caption route does not ship.
 */
const EMOJI_PART = '(?:\\p{Emoji_Presentation}|\\p{Extended_Pictographic}\\uFE0F)'
const EMOJI_SEQUENCE = new RegExp(`${EMOJI_PART}(?:[\\u{1F3FB}-\\u{1F3FF}]|\\uFE0F|\\u200D${EMOJI_PART}?)*`, 'gu')
const FLAGS_AND_MARKS = /[\u{1F1E6}-\u{1F1FF}\u{E0020}-\u{E007F}\u{FE0F}\u{20E3}]/gu

export function stripCaptionEmoji(text: string): string {
  return text.replace(EMOJI_SEQUENCE, '').replace(FLAGS_AND_MARKS, '').replace(/\s+/g, ' ').trim()
}

/** The size that keeps the longest line inside the safe area, so libass never wraps to a third line. */
export function captionFontSize(lines: readonly string[], base = CAPTION_FONT_SIZE): number {
  const longest = Math.max(1, ...lines.map((line) => line.length))
  const fits = Math.floor(CAPTION_LINE_WIDTH / (longest * GLYPH_WIDTH_RATIO))
  return Math.max(MIN_CAPTION_FONT_SIZE, Math.min(base, fits))
}

/** Clip shape check. A 9:16 clip within 2% (480×864 is 1.2% off) is scaled; anything else is refused. */
export const PHONE_SHAPE_TOLERANCE = 0.02
export const NOT_PHONE_SHAPE_LEAD = 'This clip is '

export function phoneShapeRefusal(width: number, height: number): string | null {
  if (!(width > 0) || !(height > 0)) return 'The clip size could not be read, so captions were not added. The original clip is kept.'
  const ratio = width / height
  if (Math.abs(ratio - 9 / 16) / (9 / 16) <= PHONE_SHAPE_TOLERANCE) return null
  return `${NOT_PHONE_SHAPE_LEAD}${width}×${height}, not the 9:16 phone shape, so captions were not added. The original clip is kept.`
}
