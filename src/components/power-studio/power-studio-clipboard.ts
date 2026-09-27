/**
 * In-memory copy/paste for Power Studio cubes (selected nodes + edges between them).
 */

import type { Edge } from '@xyflow/react'
import type { PowerNodeData, PowerNodeKind } from './power-studio-graph'

export type ClipboardNode = {
  /** Temporary key used only inside the clipboard payload */
  key: string
  type: PowerNodeKind
  position: { x: number; y: number }
  data: PowerNodeData
}

export type ClipboardEdge = {
  sourceKey: string
  targetKey: string
  sourceHandle: string | null
  targetHandle: string | null
}

export type PowerStudioClipboard = {
  nodes: ClipboardNode[]
  edges: ClipboardEdge[]
}

const PASTE_OFFSET = 48

function cloneData(data: PowerNodeData): PowerNodeData {
  return {
    ...data,
    options: { ...data.options },
    // Fresh run state on paste — keep preview/text so the duplicate is useful.
    status: data.status === 'running' ? 'idle' : data.status,
  }
}

/** Snapshot selected nodes and wires that stay entirely inside the selection. */
export function buildClipboard(
  nodes: Array<{ id: string; type?: string; position: { x: number; y: number }; data: PowerNodeData; selected?: boolean }>,
  edges: Edge[],
  selectedIds: Iterable<string>,
): PowerStudioClipboard | null {
  const selected = new Set(selectedIds)
  if (selected.size === 0) return null

  const picked = nodes.filter(node => selected.has(node.id))
  if (picked.length === 0) return null

  const nodesOut: ClipboardNode[] = picked.map(node => ({
    key: node.id,
    type: (node.type as PowerNodeKind) || node.data.kind,
    position: { ...node.position },
    data: cloneData(node.data),
  }))

  const edgesOut: ClipboardEdge[] = []
  for (const edge of edges) {
    if (!selected.has(edge.source) || !selected.has(edge.target)) continue
    edgesOut.push({
      sourceKey: edge.source,
      targetKey: edge.target,
      sourceHandle: edge.sourceHandle ?? null,
      targetHandle: edge.targetHandle ?? null,
    })
  }

  return { nodes: nodesOut, edges: edgesOut }
}

export function materializeClipboard(
  clipboard: PowerStudioClipboard,
  existingIds: Iterable<string>,
  nextId: (kind: PowerNodeKind, taken: Set<string>) => string,
  offset: { x: number; y: number } = { x: PASTE_OFFSET, y: PASTE_OFFSET },
): {
  nodes: Array<{ id: string; type: PowerNodeKind; position: { x: number; y: number }; data: PowerNodeData; selected: boolean }>
  edges: Edge[]
} {
  const taken = new Set(existingIds)
  const keyToId = new Map<string, string>()

  const nodes = clipboard.nodes.map(item => {
    const id = nextId(item.type, taken)
    taken.add(id)
    keyToId.set(item.key, id)
    return {
      id,
      type: item.type,
      position: { x: item.position.x + offset.x, y: item.position.y + offset.y },
      data: cloneData(item.data),
      selected: true,
    }
  })

  const edges: Edge[] = []
  for (const edge of clipboard.edges) {
    const source = keyToId.get(edge.sourceKey)
    const target = keyToId.get(edge.targetKey)
    if (!source || !target) continue
    edges.push({
      id: `e-${source}-${target}-${edge.targetHandle ?? 'in'}`,
      source,
      target,
      sourceHandle: edge.sourceHandle,
      targetHandle: edge.targetHandle,
    })
  }

  return { nodes, edges }
}

export { PASTE_OFFSET }
