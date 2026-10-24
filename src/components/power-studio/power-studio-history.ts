/**
 * Canvas undo/redo (ENG-1494). History holds whole boards, but only the layout counts:
 * which blocks exist, where they sit, and how they are wired. Block settings, prompt text,
 * runs, and takes are never rolled back.
 */

import type { Edge } from '@xyflow/react'
import type { PowerNodeData, PowerStudioNode } from './power-studio-graph'

export type CanvasSnapshot = { nodes: PowerStudioNode[]; edges: Edge[] }

export const HISTORY_LIMIT = 50

/** Changes when a block is added, removed, or moved, or a wire changes. Selection and data do not count. */
export function layoutKey(nodes: PowerStudioNode[], edges: Edge[]): string {
  const blocks = nodes.map(node => `${node.id}@${Math.round(node.position.x)},${Math.round(node.position.y)}`)
  const wires = edges.map(edge => `${edge.source}.${edge.sourceHandle ?? ''}>${edge.target}.${edge.targetHandle ?? ''}`)
  return `${blocks.join('|')}#${wires.join('|')}`
}

function takeIds(data: PowerNodeData): string[] {
  return [
    ...(data.generationId ? [data.generationId] : []),
    ...(data.outputVersions ?? []).map(version => version.generationId),
    ...(data.outputRuns ?? []).flatMap(run => run.versions.map(version => version.generationId)),
  ]
}

/**
 * Paid work that only this block shows: a run in flight, or a take no block in `target` holds.
 * A pasted copy of a finished block shares the original's takes, so undoing the paste may remove it.
 */
export function holdsPaidWork(data: PowerNodeData, target: CanvasSnapshot): boolean {
  if (data.status === 'running' || (data.pendingGenerationIds?.length ?? 0) > 0) return true
  const kept = new Set(target.nodes.flatMap(node => takeIds(node.data)))
  return takeIds(data).some(id => !kept.has(id))
}

/**
 * Put the board back to `target`'s layout. Blocks still on the board keep their current data;
 * a block that comes back brings the data it had when it left. A block holding paid work stays,
 * wires and all, even when `target` predates it.
 */
export function restoreLayout(target: CanvasSnapshot, current: CanvasSnapshot): CanvasSnapshot {
  const currentById = new Map(current.nodes.map(node => [node.id, node]))
  const targetIds = new Set(target.nodes.map(node => node.id))
  const restored = target.nodes.map(node => {
    const live = currentById.get(node.id)
    return live ? { ...live, position: node.position } : { ...node, selected: false }
  })
  const kept = current.nodes.filter(node => !targetIds.has(node.id) && holdsPaidWork(node.data, target))
  const keptIds = new Set(kept.map(node => node.id))
  const nodes = [...restored, ...kept]
  const ids = new Set(nodes.map(node => node.id))
  const edges = [
    ...target.edges.filter(edge => ids.has(edge.source) && ids.has(edge.target)),
    ...current.edges.filter(
      edge =>
        (keptIds.has(edge.source) || keptIds.has(edge.target)) && ids.has(edge.source) && ids.has(edge.target),
    ),
  ]
  return { nodes, edges }
}
