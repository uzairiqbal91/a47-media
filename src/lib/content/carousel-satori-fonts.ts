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
import { FRAUNCES_700_GZIP_B64 } from './fonts/fraunces-data'
import { FRAUNCES_SERIF_FACE } from './carousel-font-registry'
import { catalogStaticFace, catalogWidthRatio } from '@/lib/brand/catalog-static-face'
import type { CarouselFontProvenance } from './carousel-render-contract'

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
    // ENG-535 — the house serif, as a STATIC instance. ONE weight: the surfaces that ask for a
    // serif (the carousel heading slot, the 70/30 reel headline) all set it bold, and every
    // embedded face is a permanent cost in each function that imports the overlay module.
    { name: FRAUNCES_SERIF_FACE.family, data: decode(FRAUNCES_700_GZIP_B64), weight: 700 },
  ])
  displayFacesRegistered = true
}

/**
 * Family category → registered face. condensed → Bebas, heavy → Saira, serif → Fraunces;
 * sans/mono → Montserrat.
 *
 * `Newsreader-Variable.ttf` is still satori-unparseable (fvar) and must NEVER join the shared
 * overlay cache. The serif slot fell back to Montserrat for exactly that reason — "until a static
 * instance ships". ENG-535 shipped one, so serif is now a real serif on this path too, and the
 * carousels that ask for it stop silently getting a sans.
 */
export function carouselFamilyFor(category: string | undefined): string {
  ensureCarouselDisplayFonts()
  if (category === 'condensed_sans') return BEBAS
  if (category === 'heavy_sans') return SAIRA
  if (category === 'serif') return FRAUNCES_SERIF_FACE.family
  return OVERLAY_FONT_FAMILY
}

export type UploadedHeadingFontResult =
  | { status: 'used'; name: string }
  | { status: 'unusable' }
  | { status: 'absent' }

/**
 * Register a workspace-uploaded heading face carried on the theme as a data URL.
 * Bundled/catalog faces (including Newsreader-Variable) and variable uploads are skipped —
 * they must not join overlay-text-layer's process-wide cache. Bad TTF/OTF payloads return
 * `unusable` so the caller can report the fallback.
 */
export function registerUploadedHeadingFont(
  dataUrl: string | undefined,
  resolvedName: string | undefined,
  options?: {
    variable?: boolean
    source?: 'workspace_upload' | 'system_catalog' | 'bundled'
  },
): UploadedHeadingFontResult {
  if (!dataUrl || !resolvedName) return { status: 'absent' }
  if (options?.source && options.source !== 'workspace_upload') return { status: 'absent' }
  if (options?.variable) return { status: 'unusable' }
  if (hasOverlayFont(resolvedName)) return { status: 'used', name: resolvedName }
  const match = /^data:font\/(?:ttf|otf|truetype|opentype)(?:;[^,]*)?;base64,(.+)$/i.exec(dataUrl)
  if (!match) return { status: 'unusable' }
  try {
    const bytes = Buffer.from(match[1], 'base64')
    if (bytes.length < 12) return { status: 'unusable' }
    registerOverlayFonts([
      { name: resolvedName, data: toArrayBuffer(bytes), weight: 400 },
      { name: resolvedName, data: toArrayBuffer(bytes), weight: 700 },
    ])
    return { status: 'used', name: resolvedName }
  } catch {
    return { status: 'unusable' }
  }
}

export type CatalogFaceResult =
  /** `widthRatio`: how much wider the face sets than Montserrat, at 400 and 700 (the layout scales by it). */
  | { status: 'used'; name: string; widthRatio: { 400: number; 700: number } }
  | { status: 'unusable' }
  | { status: 'absent' }

/**
 * ENG-2204 — a catalogue font the brand CHOSE for a role (Bodoni Moda, Work Sans…), registered from
 * its static 400/700 faces (`catalog-static-face.ts`). Before this, only uploads were drawn here and
 * a chosen catalogue font showed as the category stand-in (Montserrat or Fraunces).
 *
 * `absent`: no chosen catalogue font for the role (a stand-in, an upload, or a bundled face).
 * `unusable`: chosen, but its static faces are not on disk; the caller falls back and records it.
 * The registered name is internal ("Bodoni Moda-A47-Catalog"): the overlay cache is process-wide and
 * keyed by name, so it must never equal a family a client could upload.
 */
export function registerChosenCatalogFont(provenance: CarouselFontProvenance | undefined): CatalogFaceResult {
  if (!provenance || provenance.source !== 'system_catalog' || provenance.chosen !== true) return { status: 'absent' }
  const name = `${provenance.family}-A47-Catalog`
  const widthRatio = { 400: catalogWidthRatio(provenance.family, 400), 700: catalogWidthRatio(provenance.family, 700) }
  if (hasOverlayFont(name)) return { status: 'used', name, widthRatio }
  const regular = catalogStaticFace(provenance.family, 400)
  const bold = catalogStaticFace(provenance.family, 700)
  if (!regular && !bold) return { status: 'unusable' }
  registerOverlayFonts([
    { name, data: toArrayBuffer((regular ?? bold)!.bytes), weight: 400 },
    { name, data: toArrayBuffer((bold ?? regular)!.bytes), weight: 700 },
  ])
  return { status: 'used', name, widthRatio }
}

/** ENG-2204 — the width scale for a face at a weight (the overlay registers 400 and 700; 600+ is 700). */
export function catalogWidthScale(face: CatalogFaceResult, weight: number): number {
  return face.status === 'used' ? (weight >= 600 ? face.widthRatio[700] : face.widthRatio[400]) : 1
}
