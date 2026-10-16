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

/** Dragged blocks snap to this step, and new blocks land on it too. */
export const GRID_STEP = 20

/** Size used for a block React Flow has not measured yet. */
export const UNMEASURED_BLOCK = { width: 288, height: 330 }

const ceilToGrid = (value: number) => Math.ceil(value / GRID_STEP) * GRID_STEP
const roundToGrid = (value: number) => Math.round(value / GRID_STEP) * GRID_STEP

/**
 * Where a new block of `size` can go: the wanted spot on the grid, moved down past any block it
 * would cover or sit too close under. X never changes, so wires keep reading left to right.
 */
export function findOpenSpot(
  others: LayoutBox[],
  wanted: { x: number; y: number },
  size: { width: number; height: number } = UNMEASURED_BLOCK,
  gap = BLOCK_GAP,
): { x: number; y: number } {
  const boxes = others.map(node => ({
    x: node.position.x,
    y: node.position.y,
    w: node.measured?.width ?? UNMEASURED_BLOCK.width,
    h: node.measured?.height ?? UNMEASURED_BLOCK.height,
  }))
  const x = roundToGrid(wanted.x)
  let y = roundToGrid(wanted.y)
  // Each move puts y below a block for good, so this ends after at most one pass per block.
  let moved = true
  while (moved) {
    moved = false
    for (const box of boxes) {
      const overlapX = box.x < x + size.width && x < box.x + box.w
      const overlapY = box.y < y + size.height + gap && y < box.y + box.h + gap
      if (overlapX && overlapY) {
        y = ceilToGrid(box.y + box.h + gap)
        moved = true
      }
    }
  }
  return { x, y }
}

/** Space between a block and a new block added beside it: room for the wire to read. */
export const BESIDE_GAP = 80

/**
 * Where a block added from the sidebar should start: to the right of the selected block, level with
 * its top. `findOpenSpot` then moves it down if something is already there.
 */
export function spotBeside(node: LayoutBox, gap = BESIDE_GAP): { x: number; y: number } {
  const width = node.measured?.width ?? UNMEASURED_BLOCK.width
  return { x: ceilToGrid(node.position.x + width + gap), y: roundToGrid(node.position.y) }
}

/** Columns tried to the right before a new block is allowed to slide far down. */
const NEAR_COLUMNS = 4

/**
 * The open spot nearest to `wanted`: tries `wanted`'s column and a few columns to the right, and
 * keeps whichever needs the least move down. A busy column no longer sends the block to the bottom.
 */
export function findSpotNear(
  others: LayoutBox[],
  wanted: { x: number; y: number },
  size: { width: number; height: number } = UNMEASURED_BLOCK,
  columnStep = size.width + BESIDE_GAP,
): { x: number; y: number } {
  const top = roundToGrid(wanted.y)
  let best = findOpenSpot(others, wanted, size)
  // Moving one column right counts as half a column of moving down, so a near column wins a far drop.
  let bestCost = best.y - top
  for (let column = 1; column < NEAR_COLUMNS && bestCost > 0; column++) {
    const spot = findOpenSpot(others, { x: wanted.x + column * columnStep, y: wanted.y }, size)
    const cost = spot.y - top + column * columnStep * 0.5
    if (cost < bestCost) {
      best = spot
      bestCost = cost
    }
  }
  return best
}

/**
 * Once React Flow has measured newly added blocks, move any that turned out taller than guessed
 * and now cover another block. Returns the moves and the ids that are now settled.
 */
export function settleNewBlocks(
  nodes: LayoutBox[],
  pending: ReadonlySet<string>,
): { moves: Map<string, { x: number; y: number }>; settled: string[] } {
  const moves = new Map<string, { x: number; y: number }>()
  const settled: string[] = []
  for (const node of nodes) {
    if (!pending.has(node.id)) continue
    const width = node.measured?.width
    const height = node.measured?.height
    if (!width || !height) continue
    settled.push(node.id)
    const others = nodes.filter(other => other.id !== node.id && !pending.has(other.id))
    const spot = findOpenSpot(others, node.position, { width, height })
    if (spot.x !== node.position.x || spot.y !== node.position.y) moves.set(node.id, spot)
  }
  return { moves, settled }
}
