/**
 * ENG-2322 — a dark logo on a dark ad end card gets a white outline, so it can be read.
 *
 * Andre, 24 Nov: an even outline that follows the logo's own shape, never a box (the ENG-2011 rule).
 * Measured with the burn's own ffmpeg: the caption route does not ship sharp (ENG-2032). The shares are
 * the ones carousels use for the same question (`logoBackingPlate` in carousel-satori-compositor.ts),
 * copied because that module loads sharp.
 */
import { execFile } from 'node:child_process'
import { writeFile } from 'node:fs/promises'
import { promisify } from 'node:util'

import { inkOn, WHITE_INK } from '@/lib/ads/ad-caption-look'
import { colorContrastRatio, isBrandHex } from '@/lib/brand/brand-color-overrides'

const execFileAsync = promisify(execFile)

/** WCAG's 3:1 for graphics. Same as `LOGO_PLATE_MIN_CONTRAST`. */
export const LOGO_MIN_CONTRAST = 3
/** Same as `LOGO_PLATE_LOW_INK_SHARE`. */
export const LOGO_DARK_INK_SHARE = 0.2
/** A logo that fills this much of its own box is opaque artwork: it carries its own ground. */
const OPAQUE_COVER = 0.98
/** Ink under this against white would melt into a white outline. */
const NEAR_WHITE_CONTRAST = 1.5
/** Room for the outline around the logo. Even, so ffmpeg puts it and the logo on the same pixel. */
export const OUTLINE_MARGIN = 16

type Picture = { width: number; height: number; rgba: Uint8Array }

/** 4% of the ink's height: 6 px on a wordmark, 8 px on a tall mark. */
function outlineWidth(inkHeight: number): number {
  return Math.max(6, Math.min(8, Math.round(inkHeight * 0.04)))
}

function isDarkCard(groundHex: string): boolean {
  return isBrandHex(groundHex) && inkOn(groundHex) === WHITE_INK
}

/**
 * The white outline to lay under the logo (`rgba`, at its end card size), or null when it needs none.
 *
 * Judged on visible pixels (alpha at least 50%), so each part of a two-tone logo counts: the A47
 * wordmark's red "A47" reads on black, its navy "Media" does not. Null when the card is light, when the
 * logo is opaque artwork, and when no more than a fifth of it is dark ink under 3:1 against the card.
 * Dark ink is ink white stands out on more than black, so a bright colour never counts.
 *
 * Near-white ink is left bare: it reads on the card and would melt into the outline. So is any ink under
 * 3:1 on white, in a logo more of which reads on the card than on white (silver with a little navy).
 */
export function logoOutline(rgba: Uint8Array, logoWidth: number, logoHeight: number, groundHex: string): Picture | null {
  if (!isDarkCard(groundHex)) return null
  const colourAt = (i: number) => (rgba[i]! << 16) | (rgba[i + 1]! << 8) | rgba[i + 2]!
  const counts = new Map<number, number>()
  let ink = 0
  let top = logoHeight
  let bottom = 0
  for (let i = 0; i + 3 < rgba.length; i += 4) {
    if (rgba[i + 3]! < 128) continue
    ink += 1
    const row = Math.floor(i / 4 / logoWidth)
    top = Math.min(top, row)
    bottom = row
    counts.set(colourAt(i), (counts.get(colourAt(i)) ?? 0) + 1)
  }
  if (ink === 0 || ink >= logoWidth * logoHeight * OPAQUE_COVER) return null
  let dark = 0
  let readsOnCard = 0
  let readsOnWhite = 0
  const onWhite = new Map<number, number>()
  for (const [colour, count] of counts) {
    const hex = `#${colour.toString(16).padStart(6, '0')}`
    onWhite.set(colour, colorContrastRatio(hex, WHITE_INK) ?? 0)
    if ((colorContrastRatio(hex, groundHex) ?? 0) >= LOGO_MIN_CONTRAST) readsOnCard += count
    else if (inkOn(hex) === WHITE_INK) dark += count
    if (onWhite.get(colour)! >= LOGO_MIN_CONTRAST) readsOnWhite += count
  }
  if (dark <= ink * LOGO_DARK_INK_SHARE) return null
  const bareUnder = readsOnWhite > readsOnCard ? NEAR_WHITE_CONTRAST : LOGO_MIN_CONTRAST

  const width = logoWidth + OUTLINE_MARGIN * 2
  const height = logoHeight + OUTLINE_MARGIN * 2
  const cover = new Float32Array(width * height)
  const bare = new Uint8Array(width * height)
  const edges: { at: number; alpha: number }[] = []
  for (let y = 0; y < logoHeight; y += 1) {
    for (let x = 0; x < logoWidth; x += 1) {
      const i = (y * logoWidth + x) * 4
      if (rgba[i + 3]! < 128) continue
      const at = (y + OUTLINE_MARGIN) * width + x + OUTLINE_MARGIN
      if (onWhite.get(colourAt(i))! < bareUnder) bare[at] = 1
      else {
        cover[at] = 1
        edges.push({ at, alpha: rgba[i + 3]! / 255 })
      }
    }
  }
  // A round pen along the edge of the ink. The edge pixel's own alpha keeps it smooth.
  const pen = outlineWidth(bottom - top + 1)
  const dabs: { by: number; far: number }[] = []
  for (let y = -pen - 1; y <= pen + 1; y += 1) {
    for (let x = -pen - 1; x <= pen + 1; x += 1) {
      const far = Math.hypot(x, y)
      if (far < pen + 1) dabs.push({ by: y * width + x, far })
    }
  }
  const neighbours = [-1, 1, -width, width]
  const corners = [-width - 1, -width + 1, width - 1, width + 1]
  const inside = Uint8Array.from(cover)
  for (const { at, alpha } of edges) {
    if (neighbours.every((by) => inside[at + by])) continue
    for (const { by, far } of dabs) cover[at + by] = Math.max(cover[at + by]!, Math.min(1, pen + alpha - far))
  }
  // The outline is soft only where it meets the open card; everything else is solid, so a hole the pen
  // nearly closed is filled and no dark speck is left in it. The outside (the first area found) is open,
  // and so are a large hole and one with bare ink in it.
  const soft = new Uint8Array(width * height)
  const seen = new Uint8Array(width * height)
  for (let start = 0; start < cover.length; start += 1) {
    if (seen[start] || cover[start]! >= 0.5) continue
    const hole = [start]
    seen[start] = 1
    for (let next = 0; next < hole.length; next += 1) {
      for (const by of neighbours) {
        const at = hole[next]! + by
        if (at < 0 || at >= cover.length || seen[at] || cover[at]! >= 0.5) continue
        seen[at] = 1
        hole.push(at)
      }
    }
    if (start > 0 && hole.length <= (pen * 4) ** 2 && !hole.some((at) => bare[at])) continue
    for (const at of hole) for (const by of [0, ...neighbours, ...corners]) soft[at + by] = 1
  }
  const outline = new Uint8Array(width * height * 4).fill(255)
  cover.forEach((share, at) => { outline[at * 4 + 3] = soft[at] ? Math.round(share * 255) : 255 })
  return { width, height, rgba: outline }
}

/** ffmpeg's PAM picture: a text header, then RGBA. Null when it is anything else. */
function readPam(bytes: unknown): Picture | null {
  if (!Buffer.isBuffer(bytes)) return null
  const end = bytes.indexOf('ENDHDR\n')
  if (end < 0) return null
  const header = bytes.subarray(0, end).toString('latin1')
  const width = Number(/WIDTH (\d+)/.exec(header)?.[1])
  const height = Number(/HEIGHT (\d+)/.exec(header)?.[1])
  const rgba = bytes.subarray(end + 'ENDHDR\n'.length)
  return width > 0 && height > 0 && rgba.length === width * height * 4 ? { width, height, rgba } : null
}

function pam({ width, height, rgba }: Picture): Buffer {
  return Buffer.concat([Buffer.from(`P7\nWIDTH ${width}\nHEIGHT ${height}\nDEPTH 4\nMAXVAL 255\nTUPLTYPE RGB_ALPHA\nENDHDR\n`), rgba])
}

/**
 * Scaled premultiplied, so a soft edge keeps the ink's colour and not that of the empty pixels beside it.
 * A large logo is shrunk to four times the end card's logo box first: premultiplying it at full size would
 * hold a second copy of it in memory.
 */
export function cleanEdgeScale(fit: string): string {
  return `scale=w='min(iw,1760)':h='min(ih,800)':force_original_aspect_ratio=decrease,format=gbrap,premultiply=inplace=1,${fit},unpremultiply=inplace=1,format=rgba`
}

/**
 * Write the logo's outline to `outlinePath` when it needs one. `fit` is the filter that sizes the logo on
 * the end card. False when it needs none, or could not be measured: the logo is then drawn as it is, so
 * this never fails the burn.
 */
export async function writeLogoOutline(binary: string, logoPath: string, fit: string, groundHex: string, outlinePath: string): Promise<boolean> {
  // A JPEG has no transparency: it is always opaque artwork.
  if (!isDarkCard(groundHex) || logoPath.endsWith('.jpg')) return false
  try {
    const { stdout } = await execFileAsync(
      binary,
      ['-hide_banner', '-loglevel', 'error', '-i', logoPath, '-vf', cleanEdgeScale(fit), '-frames:v', '1', '-c:v', 'pam', '-f', 'image2pipe', 'pipe:1'],
      { timeout: 15_000, maxBuffer: 4 * 1024 * 1024, encoding: 'buffer' },
    )
    const logo = readPam(stdout)
    const outline = logo && logoOutline(logo.rgba, logo.width, logo.height, groundHex)
    if (!outline) return false
    await writeFile(outlinePath, pam(outline))
    return true
  } catch (error) {
    console.warn('[ad-captions] logo not measured; drawn without an outline', error instanceof Error ? error.message : error)
    return false
  }
}
