/**
 * ENG-1036 / ENG-1037 — where everything goes on a branded reel. PURE: no ffmpeg, no sharp, no I/O.
 *
 * ── The clip's shape decides, in every template (Andre, 5 Oct 2026) ──
 *  - PORTRAIT clip: it fills the whole 1080×1920 screen. Our headline sits on a strip INSIDE the safe
 *    area. The video itself runs under Instagram's username, caption and buttons — that is how every
 *    reel looks — but our headline and logo never do.
 *  - LANDSCAPE or SQUARE clip: it sits in the middle of the safe area at full safe width, headline
 *    above it (or, for template 2, a strip below it). The covered strips get only brand colour.
 *  This rule beats template 3 for a portrait clip: "video in a brand-coloured frame" would shrink a
 *  portrait clip, so a portrait clip is full screen whichever template the client picked.
 *
 * ── The three templates (ENG-1036) ──
 *  1 `headline_top`    headline band above the video (the default for a client who has not picked)
 *  2 `headline_strip`  full-screen video with a branded headline strip just above the caption area
 *  3 `brand_frame`     video in a brand-coloured frame, headline above, logo below
 *  On a portrait clip they differ only in branding: where the strip sits first, strip style, where
 *  the logo goes. On a landscape clip they differ in layout too.
 *
 * ── The headline never covers a face or the video's own text (ENG-1037 team review) ──
 * The watch step reports the bands of the SOURCE frame that hold faces or burned-in text
 * ({@link KeepClearBand}). On a full-screen clip the strip is placed where it overlaps none of them —
 * trying each position at the full size, then at each smaller size. If no spot is clear at any size,
 * the headline is LEFT OUT and the layout says so: a reel whose caption carries the story beats one
 * whose headline sits on the speaker's face. A centred clip never has the headline on it at all.
 *
 * ── A portrait clip that is not 9:16 ──
 * A 4:5 or 3:4 clip is cropped at the sides to fill the screen. If the crop would keep less than
 * {@link MIN_FULL_SCREEN_KEPT} of the picture, the clip is centred instead of cut down.
 *
 * "Paste example reels you like" (an AI-copied look) is a later phase. It would add a fourth kind of
 * template here, whose boxes come from the example rather than from these rules.
 */
import {
  REEL_COVER_HEADLINE_RECT,
  REEL_FRAME,
  REEL_SAFE_RECT,
  boxBottom,
  boxInside,
  boxesOverlap,
  verticalOverlap,
  type ReelBox,
} from './reel-safe-zone'

export const REEL_TEMPLATES = ['headline_top', 'headline_strip', 'brand_frame'] as const
export type ReelTemplateId = (typeof REEL_TEMPLATES)[number]
export const DEFAULT_REEL_TEMPLATE: ReelTemplateId = 'headline_top'

export function isReelTemplateId(value: unknown): value is ReelTemplateId {
  return typeof value === 'string' && (REEL_TEMPLATES as readonly string[]).includes(value)
}

export type ClipShape = 'portrait' | 'landscape' | 'square'

/** Within 2% of square counts as square. Taller than that is portrait. */
export function clipShapeOf(width: number, height: number): ClipShape {
  const ratio = width / height
  if (Math.abs(ratio - 1) <= 0.02) return 'square'
  return ratio < 1 ? 'portrait' : 'landscape'
}

/** Inner padding of a strip or band around its text. */
export const TEXT_PAD = 28
/** Space kept between our boxes and the safe rectangle's edge. */
export const EDGE_GAP = 24
/** Space between stacked parts of a centred layout. */
export const GROUP_GAP = 32
/** Template 3's brand-coloured frame around a centred clip. */
export const FRAME_BORDER = 14
/** A portrait clip is shown full screen only if the crop keeps at least this much of the picture. */
export const MIN_FULL_SCREEN_KEPT = 0.6
/** A centred clip shorter than this is too small to watch; a smaller headline size is tried. */
export const MIN_BOXED_VIDEO_HEIGHT = 300

/** A band of the SOURCE frame, as fractions of its height (0 = top, 1 = bottom), to keep clear. */
export interface KeepClearBand {
  top: number
  bottom: number
  kind: 'face' | 'text'
}

/** Corners of the SOURCE frame that carry the creator's own logo or watermark (from the watch). */
export const OWN_LOGO_CORNERS = ['top_left', 'top_right', 'bottom_left', 'bottom_right'] as const
export type OwnLogoCorner = (typeof OWN_LOGO_CORNERS)[number]

export interface ReelLayoutInput {
  template: ReelTemplateId
  sourceWidth: number
  sourceHeight: number
  /**
   * The headline's text-block height at each size the fitter offers, LARGEST size first (pixels,
   * text only — padding is added here). Empty when there is no headline.
   */
  headlineHeights: number[]
  /** The logo's drawn size and its clear space, or null when the brand has no usable logo. */
  logo: { width: number; height: number; clearSpace: number } | null
  keepClear?: KeepClearBand[]
  /**
   * Where the clip's own logo sits. On a full-screen clip our logo never takes that corner: drawn
   * over a creator's watermark, neither mark can be read (7 Oct, staging: A47 over Lovin, top right).
   */
  ownLogoCorners?: OwnLogoCorner[]
  /**
   * ENG-1174 — a learned style's preferences, tried FIRST (then the template's own order): where
   * the headline goes and which spot the logo takes. Faces, the clip's text and the safe zone still
   * win: a preferred spot that is not clear is passed over like any other.
   */
  prefer?: { headline?: 'upper' | 'lower'; logo?: 'top_left' | 'top_right' | 'bottom' }
}

export type HeadlinePosition = 'upper' | 'lower' | 'above_video' | 'below_video'

export interface ReelLayout {
  template: ReelTemplateId
  shape: ClipShape
  /** `full` = the clip fills the frame; `box` = the clip is centred in the safe area. */
  mode: 'full' | 'box'
  video: ReelBox
  /** Template 3's frame around a centred clip. */
  frame: ReelBox | null
  headline: {
    /** The strip / band, padding included. */
    box: ReelBox
    /** Where the text itself may sit. */
    textBox: ReelBox
    /** Index into `headlineHeights` — which size was used. */
    sizeIndex: number
    position: HeadlinePosition
    /**
     * ENG-1153 — no spot was clear, so the headline sits on a SOLID band drawn over the clip's own
     * on-screen text (never over a face). The overlay paints it opaque in the brand's colour.
     */
    coversClipText?: boolean
  } | null
  /** Why there is no headline when one was offered. */
  headlineLeftOut: 'no_clear_spot' | 'no_room' | null
  logo: ReelBox | null
  /** Why there is no logo when the brand has one. */
  logoLeftOut: 'no_clear_spot' | null
  /** Keep-clear bands mapped onto the output frame (full mode), for the check and the record. */
  keepClearOnFrame: Array<{ top: number; bottom: number; kind: KeepClearBand['kind'] }>
  /** Share of the source picture visible (1 = none cropped). */
  pictureKept: number
}

const SAFE_BOTTOM = boxBottom(REEL_SAFE_RECT)
const even = (n: number): number => Math.max(2, Math.round(n / 2) * 2)

function fullScreenCrop(sourceWidth: number, sourceHeight: number): { scale: number; kept: number } {
  const scale = Math.max(REEL_FRAME.width / sourceWidth, REEL_FRAME.height / sourceHeight)
  const keptWidth = REEL_FRAME.width / (sourceWidth * scale)
  const keptHeight = REEL_FRAME.height / (sourceHeight * scale)
  return { scale, kept: Math.min(keptWidth, keptHeight) }
}

export function planReelLayout(input: ReelLayoutInput): ReelLayout {
  const shape = clipShapeOf(input.sourceWidth, input.sourceHeight)
  if (shape === 'portrait') {
    const { scale, kept } = fullScreenCrop(input.sourceWidth, input.sourceHeight)
    if (kept >= MIN_FULL_SCREEN_KEPT) return planFullScreen(input, shape, scale, kept)
  }
  return planBoxed(input, shape)
}

/* ───────────────────────────── full screen (portrait) ───────────────────────────── */

function planFullScreen(input: ReelLayoutInput, shape: ClipShape, scale: number, kept: number): ReelLayout {
  const scaledHeight = input.sourceHeight * scale
  const yOffset = (scaledHeight - REEL_FRAME.height) / 2
  const keepClearOnFrame = (input.keepClear ?? []).map((band) => ({
    top: Math.max(0, band.top * scaledHeight - yOffset),
    bottom: Math.min(REEL_FRAME.height, band.bottom * scaledHeight - yOffset),
    kind: band.kind,
  })).filter((band) => band.bottom > band.top)

  // The logo's spot, by template, then the other spots: it moves off a face or the video's own text,
  // and is left out (and said so) when every spot is busy.
  const logo = input.logo
  let logoBox: ReelBox | null = null
  let logoLeftOut: ReelLayout['logoLeftOut'] = null
  // Room reserved below a lower strip for a logo placed at the bottom.
  let lowerReserve = 0
  if (logo) {
    const cs = logo.clearSpace
    const spots = {
      top_left: { x: REEL_SAFE_RECT.x + cs, y: REEL_SAFE_RECT.y + cs, width: logo.width, height: logo.height },
      top_right: { x: REEL_SAFE_RECT.x + REEL_SAFE_RECT.width - cs - logo.width, y: REEL_SAFE_RECT.y + cs, width: logo.width, height: logo.height },
      bottom: { x: Math.round((REEL_FRAME.width - logo.width) / 2), y: SAFE_BOTTOM - EDGE_GAP - logo.height, width: logo.width, height: logo.height },
    } satisfies Record<string, ReelBox>
    const templateOrder: Array<keyof typeof spots> = input.template === 'brand_frame'
      ? ['bottom', 'top_left', 'top_right']
      : input.template === 'headline_strip' ? ['top_right', 'top_left', 'bottom'] : ['top_left', 'top_right', 'bottom']
    const preferred = input.prefer?.logo
    const order = preferred ? [preferred, ...templateOrder.filter((spot) => spot !== preferred)] : templateOrder
    const takenCorners = new Set(input.ownLogoCorners ?? [])
    const clearSpot = order.find((spot) =>
      !(spot !== 'bottom' && takenCorners.has(spot)) &&
      !keepClearOnFrame.some((band) => verticalOverlap(spots[spot], band) > 0))
    if (clearSpot) {
      logoBox = spots[clearSpot]
      if (clearSpot === 'bottom') lowerReserve = logo.height + 2 * cs
    } else {
      logoLeftOut = 'no_clear_spot'
    }
  }

  const templateStripOrder: Array<'upper' | 'lower'> = input.template === 'headline_top' ? ['upper', 'lower'] : ['lower', 'upper']
  const stripOrder: Array<'upper' | 'lower'> = input.prefer?.headline
    ? [input.prefer.headline, input.prefer.headline === 'upper' ? 'lower' : 'upper']
    : templateStripOrder
  const stripFor = (textHeight: number, position: 'upper' | 'lower'): ReelBox => {
    const height = textHeight + 2 * TEXT_PAD
    const y = position === 'upper'
      ? REEL_COVER_HEADLINE_RECT.y
      : SAFE_BOTTOM - EDGE_GAP - lowerReserve - height
    return { x: REEL_SAFE_RECT.x, y, width: REEL_SAFE_RECT.width, height }
  }

  let headline: ReelLayout['headline'] = null
  let headlineLeftOut: ReelLayout['headlineLeftOut'] = null
  if (input.headlineHeights.length > 0) {
    search: for (let sizeIndex = 0; sizeIndex < input.headlineHeights.length; sizeIndex++) {
      for (const position of stripOrder) {
        const box = stripFor(input.headlineHeights[sizeIndex], position)
        if (!boxInside(box, REEL_SAFE_RECT)) continue
        if (logoBox && boxesOverlap(box, logoBox)) continue
        if (keepClearOnFrame.some((band) => verticalOverlap(box, band) > 0)) continue
        headline = { box, textBox: insetText(box), sizeIndex, position }
        break search
      }
    }
    if (!headline) headline = bandOverClipText(input, keepClearOnFrame, logoBox, lowerReserve)
    if (!headline) headlineLeftOut = keepClearOnFrame.length > 0 ? 'no_clear_spot' : 'no_room'
  }

  return {
    template: input.template,
    shape,
    mode: 'full',
    video: { x: 0, y: 0, width: REEL_FRAME.width, height: REEL_FRAME.height },
    frame: null,
    headline,
    headlineLeftOut,
    logo: logoBox,
    logoLeftOut,
    keepClearOnFrame,
    pictureKept: Number(kept.toFixed(3)),
  }
}

/** ENG-1153 — the tallest band drawn over a clip's caption; past this it hides too much video. */
const MAX_COVER_BAND_HEIGHT = 360

/**
 * ENG-1153 — Andre (8 Oct): when faces and the clip's own captions leave no clear spot, the headline
 * goes on a solid band in the brand's colour OVER the clip's own text — never over a face, never over
 * our logo, always inside the safe zone and the cover crop. On production 7–8 Oct the writer's
 * headline reached the video 0 times in 5; two of those were "no clear spot".
 *
 * The band covers the WHOLE caption it sits on (a caption taller than {@link MAX_COVER_BAND_HEIGHT},
 * or reaching outside the drawable area, is skipped), so the creator's words never peek out cut. Captions nearer the template's own spot are
 * tried first: lower first for the strip templates, upper first for template 1.
 */
function bandOverClipText(
  input: ReelLayoutInput,
  bands: ReelLayout['keepClearOnFrame'],
  logoBox: ReelBox | null,
  lowerReserve: number,
): ReelLayout['headline'] {
  const faces = bands.filter((band) => band.kind === 'face')
  const texts = bands.filter((band) => band.kind === 'text')
  if (texts.length === 0) return null
  const areaTop = REEL_COVER_HEADLINE_RECT.y
  const areaBottom = Math.min(boxBottom(REEL_COVER_HEADLINE_RECT), SAFE_BOTTOM - EDGE_GAP - lowerReserve)
  const ordered = [...texts].sort((a, b) => input.template === 'headline_top' ? a.top - b.top : b.bottom - a.bottom)
  for (let sizeIndex = 0; sizeIndex < input.headlineHeights.length; sizeIndex++) {
    const minHeight = input.headlineHeights[sizeIndex] + 2 * TEXT_PAD
    for (const text of ordered) {
      // The WHOLE caption, or not at all: a band that stops part-way leaves the creator's words cut
      // in half above or below ours (review of ENG-1153). A caption reaching past the area we may
      // draw in, or taller than the cap, is not a place for the band.
      let top = Math.floor(text.top)
      let bottom = Math.ceil(text.bottom)
      if (top < areaTop || bottom > areaBottom) continue
      if (bottom - top > MAX_COVER_BAND_HEIGHT) continue
      if (bottom - top < minHeight) {
        const middle = (top + bottom) / 2
        top = Math.round(middle - minHeight / 2)
        bottom = top + minHeight
        if (top < areaTop) { bottom += areaTop - top; top = areaTop }
        if (bottom > areaBottom) { top -= bottom - areaBottom; bottom = areaBottom }
      }
      if (top < areaTop || bottom > areaBottom) continue
      const box = { x: REEL_SAFE_RECT.x, y: top, width: REEL_SAFE_RECT.width, height: bottom - top }
      if (faces.some((face) => verticalOverlap(box, face) > 0)) continue
      if (logoBox && boxesOverlap(box, logoBox)) continue
      const position: HeadlinePosition = top + box.height / 2 < REEL_FRAME.height / 2 ? 'upper' : 'lower'
      return { box, textBox: insetText(box), sizeIndex, position, coversClipText: true }
    }
  }
  return null
}

/* ───────────────────────────── centred (landscape / square) ───────────────────────────── */

function planBoxed(input: ReelLayoutInput, shape: ClipShape): ReelLayout {
  const framed = input.template === 'brand_frame'
  const border = framed ? FRAME_BORDER : 0
  const logo = input.logo
  const logoArea = logo ? logo.height + 2 * logo.clearSpace : 0
  const aspect = input.sourceWidth / input.sourceHeight
  const usable = REEL_SAFE_RECT.height - 2 * EDGE_GAP

  const sizes = input.headlineHeights.length > 0 ? input.headlineHeights.map((h, i) => ({ h, i })) : [{ h: -1, i: -1 }]
  for (const { h, i } of sizes) {
    const headlineHeight = h < 0 ? 0 : h + 2 * TEXT_PAD
    const headlineArea = h < 0 ? 0 : headlineHeight + GROUP_GAP
    // The cover headline box (y 420–1248, settled 5 Oct): a headline ABOVE the clip starts at y 420
    // or lower, so the clip gets what is left below it.
    const headlineAbove = h >= 0 && input.template !== 'headline_strip'
    const room = headlineAbove ? SAFE_BOTTOM - EDGE_GAP - REEL_COVER_HEADLINE_RECT.y : usable
    const maxVideoHeight = room - headlineArea - logoArea - 2 * border
    let videoWidth = REEL_SAFE_RECT.width - 2 * border
    let videoHeight = videoWidth / aspect
    if (videoHeight > maxVideoHeight) {
      videoHeight = maxVideoHeight
      videoWidth = videoHeight * aspect
    }
    videoWidth = even(videoWidth)
    videoHeight = even(videoHeight)
    const isLast = i === sizes[sizes.length - 1].i
    if (videoHeight < MIN_BOXED_VIDEO_HEIGHT && !isLast) continue

    const frameHeight = videoHeight + 2 * border
    const groupHeight = headlineArea + frameHeight + logoArea
    let top = REEL_SAFE_RECT.y + EDGE_GAP + Math.round((usable - groupHeight) / 2)

    // Stack, top to bottom. Template 2 puts the logo above and the headline strip below.
    const stack = (start: number) => {
      let y = start
      let headlineBox: ReelBox | null = null
      let logoBox: ReelBox | null = null
      const place = (height: number) => {
        const at = y
        y += height
        return at
      }
      const logoAt = (at: number): ReelBox | null => logo
        ? { x: Math.round((REEL_FRAME.width - logo.width) / 2), y: at + logo.clearSpace, width: logo.width, height: logo.height }
        : null
      if (input.template === 'headline_strip') {
        if (logo) logoBox = logoAt(place(logoArea))
        const frameTop = place(frameHeight)
        if (h >= 0) {
          place(GROUP_GAP)
          headlineBox = { x: REEL_SAFE_RECT.x, y: place(headlineHeight), width: REEL_SAFE_RECT.width, height: headlineHeight }
        }
        return { headlineBox, logoBox, frameTop }
      }
      if (h >= 0) {
        headlineBox = { x: REEL_SAFE_RECT.x, y: place(headlineHeight), width: REEL_SAFE_RECT.width, height: headlineHeight }
        place(GROUP_GAP)
      }
      const frameTop = place(frameHeight)
      if (logo) logoBox = logoAt(place(logoArea))
      return { headlineBox, logoBox, frameTop }
    }

    let placed = stack(top)
    // Keep the headline inside the cover headline box: the clip was sized above so this fits.
    if (placed.headlineBox && placed.headlineBox.y < REEL_COVER_HEADLINE_RECT.y) {
      top += REEL_COVER_HEADLINE_RECT.y - placed.headlineBox.y
      placed = stack(top)
    }

    const frameBox: ReelBox = {
      x: Math.round((REEL_FRAME.width - (videoWidth + 2 * border)) / 2),
      y: placed.frameTop,
      width: videoWidth + 2 * border,
      height: frameHeight,
    }
    // Width and height are even (the encoder's chroma needs it); the position need not be, and
    // rounding it could push a full-width clip a pixel past the safe edge.
    const video: ReelBox = { x: frameBox.x + border, y: frameBox.y + border, width: videoWidth, height: videoHeight }
    return {
      template: input.template,
      shape,
      mode: 'box',
      video,
      frame: framed ? frameBox : null,
      headline: placed.headlineBox
        ? { box: placed.headlineBox, textBox: insetText(placed.headlineBox), sizeIndex: i, position: input.template === 'headline_strip' ? 'below_video' : 'above_video' }
        : null,
      headlineLeftOut: input.headlineHeights.length > 0 && !placed.headlineBox ? 'no_room' : null,
      logo: placed.logoBox,
      logoLeftOut: null,
      keepClearOnFrame: [],
      pictureKept: 1,
    }
  }
  // Unreachable: the last size always returns.
  throw new Error('planBoxed: no layout')
}

function insetText(box: ReelBox): ReelBox {
  return { x: box.x + TEXT_PAD, y: box.y + TEXT_PAD, width: box.width - 2 * TEXT_PAD, height: box.height - 2 * TEXT_PAD }
}

/* ───────────────────────────── the check ───────────────────────────── */

export type ReelLayoutViolation =
  | 'headline_outside_safe_zone'
  | 'logo_outside_safe_zone'
  | 'video_outside_safe_zone'
  | 'frame_outside_safe_zone'
  | 'headline_covers_logo'
  | 'headline_covers_video'
  | 'headline_covers_face_or_text'
  | 'logo_covers_face_or_text'
  | 'headline_outside_cover_crop'

/**
 * ENG-1037 — refuse rather than ship it hidden (the carousel safe-area rule, ENG-416). Every text
 * box, the logo, and a centred clip must sit inside the safe rectangle; the headline must not cover
 * the logo, a centred clip, or a band the watch step marked as a face or the video's own text.
 * A full-screen clip is exempt by design: it runs under Instagram's chrome like every reel.
 */
export function checkReelLayout(layout: ReelLayout): ReelLayoutViolation[] {
  const out: ReelLayoutViolation[] = []
  const headline = layout.headline?.box ?? null
  if (headline && !boxInside(headline, REEL_SAFE_RECT)) out.push('headline_outside_safe_zone')
  if (layout.logo && !boxInside(layout.logo, REEL_SAFE_RECT)) out.push('logo_outside_safe_zone')
  if (layout.mode === 'box' && !boxInside(layout.video, REEL_SAFE_RECT)) out.push('video_outside_safe_zone')
  if (layout.frame && !boxInside(layout.frame, REEL_SAFE_RECT)) out.push('frame_outside_safe_zone')
  if (headline && layout.logo && boxesOverlap(headline, layout.logo)) out.push('headline_covers_logo')
  if (headline && layout.mode === 'box' && boxesOverlap(headline, layout.video)) out.push('headline_covers_video')
  // ENG-1153 — a band placed over the clip's own text may cover that text, never a face.
  const coversText = Boolean(layout.headline?.coversClipText)
  if (headline && layout.keepClearOnFrame.some((band) => (!coversText || band.kind === 'face') && verticalOverlap(headline, band) > 0)) {
    out.push('headline_covers_face_or_text')
  }
  const logoBox = layout.logo
  if (logoBox && layout.keepClearOnFrame.some((band) => verticalOverlap(logoBox, band) > 0)) {
    out.push('logo_covers_face_or_text')
  }
  if (headline && !boxInside(headline, REEL_COVER_HEADLINE_RECT)) out.push('headline_outside_cover_crop')
  return out
}
