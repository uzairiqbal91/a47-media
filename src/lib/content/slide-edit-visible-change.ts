import sharp from 'sharp'

import { seedreamEditAreas, type SeedreamEditSelection } from '@/lib/content/carousel-seedream-edit'
import { safeFetch } from '@/lib/net/safe-fetch'

/**
 * ENG-2133 — did a slide edit visibly change anything where it was asked?
 *
 * An edit could come back looking exactly like the source and the card still said "Slide 2 changed".
 * This compares the source and the result, both shrunk to a small greyscale grid, inside the marked
 * region only. A cheap pixel check, no OCR: it can only say "nothing changed here", never what did.
 */

/** Grid width the two pictures are shrunk to; the height follows the canvas. */
const DIFF_WIDTH = 256
/** A grid pixel counts as changed when its grey level moved by more than this (of 255): re-encoding noise stays under it. */
const PIXEL_DELTA = 24
/**
 * "No visible change" = fewer changed pixels than 0.5% of the region AND fewer than 16 in all.
 * The share decides for a small marked region (a point's box is ~670 grid pixels, so about 3);
 * the count decides for a whole-picture edit, where 0.5% would hide a changed date or word.
 */
const MAX_CHANGED_SHARE = 0.005
const MAX_CHANGED_PIXELS = 16
/** A tapped point is checked in a box this share of the canvas wide and tall, centred on it. */
const POINT_BOX = 0.1
const SOURCE_TIMEOUT_MS = 30_000
const SOURCE_MAX_BYTES = 30 * 1024 * 1024

export interface SlideEditVisibleChange {
  /** Share (0–1) of the checked region's grid pixels that changed. */
  changed_ratio: number
  unchanged: boolean
}

type Rect = { x1: number; y1: number; x2: number; y2: number }

/** The checked regions in 0–1000 coordinates: each marked area, a point widened to a box. PURE. */
function checkedRegions(selection: SeedreamEditSelection): Rect[] {
  const areas = seedreamEditAreas(selection)
  if (areas.length === 0) return [{ x1: 0, y1: 0, x2: 1000, y2: 1000 }]
  const half = (POINT_BOX * 1000) / 2
  return areas.map((area) => (area.type === 'point'
    ? { x1: area.x - half, y1: area.y - half, x2: area.x + half, y2: area.y + half }
    : { x1: area.x1, y1: area.y1, x2: area.x2, y2: area.y2 }))
}

async function greyGrid(image: Buffer, width: number, height: number): Promise<Buffer> {
  const grid = await sharp(image).resize(width, height, { fit: 'fill' }).flatten({ background: '#ffffff' })
    .greyscale().raw().toBuffer()
  if (grid.length !== width * height) throw new Error('unexpected grid size')
  return grid
}

/** Compare two pictures inside the edit's region. Throws when either cannot be read. */
export async function measureVisibleChange(params: {
  source: Buffer
  result: Buffer
  selection: SeedreamEditSelection
  canvas: { width: number; height: number }
}): Promise<SlideEditVisibleChange> {
  const width = DIFF_WIDTH
  const height = Math.max(1, Math.round((DIFF_WIDTH * params.canvas.height) / params.canvas.width))
  const [before, after] = await Promise.all([greyGrid(params.source, width, height), greyGrid(params.result, width, height)])
  const regions = checkedRegions(params.selection)
  let region = 0
  let changed = 0
  for (let row = 0; row < height; row += 1) {
    const y = ((row + 0.5) / height) * 1000
    for (let col = 0; col < width; col += 1) {
      const x = ((col + 0.5) / width) * 1000
      if (!regions.some((rect) => x >= rect.x1 && x <= rect.x2 && y >= rect.y1 && y <= rect.y2)) continue
      region += 1
      const index = row * width + col
      if (Math.abs(before[index] - after[index]) > PIXEL_DELTA) changed += 1
    }
  }
  if (region === 0) throw new Error('the marked region is empty')
  return {
    changed_ratio: Math.round((changed / region) * 10_000) / 10_000,
    unchanged: changed < Math.min(region * MAX_CHANGED_SHARE, MAX_CHANGED_PIXELS),
  }
}

/**
 * The check for a finished edit, or null when it could not be made (the source is gone or unreadable).
 * Never throws: an edit is never failed by this check.
 */
export async function slideEditVisibleChange(params: {
  sourceUrl: string | null | undefined
  result: Buffer
  selection: SeedreamEditSelection
  canvas: { width: number; height: number }
}): Promise<SlideEditVisibleChange | null> {
  if (!params.sourceUrl) return null
  try {
    const response = await safeFetch(params.sourceUrl, { signal: AbortSignal.timeout(SOURCE_TIMEOUT_MS) })
    if (!response.ok) throw new Error(`source download failed (${response.status})`)
    const source = Buffer.from(await response.arrayBuffer())
    if (source.byteLength === 0 || source.byteLength > SOURCE_MAX_BYTES) throw new Error('source has an invalid size')
    return await measureVisibleChange({ source, result: params.result, selection: params.selection, canvas: params.canvas })
  } catch (error) {
    console.warn('[slide-edit] visible-change check skipped:', error instanceof Error ? error.message : error)
    return null
  }
}
