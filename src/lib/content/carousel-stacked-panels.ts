import type { NormalizedBox } from '@/lib/content/carousel-photo-window-geometry'
import { PHOTO_SPACE_MIN_SIDE_SHARE } from '@/lib/content/carousel-photo-spots'

/**
 * ENG-1893 (staging 982f1842, 5 Nov) — a reference slide that STACKS several photos full-width, one
 * above the other (an Instagram post of three podcast stills with a caption line on each), is read by
 * the analysis as ONE media box, so it got one photo spot and one photo, and the other two panels were
 * painted. Andre (5 Nov): each panel is its own photo spot, so each takes its own real photo.
 *
 * Read from the reference's PIXELS (no paid call), once per render with the spot's other pixel
 * readings (`withPixelReadPhotoSpots`): a horizontal seam is a row where the picture changes sharply
 * across most of the width (two different photos meet), or a thin uniform line (a divider). The cut is
 * made only when every panel is a photograph (textured, no flat panel or text card) and big enough to
 * show a photo (`PHOTO_SPACE_MIN_SIDE_SHARE`), with 2–4 panels of comparable height. Anything less is
 * no split: the box stays one spot, as before. A single photo with a strong horizon CAN read as two
 * panels; the photo test (both sides textured) and the outlier test keep that rare.
 */

/** A decoded reference: raw sRGB pixels (`decodeReferenceForReading`). */
export type StackedPanelImage = { data: Buffer | Uint8Array; width: number; height: number; channels: number }

/** The media box must span (nearly) the whole slide width to be read as stacked panels. */
export const STACKED_PANEL_MIN_BOX_WIDTH = 0.9
export const MAX_STACKED_PANELS = 4
/** The grid the reading works on: columns across the box, and about this many rows down it. */
const GRID_COLUMNS = 96
const GRID_TARGET_ROWS = 320
/** A seam's change (mean |ΔRGB| / 3 across the width, two grid rows apart) is at least this … */
const SEAM_MIN_DELTA = 24
/** … at least this many times the box's median change … */
const SEAM_GLOBAL_RATIO = 4
/** … at least this many times the change in the rows just around it (a sharp cut, not a gradient) … */
const SEAM_LOCAL_RATIO = 3
/** … and changes by more than {@link COVER_DELTA} in at least this share of the columns (most of the width). */
const SEAM_MIN_COVERAGE = 0.6
const COVER_DELTA = 16
/** A divider line: a run of uniform rows at most this share of the slide's height, textured both sides. */
const DIVIDER_MAX_SHARE = 0.03
const FLAT_ROW_TEXTURE = 1.5
/** A panel is a photograph when its rows are textured on average and no one tone covers half of it. */
const PHOTO_MIN_TEXTURE = 2
const PHOTO_MAX_MODAL_SHARE = 0.5
/** The tallest panel at most this many times the shortest: stacked panels are of comparable size. */
const MAX_PANEL_HEIGHT_RATIO = 2.5

const round = (value: number) => Math.round(value * 1000) / 1000

function median(values: number[]): number {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)]
}

type Separator = { top: number; bottom: number; strength: number }

/**
 * The panels of a full-width media box that stacks photos, top to bottom, in slide shares; null when
 * the box is one photo (or anything the reading cannot call stacked photos). PURE.
 */
export function stackedPhotoPanels(image: StackedPanelImage, box: NormalizedBox): NormalizedBox[] | null {
  const { width: W, height: H, channels } = image
  const minPanel = PHOTO_SPACE_MIN_SIDE_SHARE
  if (channels < 3 || W < 2 || H < 2) return null
  if (box.width < STACKED_PANEL_MIN_BOX_WIDTH || box.height < 2 * minPanel) return null
  const px0 = Math.max(0, Math.round(box.x * W))
  const px1 = Math.min(W, Math.round((box.x + box.width) * W))
  const py0 = Math.max(0, Math.round(box.y * H))
  const py1 = Math.min(H, Math.round((box.y + box.height) * H))
  const columns = Math.min(GRID_COLUMNS, px1 - px0)
  const factor = Math.max(1, Math.floor((py1 - py0) / GRID_TARGET_ROWS))
  const rows = Math.floor((py1 - py0) / factor)
  if (columns < 8 || rows < 24) return null

  // Each grid cell's mean R, G and B.
  const cells = new Float32Array(rows * columns * 3)
  const columnWidth = (px1 - px0) / columns
  const step = Math.max(1, Math.floor(columnWidth / 4))
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < columns; c++) {
      const xs = Math.floor(px0 + c * columnWidth)
      const xe = Math.max(xs + 1, Math.floor(px0 + (c + 1) * columnWidth))
      let sr = 0, sg = 0, sb = 0, n = 0
      for (let y = py0 + r * factor; y < py0 + (r + 1) * factor; y++) {
        for (let x = xs; x < xe; x += step) {
          const q = (y * W + x) * channels
          sr += image.data[q]; sg += image.data[q + 1]; sb += image.data[q + 2]; n++
        }
      }
      const at = (r * columns + c) * 3
      cells[at] = sr / n; cells[at + 1] = sg / n; cells[at + 2] = sb / n
    }
  }
  const delta = (r1: number, c1: number, r2: number, c2: number) => {
    const a = (r1 * columns + c1) * 3, b = (r2 * columns + c2) * 3
    return (Math.abs(cells[a] - cells[b]) + Math.abs(cells[a + 1] - cells[b + 1]) + Math.abs(cells[a + 2] - cells[b + 2])) / 3
  }

  // Per row: the change two rows apart (robust to a seam mid-cell), how much of the width changed,
  // and the row's own texture across.
  const change = new Float32Array(rows)
  const coverage = new Float32Array(rows)
  const texture = new Float32Array(rows)
  for (let r = 0; r < rows; r++) {
    let across = 0
    for (let c = 1; c < columns; c++) across += delta(r, c, r, c - 1)
    texture[r] = across / (columns - 1)
    if (r === 0 || r === rows - 1) continue
    let sum = 0, covered = 0
    for (let c = 0; c < columns; c++) {
      const d = delta(r + 1, c, r - 1, c)
      sum += d
      if (d > COVER_DELTA) covered++
    }
    change[r] = sum / columns
    coverage[r] = covered / columns
  }
  const inner = Array.from(change.slice(1, rows - 1))
  const typical = median(inner)
  const rowY = (r: number) => (py0 + r * factor) / H

  const separators: Separator[] = []
  // Hard cuts: a strong, sharp, full-width change, the strongest of its neighbourhood.
  for (let r = 2; r < rows - 2; r++) {
    const value = change[r]
    if (value < SEAM_MIN_DELTA || value < SEAM_GLOBAL_RATIO * typical || coverage[r] < SEAM_MIN_COVERAGE) continue
    let isPeak = true
    for (let k = Math.max(1, r - 3); k <= Math.min(rows - 2, r + 3); k++) {
      if (change[k] > value || (change[k] === value && k < r)) { isPeak = false; break }
    }
    if (!isPeak) continue
    const around: number[] = []
    for (let k = 4; k <= 16; k++) {
      if (r - k >= 1) around.push(change[r - k])
      if (r + k <= rows - 2) around.push(change[r + k])
    }
    if (value < SEAM_LOCAL_RATIO * Math.max(1, median(around))) continue
    const y = rowY(r + 0.5)
    separators.push({ top: y, bottom: y, strength: value })
  }
  // Divider lines: a thin run of uniform rows with texture on both sides.
  const dividerRows = Math.max(1, Math.floor((DIVIDER_MAX_SHARE * H) / factor))
  for (let r = 1; r < rows - 1; r++) {
    if (texture[r] >= FLAT_ROW_TEXTURE || texture[r - 1] < FLAT_ROW_TEXTURE) continue
    let end = r
    while (end + 1 < rows - 1 && texture[end + 1] < FLAT_ROW_TEXTURE) end++
    const length = end - r + 1
    if (length <= dividerRows && texture[r - 1] >= PHOTO_MIN_TEXTURE && texture[end + 1] >= PHOTO_MIN_TEXTURE) {
      const top = rowY(r), bottom = rowY(end + 1)
      // A hard cut at either edge of the line is this divider.
      const near = (separator: Separator) => separator.bottom >= top - 4 * factor / H && separator.top <= bottom + 4 * factor / H
      for (let i = separators.length - 1; i >= 0; i--) if (near(separators[i])) separators.splice(i, 1)
      separators.push({ top, bottom, strength: Number.POSITIVE_INFINITY })
    }
    r = end
  }
  if (separators.length === 0) return null
  separators.sort((a, b) => a.top - b.top)

  const boxTop = box.y
  const boxBottom = box.y + box.height
  const panelsOf = (list: Separator[]) => list.reduce<Array<{ top: number; bottom: number }>>((panels, separator, index) => {
    panels[index] = { top: panels[index].top, bottom: separator.top }
    panels.push({ top: separator.bottom, bottom: boxBottom })
    return panels
  }, [{ top: boxTop, bottom: boxBottom }])
  // A panel too small to show a photo is merged into its neighbour across its weaker seam.
  let kept = [...separators]
  for (;;) {
    const panels = panelsOf(kept)
    const small = panels.findIndex((panel) => panel.bottom - panel.top < minPanel)
    if (small < 0 || kept.length === 0) break
    const above = small > 0 ? small - 1 : -1
    const below = small < kept.length ? small : -1
    const drop = above < 0 ? below : below < 0 ? above : kept[above].strength <= kept[below].strength ? above : below
    kept = kept.filter((_, index) => index !== drop)
  }
  const panels = panelsOf(kept)
  if (panels.length < 2 || panels.length > MAX_STACKED_PANELS) return null
  if (panels.some((panel) => panel.bottom - panel.top < minPanel)) return null
  const heights = panels.map((panel) => panel.bottom - panel.top)
  if (Math.max(...heights) > MAX_PANEL_HEIGHT_RATIO * Math.min(...heights)) return null

  // Every panel must be a photograph: textured rows, and no one tone over half of it.
  const rowOf = (y: number) => Math.min(rows - 1, Math.max(0, Math.floor((y * H - py0) / factor)))
  for (const panel of panels) {
    const from = rowOf(panel.top), to = rowOf(panel.bottom)
    if (to - from < 2) return null
    let tex = 0
    const tones = new Map<number, number>()
    let count = 0
    for (let r = from; r < to; r++) {
      tex += texture[r]
      for (let c = 0; c < columns; c++) {
        const at = (r * columns + c) * 3
        const tone = Math.floor((cells[at] + cells[at + 1] + cells[at + 2]) / 12)
        tones.set(tone, (tones.get(tone) ?? 0) + 1)
        count++
      }
    }
    const modal = Math.max(...tones.values()) / count
    if (tex / (to - from) < PHOTO_MIN_TEXTURE || modal > PHOTO_MAX_MODAL_SHARE) return null
  }
  return panels.map((panel) => ({ x: box.x, width: box.width, y: round(panel.top), height: round(panel.bottom - panel.top) }))
}
