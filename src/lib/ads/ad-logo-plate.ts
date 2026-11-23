/**
 * ENG-2322 — a dark logo on a dark ad end card sits on a white plate, so it can be read.
 *
 * Measured with the burn's own ffmpeg: the caption route does not ship sharp (ENG-2032). The shares are
 * the ones carousels use for the same question (`logoBackingPlate` in carousel-satori-compositor.ts),
 * copied because that module loads sharp.
 */
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

import { inkOn } from '@/lib/ads/ad-caption-look'
import { colorContrastRatio, isBrandHex } from '@/lib/brand/brand-color-overrides'

const execFileAsync = promisify(execFile)

/** WCAG's 3:1 for graphics. Same as `LOGO_PLATE_MIN_CONTRAST`. */
export const LOGO_MIN_CONTRAST = 3
/** Same as `LOGO_PLATE_LOW_INK_SHARE`. */
export const LOGO_INK_SHARE = 0.2
/** A logo that fills this much of its own box is opaque artwork: it carries its own ground. */
const OPAQUE_COVER = 0.98
/** Ink under this against white is near white: the plate would hide it. */
const NEAR_WHITE_CONTRAST = 1.5
/** A badge with no holes and at least this share of near-white ink carries its own light lettering. */
const BADGE_LETTERING_SHARE = 0.02

/** The visible part of the logo, in pixels of the logo at its end card size. */
export type LogoInk = { logoWidth: number; logoHeight: number; x: number; y: number; width: number; height: number }

/**
 * Where the logo's ink is when it needs the plate, else null. `rgba` is the logo at its end card size.
 *
 * Judged on visible pixels (alpha at least 50%), so each part of a two-tone logo counts: the A47
 * wordmark's red "A47" reads on black, its navy "Media" does not. Null when the card is light, when the
 * logo is opaque artwork (or a round badge with its own light lettering), when no more than a fifth of it
 * is dark ink under 3:1 against the card, when more than a fifth of it is near white, and when white would
 * not let more of it reach 3:1 than the card does. Dark ink is ink white stands out on more than black, so
 * a bright colour never counts.
 */
export function logoInkForPlate(rgba: Uint8Array, logoWidth: number, logoHeight: number, groundHex: string): LogoInk | null {
  if (!isBrandHex(groundHex) || inkOn(groundHex) !== '#FFFFFF') return null
  const counts = new Map<number, number>()
  let ink = 0
  // The first and last ink pixel of every row and column.
  const rows = Array.from({ length: logoHeight }, () => ({ from: logoWidth, to: -1 }))
  const columns = Array.from({ length: logoWidth }, () => ({ from: logoHeight, to: -1 }))
  for (let y = 0; y < logoHeight; y += 1) {
    for (let x = 0; x < logoWidth; x += 1) {
      const i = (y * logoWidth + x) * 4
      if (rgba[i + 3]! < 128) continue
      ink += 1
      const colour = (rgba[i]! << 16) | (rgba[i + 1]! << 8) | rgba[i + 2]!
      counts.set(colour, (counts.get(colour) ?? 0) + 1)
      rows[y]!.from = Math.min(rows[y]!.from, x)
      rows[y]!.to = x
      columns[x]!.from = Math.min(columns[x]!.from, y)
      columns[x]!.to = y
    }
  }
  if (ink === 0 || ink >= logoWidth * logoHeight * OPAQUE_COVER) return null
  let dark = 0
  let nearWhite = 0
  let readsOnCard = 0
  let readsOnWhite = 0
  for (const [colour, count] of counts) {
    const hex = `#${colour.toString(16).padStart(6, '0')}`
    const onWhite = colorContrastRatio(hex, '#FFFFFF') ?? 0
    if ((colorContrastRatio(hex, groundHex) ?? 0) >= LOGO_MIN_CONTRAST) readsOnCard += count
    else if (inkOn(hex) === '#FFFFFF') dark += count
    if (onWhite >= LOGO_MIN_CONTRAST) readsOnWhite += count
    if (onWhite < NEAR_WHITE_CONTRAST) nearWhite += count
  }
  if (dark <= ink * LOGO_INK_SHARE || nearWhite > ink * LOGO_INK_SHARE || readsOnWhite <= readsOnCard) return null
  if (nearWhite >= ink * BADGE_LETTERING_SHARE) {
    let outline = 0
    rows.forEach((row, y) => {
      for (let x = row.from; x <= row.to; x += 1) if (y >= columns[x]!.from && y <= columns[x]!.to) outline += 1
    })
    if (ink >= outline * OPAQUE_COVER) return null
  }
  const left = columns.findIndex((column) => column.to >= 0)
  const right = columns.findLastIndex((column) => column.to >= 0)
  const top = rows.findIndex((row) => row.to >= 0)
  const bottom = rows.findLastIndex((row) => row.to >= 0)
  return { logoWidth, logoHeight, x: left, y: top, width: right - left + 1, height: bottom - top + 1 }
}

/** ffmpeg's PAM output (`WIDTH`/`HEIGHT` header, then RGBA), or null when it is anything else. */
function readPam(bytes: unknown): { width: number; height: number; rgba: Buffer } | null {
  if (!Buffer.isBuffer(bytes)) return null
  const end = bytes.indexOf('ENDHDR\n')
  if (end < 0) return null
  const header = bytes.subarray(0, end).toString('latin1')
  const width = Number(/WIDTH (\d+)/.exec(header)?.[1])
  const height = Number(/HEIGHT (\d+)/.exec(header)?.[1])
  const rgba = bytes.subarray(end + 'ENDHDR\n'.length)
  return width > 0 && height > 0 && rgba.length === width * height * 4 ? { width, height, rgba } : null
}

/**
 * The logo's ink when it needs the plate. `fit` is the filter that sizes it on the end card. A logo that
 * cannot be measured is drawn as it is: this never fails the burn.
 */
export async function measureLogoForPlate(binary: string, logoPath: string, fit: string, groundHex: string): Promise<LogoInk | null> {
  try {
    const { stdout } = await execFileAsync(
      binary,
      ['-hide_banner', '-loglevel', 'error', '-i', logoPath, '-vf', `${fit},format=rgba`, '-frames:v', '1', '-c:v', 'pam', '-f', 'image2pipe', 'pipe:1'],
      { timeout: 15_000, maxBuffer: 4 * 1024 * 1024, encoding: 'buffer' },
    )
    const logo = readPam(stdout)
    return logo && logoInkForPlate(logo.rgba, logo.width, logo.height, groundHex)
  } catch (error) {
    console.warn('[ad-captions] logo not measured; drawn without a plate', error instanceof Error ? error.message : error)
    return null
  }
}

const PLATE_PAD = { x: 40, y: 32 } as const
const PLATE_RADIUS = 24

/** The plate as an ASS drawing: a rounded rectangle around the ink of the logo centred in `box`. */
export function logoPlateDrawing(ink: LogoInk, box: { height: number; top: number }, frameWidth: number): string {
  const x0 = Math.round((frameWidth - ink.logoWidth) / 2 + ink.x - PLATE_PAD.x)
  const y0 = Math.round(box.top + (box.height - ink.logoHeight) / 2 + ink.y - PLATE_PAD.y)
  const x1 = x0 + ink.width + PLATE_PAD.x * 2
  const y1 = y0 + ink.height + PLATE_PAD.y * 2
  const r = PLATE_RADIUS
  // Bezier handles a circle's 0.55 of the radius, from each corner.
  const c = Math.round(r * 0.45)
  return [
    `m ${x0 + r} ${y0}`,
    `l ${x1 - r} ${y0}`, `b ${x1 - c} ${y0} ${x1} ${y0 + c} ${x1} ${y0 + r}`,
    `l ${x1} ${y1 - r}`, `b ${x1} ${y1 - c} ${x1 - c} ${y1} ${x1 - r} ${y1}`,
    `l ${x0 + r} ${y1}`, `b ${x0 + c} ${y1} ${x0} ${y1 - c} ${x0} ${y1 - r}`,
    `l ${x0} ${y0 + r}`, `b ${x0} ${y0 + c} ${x0 + c} ${y0} ${x0 + r} ${y0}`,
  ].join(' ')
}
