import sharp, { type OverlayOptions } from 'sharp'

import {
  SLIDE_LAYER_BACKING,
  SLIDE_LAYER_BACKING_PAD,
  SLIDE_LAYER_BACKING_RADIUS,
  SLIDE_LAYER_OLD_AREA_PAD,
  SLIDE_LAYER_SHADOW,
  SLIDE_LAYER_TONE_FACTOR,
  slideLayerScale,
  type SlideBox,
  type SlideLayerEdit,
} from './slide-layer-edits'

interface Canvas { width: number; height: number }
interface Rect { left: number; top: number; width: number; height: number }

export interface ComposeSlideLayerEditsInput {
  /** The painted slide as it was split (its exact pixels are kept wherever nothing changed). */
  original: Buffer
  /** The split's word-free base: it fills where a moved or hidden layer used to be. */
  base: Buffer
  /**
   * Every layer of the split except the base: its see-through picture and where it sat on the original slide. The
   * unchanged ones are drawn back where a moved layer's old place is filled, so a part that overlapped it is kept.
   */
  layers: Map<string, { png: Buffer; box: SlideBox; zIndex: number }>
  /** Only edits that change something (`checkSlideLayerEdits`). */
  edits: SlideLayerEdit[]
  canvas: Canvas
}

function toRect(box: SlideBox, canvas: Canvas, pad = 0): Rect {
  const left = Math.max(0, Math.floor(box.x * canvas.width) - pad)
  const top = Math.max(0, Math.floor(box.y * canvas.height) - pad)
  const right = Math.min(canvas.width, Math.ceil((box.x + box.width) * canvas.width) + pad)
  const bottom = Math.min(canvas.height, Math.ceil((box.y + box.height) * canvas.height) + pad)
  return { left, top, width: Math.max(1, right - left), height: Math.max(1, bottom - top) }
}

/** A full-slide transparent picture with `png` placed at (left, top); parts off the slide are cut away. */
async function onCanvas(png: Buffer, left: number, top: number, canvas: Canvas): Promise<Buffer> {
  const meta = await sharp(png).metadata()
  const width = meta.width ?? 0
  const height = meta.height ?? 0
  const cropLeft = Math.max(0, -left)
  const cropTop = Math.max(0, -top)
  const visibleWidth = Math.min(width - cropLeft, canvas.width - Math.max(0, left))
  const visibleHeight = Math.min(height - cropTop, canvas.height - Math.max(0, top))
  const empty = sharp({ create: { width: canvas.width, height: canvas.height, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
  if (visibleWidth <= 0 || visibleHeight <= 0) return empty.png().toBuffer()
  const piece = await sharp(png).extract({ left: cropLeft, top: cropTop, width: visibleWidth, height: visibleHeight }).png().toBuffer()
  return empty.composite([{ input: piece, left: Math.max(0, left), top: Math.max(0, top) }]).png().toBuffer()
}

/** The layer at its new size, brightened/darkened or recoloured through its own see-through shape. */
async function styledLayer(png: Buffer, edit: SlideLayerEdit, rect: Rect): Promise<Buffer> {
  let layer = await sharp(png).ensureAlpha().resize(rect.width, rect.height, { fit: 'fill' }).png().toBuffer()
  if (edit.color) {
    const r = parseInt(edit.color.slice(1, 3), 16)
    const g = parseInt(edit.color.slice(3, 5), 16)
    const b = parseInt(edit.color.slice(5, 7), 16)
    layer = await sharp({ create: { width: rect.width, height: rect.height, channels: 4, background: { r, g, b, alpha: 1 } } })
      .composite([{ input: layer, blend: 'dest-in' }])
      .png()
      .toBuffer()
  }
  const factor = SLIDE_LAYER_TONE_FACTOR[edit.tone]
  if (factor !== 1) {
    layer = await sharp(layer).linear([factor, factor, factor, 1], [0, 0, 0, 0]).png().toBuffer()
  }
  return layer
}

async function shadowFor(layer: Buffer, rect: Rect, canvas: Canvas): Promise<Buffer> {
  const scale = slideLayerScale(canvas.width)
  // sharp composites after its other operations, so the shape is cut first and faded in a second pass.
  const shape = await sharp({ create: { width: rect.width, height: rect.height, channels: 4, background: { ...SLIDE_LAYER_SHADOW.color, alpha: 1 } } })
    .composite([{ input: layer, blend: 'dest-in' }])
    .png()
    .toBuffer()
  const silhouette = await sharp(shape).linear([1, 1, 1, SLIDE_LAYER_SHADOW.alpha], [0, 0, 0, 0]).png().toBuffer()
  const placed = await onCanvas(silhouette, rect.left, rect.top + Math.round(SLIDE_LAYER_SHADOW.offsetY * scale), canvas)
  return sharp(placed).blur(Math.max(0.3, (SLIDE_LAYER_SHADOW.blurPx * scale) / 2)).png().toBuffer()
}

function backingFor(edit: SlideLayerEdit, rect: Rect, canvas: Canvas): OverlayOptions | null {
  if (edit.backing === 'none') return null
  const scale = slideLayerScale(canvas.width)
  const pad = Math.round(SLIDE_LAYER_BACKING_PAD * scale)
  const radius = Math.round(SLIDE_LAYER_BACKING_RADIUS * scale)
  const left = Math.max(0, rect.left - pad)
  const top = Math.max(0, rect.top - pad)
  const width = Math.min(canvas.width, rect.left + rect.width + pad) - left
  const height = Math.min(canvas.height, rect.top + rect.height + pad) - top
  const { r, g, b, a } = SLIDE_LAYER_BACKING[edit.backing]
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="${width}" height="${height}" rx="${radius}" ry="${radius}" fill="rgb(${r},${g},${b})" fill-opacity="${a}"/></svg>`
  return { input: Buffer.from(svg), left, top }
}

/**
 * The edited slide. PURE apart from image maths.
 *
 * 1. The original painted slide, untouched.
 * 2. Where each changed layer used to be: filled from the word-free base, with the UNCHANGED layers that overlapped
 *    that place drawn back over it in their own order (a hidden logo stops here).
 * 3. In the layers' own order: the backing, the shadow, then the layer at its new place, size and colour.
 *
 * Pixels outside the changed layers' old and new areas (and their shadows and backings) stay identical.
 */
export async function composeSlideLayerEdits(input: ComposeSlideLayerEditsInput): Promise<Buffer> {
  const { canvas } = input
  const original = await sharp(input.original).ensureAlpha().resize(canvas.width, canvas.height, { fit: 'fill' }).png().toBuffer()
  if (input.edits.length === 0) return sharp(original).png().toBuffer()
  const base = await sharp(input.base).ensureAlpha().resize(canvas.width, canvas.height, { fit: 'fill' }).png().toBuffer()

  const edits = input.edits
    .filter((edit) => input.layers.has(edit.layerId))
    .sort((left, right) => input.layers.get(left.layerId)!.zIndex - input.layers.get(right.layerId)!.zIndex)

  const changedIds = new Set(edits.map((edit) => edit.layerId))
  const unchanged = [...input.layers.entries()]
    .filter(([id]) => !changedIds.has(id))
    .sort(([, left], [, right]) => left.zIndex - right.zIndex)
  const overlays: OverlayOptions[] = []
  for (const edit of edits) {
    const old = toRect(input.layers.get(edit.layerId)!.box, canvas, Math.round(SLIDE_LAYER_OLD_AREA_PAD * slideLayerScale(canvas.width)))
    const patchCanvas = { width: old.width, height: old.height }
    const keep: OverlayOptions[] = []
    for (const [, layer] of unchanged) {
      const at = toRect(layer.box, canvas)
      const overlaps = at.left < old.left + old.width && old.left < at.left + at.width && at.top < old.top + old.height && old.top < at.top + at.height
      if (!overlaps) continue
      const sized = await sharp(layer.png).ensureAlpha().resize(at.width, at.height, { fit: 'fill' }).png().toBuffer()
      keep.push({ input: await onCanvas(sized, at.left - old.left, at.top - old.top, patchCanvas), left: 0, top: 0 })
    }
    const patch = await sharp(base).extract(old).png().toBuffer()
    overlays.push({ input: keep.length > 0 ? await sharp(patch).composite(keep).png().toBuffer() : patch, left: old.left, top: old.top })
  }
  for (const edit of edits) {
    if (edit.hidden) continue
    const rect = toRect(edit.box, canvas)
    const layer = await styledLayer(input.layers.get(edit.layerId)!.png, edit, rect)
    const backing = backingFor(edit, rect, canvas)
    if (backing) overlays.push(backing)
    if (edit.shadow) overlays.push({ input: await shadowFor(layer, rect, canvas), left: 0, top: 0 })
    overlays.push({ input: layer, left: rect.left, top: rect.top })
  }
  return sharp(original).composite(overlays).png().toBuffer()
}
