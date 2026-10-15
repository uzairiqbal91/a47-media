/**
 * Alignment guides while dragging a block: when its left, right or centre (or top, bottom or middle)
 * comes close to another block's, the block snaps onto that line and the line is drawn.
 *
 * Positions arrive already on the 20px grid, so the snap distance is half a grid step: every line
 * is then reachable from the nearest grid point.
 */

export type GuideBox = { x: number; y: number; w: number; h: number }

export type Guide = {
  axis: 'x' | 'y'
  /** Canvas coordinate of the line (x for a vertical line, y for a horizontal one). */
  at: number
  /** Where the line starts and ends along the other axis, covering both blocks. */
  from: number
  to: number
  label: string
}

export const GUIDE_SNAP_DISTANCE = 10
/** How far a line runs past the two blocks it joins. */
const GUIDE_OVERHANG = 16

type Line = { name: string; value: number }

function xLines(box: GuideBox): Line[] {
  return [
    { name: 'left', value: box.x },
    { name: 'centre', value: box.x + box.w / 2 },
    { name: 'right', value: box.x + box.w },
  ]
}

function yLines(box: GuideBox): Line[] {
  return [
    { name: 'top', value: box.y },
    { name: 'middle', value: box.y + box.h / 2 },
    { name: 'bottom', value: box.y + box.h },
  ]
}

type Match = { delta: number; at: number; other: GuideBox; label: string }

function closest(moving: Line[], others: GuideBox[], linesOf: (box: GuideBox) => Line[], distance: number): Match | null {
  let best: Match | null = null
  for (const other of others) {
    for (const mine of moving) {
      for (const theirs of linesOf(other)) {
        const delta = theirs.value - mine.value
        if (Math.abs(delta) > distance) continue
        if (best && Math.abs(delta) >= Math.abs(best.delta)) continue
        const label = mine.name === theirs.name ? mine.name : `${mine.name} to ${theirs.name}`
        best = { delta, at: theirs.value, other, label }
      }
    }
  }
  return best
}

/** The moving block's snapped position and the (at most two) guides to draw. */
export function alignToGuides(
  moving: GuideBox,
  others: GuideBox[],
  distance = GUIDE_SNAP_DISTANCE,
): { x: number; y: number; guides: Guide[] } {
  const matchX = closest(xLines(moving), others, xLines, distance)
  const matchY = closest(yLines(moving), others, yLines, distance)
  const x = moving.x + (matchX?.delta ?? 0)
  const y = moving.y + (matchY?.delta ?? 0)
  const guides: Guide[] = []
  if (matchX) {
    const o = matchX.other
    guides.push({
      axis: 'x',
      at: matchX.at,
      from: Math.min(y, o.y) - GUIDE_OVERHANG,
      to: Math.max(y + moving.h, o.y + o.h) + GUIDE_OVERHANG,
      label: matchX.label,
    })
  }
  if (matchY) {
    const o = matchY.other
    guides.push({
      axis: 'y',
      at: matchY.at,
      from: Math.min(x, o.x) - GUIDE_OVERHANG,
      to: Math.max(x + moving.w, o.x + o.w) + GUIDE_OVERHANG,
      label: matchY.label,
    })
  }
  return { x, y, guides }
}
