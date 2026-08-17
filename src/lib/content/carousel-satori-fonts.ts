/**
 * Brand typography for the satori carousel compositor (plan 2026-08-17-001, U2).
 *
 * Maps archetype/slot family CATEGORIES to embedded display faces (the same TTFs the old HTML
 * renderer loaded via @font-face, now gzip-b64 modules — environment-independent, no fs/public
 * reads), and registers workspace-UPLOADED faces (theme.headingFontDataUrl, TTF/OTF only —
 * magic-byte enforced at upload) into overlay-text-layer's single shared font cache.
 * Resolution is honest: a face that is not registered falls back to Montserrat and the caller
 * RECORDS it — never a silent substitution.
 */
import { gunzipSync } from 'node:zlib'
import {
  hasOverlayFont,
  OVERLAY_FONT_FAMILY,
  registerOverlayFonts,
} from '@/lib/content/overlay-text-layer'
import {
  BEBAS_400_GZIP_B64,
  SAIRA_700_GZIP_B64,
  SAIRA_800_GZIP_B64,
} from './fonts/carousel-display-fonts-data'

const BEBAS = 'Bebas Neue'
const SAIRA = 'Saira SemiCondensed'

function toArrayBuffer(b: Buffer): ArrayBuffer {
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer
}

let displayFacesRegistered = false

/** Decode + register the embedded display faces once per process (lazy — ~500KB gunzip). */
export function ensureCarouselDisplayFonts(): void {
  if (displayFacesRegistered) return
  const decode = (b64: string) => toArrayBuffer(gunzipSync(Buffer.from(b64, 'base64')))
  registerOverlayFonts([
    // Bebas ships one weight; register the same bytes at 700 so bold headings resolve locally.
    { name: BEBAS, data: decode(BEBAS_400_GZIP_B64), weight: 400 },
    { name: BEBAS, data: decode(BEBAS_400_GZIP_B64), weight: 700 },
    { name: SAIRA, data: decode(SAIRA_700_GZIP_B64), weight: 400 },
    { name: SAIRA, data: decode(SAIRA_800_GZIP_B64), weight: 700 },
  ])
  displayFacesRegistered = true
}

/**
 * Family category → registered face, mirroring the old @font-face mapping
 * (`carousel-font-registry`): condensed → Bebas, heavy → Saira, serif → Newsreader,
 * sans/monospace → Montserrat (no embedded mono; Montserrat is the honest default).
 */
export function carouselFamilyFor(category: string | undefined): string {
  ensureCarouselDisplayFonts()
  if (category === 'condensed_sans') return BEBAS
  if (category === 'heavy_sans') return SAIRA
  // serif: Newsreader-Variable is satori-unparseable (fvar) — Montserrat until a static instance ships.
  return OVERLAY_FONT_FAMILY
}

/**
 * Register a workspace-uploaded heading face carried on the theme as a data URL.
 * Returns the usable family name, or null (bad payload / not TTF-OTF base64) — the caller
 * falls back to the category face and REPORTS `uploaded_font_unusable`.
 */
export function registerUploadedHeadingFont(
  dataUrl: string | undefined,
  resolvedName: string | undefined,
): string | null {
  if (!dataUrl || !resolvedName) return null
  if (hasOverlayFont(resolvedName)) return resolvedName
  const match = /^data:font\/(?:ttf|otf|truetype|opentype)(?:;[^,]*)?;base64,(.+)$/i.exec(dataUrl)
  if (!match) return null
  try {
    const bytes = Buffer.from(match[1], 'base64')
    if (bytes.length < 12) return null
    registerOverlayFonts([
      { name: resolvedName, data: toArrayBuffer(bytes), weight: 400 },
      { name: resolvedName, data: toArrayBuffer(bytes), weight: 700 },
    ])
    return resolvedName
  } catch {
    return null
  }
}
