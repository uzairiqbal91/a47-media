/**
 * Keep blocks from sitting on top of each other.
 *
 * Template and starter positions are fixed numbers, but a block's height depends on what's in it
 * (an uploaded photo, a finished take). Once React Flow has measured the blocks, any block that
 * overlaps one above it moves down until there's a gap. X never changes, so wires keep reading
 * left to right.
 */

export type LayoutBox = {
  id: string
  position: { x: number; y: number }
  measured?: { width?: number; height?: number }
}

export const BLOCK_GAP = 32

/** New positions for the blocks that had to move, or null when nothing overlaps (or sizes are unknown). */
export function resolveBlockOverlaps(
  nodes: LayoutBox[],
  gap = BLOCK_GAP,
): Map<string, { x: number; y: number }> | null {
  const boxes = nodes.map(node => ({
    id: node.id,
    x: node.position.x,
    y: node.position.y,
    w: node.measured?.width ?? 0,
    h: node.measured?.height ?? 0,
  }))
  if (boxes.length < 2 || boxes.some(box => box.w <= 0 || box.h <= 0)) return null

  boxes.sort((a, b) => a.y - b.y || a.x - b.x)
  const moved = new Set<string>()
  for (let i = 1; i < boxes.length; i++) {
    const box = boxes[i]
    let changed = true
    while (changed) {
      changed = false
      for (let j = 0; j < i; j++) {
        const above = boxes[j]
        const overlapX = above.x < box.x + box.w && box.x < above.x + above.w
        const overlapY = above.y < box.y + box.h && box.y < above.y + above.h
        if (overlapX && overlapY) {
          box.y = above.y + above.h + gap
          moved.add(box.id)
          changed = true
        }
      }
    }
  }
  if (moved.size === 0) return null
  const next = new Map<string, { x: number; y: number }>()
  for (const box of boxes) if (moved.has(box.id)) next.set(box.id, { x: box.x, y: box.y })
  return next
}
