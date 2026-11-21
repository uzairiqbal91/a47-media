import { z } from 'zod'

/**
 * ENG-2237 — the on-slide editor for a painted carousel slide.
 *
 * A painted slide is split into layers once (Seedream layer decomposition, the same split the Canva export uses). The
 * painter's own lettering and our stamped logo come back as see-through layers; staff move, resize, brighten/darken
 * or recolour them, add a shadow or a backing, and hide the logo. The saved slide starts from the ORIGINAL painted
 * pixels: only the layers someone changed are redrawn, so everything else keeps its exact pixels.
 *
 * Client-safe (no sharp): the editor's preview and the server's compose read the same numbers from here, so what
 * staff see is what is saved.
 */

export const SLIDE_LAYER_EDITS_KEY = 'slide_layer_edits'
export const SLIDE_LAYERS_RENDERER = 'slide_layers'
export const SLIDE_LAYERS_REASON_CODE = 'slide_layers_edit'

/** A box on the slide, as fractions of its width and height. */
export interface SlideBox {
  x: number
  y: number
  width: number
  height: number
}

export type SlideLayerTone = 'original' | 'brighter' | 'darker'
export type SlideLayerBacking = 'none' | 'dark' | 'light' | 'soft'

/** Brightness multipliers: CSS `brightness()` and sharp `linear()` are the same multiply. */
export const SLIDE_LAYER_TONE_FACTOR: Record<SlideLayerTone, number> = { original: 1, brighter: 1.3, darker: 0.7 }

/** A shadow that follows the letters: CSS `drop-shadow(0 Ypx Bpx rgba(0,0,0,A))` ↔ sharp blur sigma = B / 2. */
export const SLIDE_LAYER_SHADOW = { offsetY: 4, blurPx: 12, alpha: 0.75, color: { r: 0, g: 0, b: 0 } } as const

/** A rectangle behind the words, padded around the layer's box. Sizes are at a 1080 px wide slide. */
export const SLIDE_LAYER_BACKING: Record<Exclude<SlideLayerBacking, 'none'>, { r: number; g: number; b: number; a: number }> = {
  dark: { r: 0, g: 0, b: 0, a: 0.62 },
  light: { r: 255, g: 255, b: 255, a: 0.8 },
  soft: { r: 0, g: 0, b: 0, a: 0.35 },
}
/** Solid colours staff can paint the lettering in, besides the slide's own highlight colour. */
export const SLIDE_LAYER_WORD_COLORS = {
  white: { r: 255, g: 255, b: 255 },
  black: { r: 17, g: 17, b: 17 },
} as const

export function rgbHex(color: { r: number; g: number; b: number }): string {
  return `#${[color.r, color.g, color.b].map((channel) => Math.round(channel).toString(16).padStart(2, '0')).join('')}`
}

export const SLIDE_LAYER_BACKING_PAD = 24
export const SLIDE_LAYER_BACKING_RADIUS = 12
/** Pixels around a moved layer's old box also filled from the word-free base, so no letter edge is left behind. */
export const SLIDE_LAYER_OLD_AREA_PAD = 3

/** Pixel sizes above are for a 1080 px wide slide; scale them to the slide being edited. */
export function slideLayerScale(canvasWidth: number): number {
  return canvasWidth / 1080
}

const HEX = /^#[0-9a-f]{6}$/i
const unit = z.number().finite().min(0).max(1)

export const slideBoxSchema = z.object({
  x: unit,
  y: unit,
  // A thin caption from the split can be under 1% of the slide: its own box must always be accepted.
  width: z.number().finite().min(0.001).max(1),
  height: z.number().finite().min(0.001).max(1),
}).refine((box) => box.x + box.width <= 1.0005 && box.y + box.height <= 1.0005, { message: 'The box must stay on the slide' })

export const slideLayerEditSchema = z.object({
  layerId: z.string().uuid(),
  box: slideBoxSchema,
  tone: z.enum(['original', 'brighter', 'darker']).default('original'),
  color: z.string().regex(HEX).nullable().default(null),
  shadow: z.boolean().default(false),
  backing: z.enum(['none', 'dark', 'light', 'soft']).default('none'),
  hidden: z.boolean().default(false),
})
export type SlideLayerEdit = z.infer<typeof slideLayerEditSchema>

export const slideLayerEditsSchema = z.array(slideLayerEditSchema).max(24)

/** What a split layer is to the editor. Only `text` and `logo` can be changed; anything uncertain is `locked`. */
export type SlideLayerRole = 'base' | 'text' | 'logo' | 'locked'

export interface SplitLayerDescriptor {
  id: string
  kind: 'base' | 'layer'
  zIndex: number
  name: string | null
  description: string | null
  /** The split's `bounding_box_normalized` (0–1000); absent on the base. */
  boxPermille: number[] | null
}

export interface ClassifiedSlideLayer {
  id: string
  role: SlideLayerRole
  zIndex: number
  name: string
  /** Where the layer sits on the slide (fractions). The base covers the whole slide. */
  box: SlideBox
}

const TEXT_WORDS = /\b(text|texts|headline|headlines|title|heading|subheading|subtitle|body|label|caption|copy|tagline|quote|wording|words|paragraph)\b/i
// Not lettering even when named after the words it sits by ("Headline divider line", "Body underline").
const NOT_LETTERING_WORDS = /\b(photo|photograph|portrait|picture|image|background|scene|illustration|person|people|man|woman|building|product|sign|line|lines|divider|rule|underline|decoration|decorative|shape|chart|icon|graphic|arrow|frame|border|logo)\b/i

export function permilleBox(box: number[] | null | undefined): SlideBox | null {
  if (!box || box.length !== 4 || box.some((value) => !Number.isFinite(value))) return null
  const [left, top, right, bottom] = box.map((value) => Math.min(1000, Math.max(0, value)) / 1000)
  if (right - left <= 0 || bottom - top <= 0) return null
  return { x: left, y: top, width: right - left, height: bottom - top }
}

function overlapArea(a: SlideBox, b: SlideBox): number {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
  return width > 0 && height > 0 ? width * height : 0
}

/**
 * Which split layers staff may change. PURE.
 *
 * - Our logo is the layer that covers most of the slide's stamped logo box (`logo_stamp.box`). A logo that belongs to
 *   the picture (a sign on a building) stays locked.
 * - Lettering is a layer the split NAMES as text (its description only when it has no name), not named as a picture,
 *   line or decoration, and smaller than half the slide. The split's names are free text, so anything else stays locked.
 */
export function classifySlideLayers(layers: SplitLayerDescriptor[], logoBox: SlideBox | null): ClassifiedSlideLayer[] {
  const located = layers.flatMap((layer) => {
    const box = layer.kind === 'base' ? { x: 0, y: 0, width: 1, height: 1 } : permilleBox(layer.boxPermille)
    return box ? [{ layer, box }] : []
  })
  let logoId: string | null = null
  if (logoBox && logoBox.width > 0 && logoBox.height > 0) {
    let best = 0
    for (const { layer, box } of located) {
      if (layer.kind === 'base') continue
      const shared = overlapArea(box, logoBox)
      // Most of our logo is in it, and it is not much bigger than the logo (not a photo that happens to hold it).
      const covers = shared / (logoBox.width * logoBox.height)
      const tight = shared / (box.width * box.height)
      if (covers >= 0.5 && tight >= 0.35 && covers > best) {
        best = covers
        logoId = layer.id
      }
    }
  }
  return located.map(({ layer, box }) => {
    const name = (layer.name ?? '').trim()
    const role: SlideLayerRole = layer.kind === 'base'
      ? 'base'
      : layer.id === logoId
        ? 'logo'
        // The name says what the layer IS; the split's descriptions mention the words near a decoration too.
        // Review — an unnamed layer is judged by its description on both sides, never only on the "is text" side.
        : TEXT_WORDS.test(name || (layer.description ?? '')) && !NOT_LETTERING_WORDS.test(name || (layer.description ?? '')) && box.width * box.height < 0.5
          ? 'text'
          : 'locked'
    return { id: layer.id, role, zIndex: layer.zIndex, name: name || (role === 'logo' ? 'Logo' : `Layer ${layer.zIndex}`), box }
  })
}

const SAME = 0.002

/** True when an edit leaves its layer exactly as painted. PURE. */
export function slideLayerEditIsIdentity(edit: SlideLayerEdit, original: SlideBox): boolean {
  return Math.abs(edit.box.x - original.x) < SAME
    && Math.abs(edit.box.y - original.y) < SAME
    && Math.abs(edit.box.width - original.width) < SAME
    && Math.abs(edit.box.height - original.height) < SAME
    && edit.tone === 'original'
    && edit.color === null
    && !edit.shadow
    && edit.backing === 'none'
    && !edit.hidden
}

/**
 * Checks staff edits against the slide's layers: only text and logo layers, each once, and only the logo hides.
 * Returns the edits that change something, or an error to show. PURE.
 */
export function checkSlideLayerEdits(
  edits: SlideLayerEdit[],
  layers: ClassifiedSlideLayer[],
): { ok: true; changed: SlideLayerEdit[] } | { ok: false; error: string } {
  const byId = new Map(layers.map((layer) => [layer.id, layer]))
  const seen = new Set<string>()
  const changed: SlideLayerEdit[] = []
  for (const edit of edits) {
    const layer = byId.get(edit.layerId)
    if (!layer || (layer.role !== 'text' && layer.role !== 'logo')) return { ok: false, error: 'That part of the slide cannot be changed here.' }
    if (seen.has(edit.layerId)) return { ok: false, error: 'Each part of the slide can be changed once per save.' }
    seen.add(edit.layerId)
    if (edit.hidden && layer.role !== 'logo') return { ok: false, error: 'Only the logo can be hidden.' }
    if (!slideLayerEditIsIdentity(edit, layer.box)) changed.push(edit)
  }
  return { ok: true, changed }
}

/** What a saved on-slide edit records on its version, per edited slide (by position). */
export interface SlideLayerEditRecord {
  /** The painted slide the edits were made on, and the split of it: reopening edits again from these. */
  original_url: string
  decomposition_id: string
  /** The slide picture this record produced; a later change to the slide makes the record stale. */
  result_url: string
  /** Where our logo was stamped on the original (the slide's own `logo_stamp` is cleared once it is edited). */
  logo_box: SlideBox | null
  edits: SlideLayerEdit[]
  saved_at: string
}

/**
 * The review record of a version with one slide edited on the slide. Its source's hold reasons are KEPT (an on-slide
 * edit moves pixels; it clears no doubt about the words, people or photos), with the edit's own code added. PURE.
 */
export function slideLayersQaSnapshot(
  sourceQa: Record<string, unknown> | null | undefined,
  imageUrls: string[],
  slideIndex: number,
): Record<string, unknown> {
  const before = Array.isArray(sourceQa?.reasonCodes) ? sourceQa!.reasonCodes.filter((code): code is string => typeof code === 'string') : []
  return {
    ...(sourceQa ?? {}),
    version: 1,
    status: 'needs_review',
    renderedCount: imageUrls.filter(Boolean).length,
    expectedCount: imageUrls.length,
    reasonCodes: Array.from(new Set([...before, SLIDE_LAYERS_REASON_CODE, 'human_review_required'])),
    safeSummary: `Slide ${slideIndex + 1} was adjusted on the slide (words or logo moved, resized or recoloured). Check it before approving.`,
  }
}

/** The record for slide `position`, only while that slide still shows the picture it produced. PURE. */
export function readSlideLayerEditRecord(
  renderMetadata: Record<string, unknown> | null | undefined,
  position: number,
  currentUrl: string | null | undefined,
): SlideLayerEditRecord | null {
  const all = renderMetadata?.[SLIDE_LAYER_EDITS_KEY]
  if (!all || typeof all !== 'object' || Array.isArray(all)) return null
  const raw = (all as Record<string, unknown>)[String(position)] as Partial<SlideLayerEditRecord> | undefined
  if (!raw || typeof raw !== 'object') return null
  if (typeof raw.original_url !== 'string' || typeof raw.decomposition_id !== 'string' || typeof raw.result_url !== 'string') return null
  if (!currentUrl || raw.result_url !== currentUrl) return null
  const edits = slideLayerEditsSchema.safeParse(raw.edits)
  const logoBox = slideBoxSchema.safeParse(raw.logo_box)
  return {
    original_url: raw.original_url,
    decomposition_id: raw.decomposition_id,
    result_url: raw.result_url,
    logo_box: logoBox.success ? logoBox.data : null,
    edits: edits.success ? edits.data : [],
    saved_at: typeof raw.saved_at === 'string' ? raw.saved_at : '',
  }
}
