/**
 * ENG-2204 — the static 400 and 700 faces of A47's catalogue fonts, read from disk.
 *
 * The catalogue (`system_font_catalog`) stores most families as variable files. Satori cannot read a
 * variable file's `fvar` table, and libass draws one at its default weight (Thin for several
 * families). `scripts/build-catalog-static-fonts.py` cuts a static 400 and 700 of each family into
 * `public/fonts/catalog-static/`, named as the family. The font finder draws its sheets with them;
 * the carousel compositor and the ad caption burner use them for a font the brand chose.
 *
 * Server only. A route that reads these needs `./public/fonts/catalog-static/**` in
 * `outputFileTracingIncludes` (next.config). A missing file is `null`, never a throw: the caller
 * falls back to its stand-in face and records it.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'

export const CATALOG_STATIC_DIR = path.join(process.cwd(), 'public', 'fonts', 'catalog-static')

type Manifest = Record<string, { family: string; category: string; weights: number[]; widthRatio?: Record<string, number> }>

let manifest: Manifest | null | undefined
const faces = new Map<string, Buffer | null>()

function readManifest(): Manifest | null {
  if (manifest !== undefined) return manifest
  try {
    manifest = JSON.parse(readFileSync(path.join(CATALOG_STATIC_DIR, 'manifest.json'), 'utf8')) as Manifest
  } catch (error) {
    console.warn('[catalog-static-face] manifest not readable', error instanceof Error ? error.message : 'unknown')
    manifest = null
  }
  return manifest
}

const sameFamily = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

/** The family's static face nearest `weight` (400 or 700), or null when it has none on disk. */
export function catalogStaticFace(family: string, weight: number): { bytes: Buffer; weight: 400 | 700 } | null {
  const list = readManifest()
  if (!list) return null
  const entry = Object.entries(list).find(([, value]) => sameFamily(value.family, family))
  if (!entry || entry[1].weights.length === 0) return null
  const [key, { weights }] = entry
  const nearest = weights.reduce((best, w) => (Math.abs(w - weight) < Math.abs(best - weight) ? w : best)) as 400 | 700
  const cacheKey = `${key}-${nearest}`
  if (!faces.has(cacheKey)) {
    try {
      faces.set(cacheKey, readFileSync(path.join(CATALOG_STATIC_DIR, `${cacheKey}.ttf`)))
    } catch (error) {
      console.warn('[catalog-static-face] face not readable', cacheKey, error instanceof Error ? error.message : 'unknown')
      faces.set(cacheKey, null)
    }
  }
  const bytes = faces.get(cacheKey)
  return bytes ? { bytes, weight: nearest } : null
}

/**
 * How much wider the family's static face sets than Montserrat at the nearest weight (1.09 for Libre
 * Baskerville, 0.67 for Bebas Neue). The compositor measures lines with Montserrat's advances and
 * scales by this. 1 when unknown.
 */
export function catalogWidthRatio(family: string, weight: number): number {
  const entry = Object.values(readManifest() ?? {}).find((value) => sameFamily(value.family, family))
  const ratios = entry?.widthRatio
  if (!ratios) return 1
  const keys = Object.keys(ratios).map(Number).filter((w) => Number.isFinite(w))
  if (keys.length === 0) return 1
  const nearest = keys.reduce((best, w) => (Math.abs(w - weight) < Math.abs(best - weight) ? w : best))
  const ratio = ratios[String(nearest)]
  return typeof ratio === 'number' && ratio > 0.3 && ratio < 3 ? ratio : 1
}

export function __resetCatalogStaticFacesForTests(): void {
  manifest = undefined
  faces.clear()
}
