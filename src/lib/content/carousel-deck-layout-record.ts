/**
 * ENG-2229 — a deck-layout version's saved record (`render_metadata.deck_layout`): its one headline and body size
 * and each slide's editable layers. No renderer imports, so the editable export and the browser can read it.
 */
import { editableCarouselManifestSchema, type EditableCarouselManifest } from '@/lib/content/editable-carousel-manifest'

/**
 * 3: every slide in its own style-set template, inside slides one size, the cover its own (Andre, 21 Nov). 1 and 2 (the
 * fixed bottom stack tried on staging) are read, never written; a partial redo of one asks for a full render.
 */
export const DECK_LAYOUT_VERSION = 3
const READABLE_VERSIONS: ReadonlySet<unknown> = new Set([1, 2, 3])

/** One slide of a deck-layout version, as saved in `render_metadata.deck_layout.slides`. */
export interface DeckLayoutSlideRecord {
  position: number
  /** The cropped picture alone, no fade and no words: what a redraw starts from. Absent: the brand colour. */
  picture_url?: string
  manifest: EditableCarouselManifest
}

/** `render_metadata.deck_layout`: this version was set by the deck layout, at these sizes. */
export interface DeckLayoutRecord {
  version: 1 | 2 | typeof DECK_LAYOUT_VERSION
  /** The inside slides' sizes (versions 1–2: every slide's). */
  headline_px: number
  body_px: number
  /** Version 3: the cover's own sizes, when the deck has a cover. */
  cover_headline_px?: number
  cover_body_px?: number
  slides: DeckLayoutSlideRecord[]
}

/** The saved deck layout of a version's `render_metadata`, or null for any other version. PURE. */
export function readDeckLayoutRecord(renderMetadata: unknown): DeckLayoutRecord | null {
  const record = renderMetadata && typeof renderMetadata === 'object' && !Array.isArray(renderMetadata)
    ? (renderMetadata as Record<string, unknown>).deck_layout
    : undefined
  if (!record || typeof record !== 'object' || Array.isArray(record)) return null
  const raw = record as Record<string, unknown>
  if (!READABLE_VERSIONS.has(raw.version) || typeof raw.headline_px !== 'number' || typeof raw.body_px !== 'number') return null
  const slides = (Array.isArray(raw.slides) ? raw.slides : []).flatMap((entry): DeckLayoutSlideRecord[] => {
    const row = entry as { position?: unknown; picture_url?: unknown; manifest?: unknown } | null
    if (!row || typeof row.position !== 'number') return []
    const manifest = editableCarouselManifestSchema.safeParse(row.manifest)
    if (!manifest.success) return []
    return [{ position: row.position, ...(typeof row.picture_url === 'string' ? { picture_url: row.picture_url } : {}), manifest: manifest.data }]
  })
  return {
    version: raw.version as DeckLayoutRecord['version'],
    headline_px: raw.headline_px,
    body_px: raw.body_px,
    ...(typeof raw.cover_headline_px === 'number' ? { cover_headline_px: raw.cover_headline_px } : {}),
    ...(typeof raw.cover_body_px === 'number' ? { cover_body_px: raw.cover_body_px } : {}),
    slides,
  }
}

/** The saved layers of one slide of a deck-layout version (the editable export reads these). PURE. */
export function deckLayoutManifestFor(renderMetadata: unknown, position: number): EditableCarouselManifest | null {
  return readDeckLayoutRecord(renderMetadata)?.slides.find((slide) => slide.position === position)?.manifest ?? null
}

/**
 * A version's `deck_layout` without one slide's saved layers, for an edit that changed that slide's pixels (its
 * layers would put the old words back). Empty for a version with no deck layout. PURE.
 */
export function withoutDeckLayoutSlide(renderMetadata: unknown, position: number): { deck_layout?: DeckLayoutRecord } {
  const record = readDeckLayoutRecord(renderMetadata)
  return record ? { deck_layout: { ...record, slides: record.slides.filter((slide) => slide.position !== position) } } : {}
}
