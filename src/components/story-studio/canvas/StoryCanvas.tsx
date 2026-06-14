'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ReactFlow, ReactFlowProvider, Background, BackgroundVariant, Controls,
  applyNodeChanges, type NodeChange, type Connection, type IsValidConnection, type Edge,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { storyNodeTypes } from './StoryNodes'
import { StoryCanvasProvider, type StoryCanvasContextValue } from './StoryCanvasContext'
import type { StoryNode, StoryEdge, CanvasPositions } from '@/lib/story-studio/canvas-types'
import { nodeKey } from '@/lib/story-studio/canvas-types'

// Thin controlled ReactFlow wrapper (written fresh — not lifted from the ai-flow
// FlowCanvas, which is wired to executable pipeline nodes). Structural nodes are
// derived upstream (build-graph); we keep position changes local via
// applyNodeChanges so a graph rebuild doesn't clobber an in-flight drag.
// onlyRenderVisibleElements pairs with lazy/poster video for the 20-shot case.

interface Props {
  nodes: StoryNode[]
  edges: StoryEdge[]
  ctx: StoryCanvasContextValue
  /** drag reference→shot to assign; delete the edge to detach */
  onAddLink?: (referenceId: string, shotId: string) => void
  onRemoveLink?: (referenceId: string, shotId: string) => void
  /** drag-stop → persist the full position map */
  onPositionsChange?: (positions: CanvasPositions) => void
  /** node selected (click) → open inspector; pane click → null (close) */
  onSelectNode?: (node: StoryNode | null) => void
}

// node-id ↔ underlying entity id helpers (keys are `reference:<id>` / `shot:<id>`)
const stripRef = (id: string) => (id.startsWith(nodeKey.reference('')) ? id.slice(nodeKey.reference('').length) : null)
const stripShot = (id: string) => (id.startsWith(nodeKey.shot('')) ? id.slice(nodeKey.shot('').length) : null)

export function StoryCanvas({ nodes, edges, ctx, onAddLink, onRemoveLink, onPositionsChange, onSelectNode }: Props) {
  // local copy so xyflow can own positions/selection; re-seeded when the
  // structural node set changes (positions overlaid from saved map on build).
  const [localNodes, setLocalNodes] = useReactFlowNodes(nodes)

  const onNodesChange = (changes: NodeChange<StoryNode>[]) =>
    setLocalNodes(prev => applyNodeChanges(changes, prev))

  // On drag-stop, serialize the COMPLETE current position map (every node) and
  // hand it up to persist — single-flight upstream avoids clobbering.
  const onNodeDragStop = useCallback(() => {
    setLocalNodes(prev => {
      const map: CanvasPositions = {}
      for (const n of prev) map[n.id] = { x: Math.round(n.position.x), y: Math.round(n.position.y) }
      onPositionsChange?.(map)
      return prev
    })
  }, [onPositionsChange])

  // Only reference→shot connections are writable; everything else is rejected.
  const isValidConnection = useCallback<IsValidConnection<StoryEdge>>(conn => {
    const ref = conn.source ? stripRef(conn.source) : null
    const shot = conn.target ? stripShot(conn.target) : null
    return !!ref && !!shot
  }, [])

  const onConnect = useCallback((conn: Connection) => {
    const ref = conn.source ? stripRef(conn.source) : null
    const shot = conn.target ? stripShot(conn.target) : null
    if (ref && shot) onAddLink?.(ref, shot)
  }, [onAddLink])

  const onEdgesDelete = useCallback((deleted: Edge[]) => {
    for (const e of deleted) {
      const ref = stripRef(e.source); const shot = stripShot(e.target)
      // only reference→shot edges are deletable; structural edges shouldn't reach here
      if (ref && shot) onRemoveLink?.(ref, shot)
    }
  }, [onRemoveLink])

  const editable = !!onAddLink

  return (
    <StoryCanvasProvider value={ctx}>
      <div className="h-full w-full">
        <ReactFlow
          nodes={localNodes}
          edges={edges}
          nodeTypes={storyNodeTypes}
          onNodesChange={onNodesChange}
          onNodeDragStop={onNodeDragStop}
          onConnect={onConnect}
          onEdgesDelete={onEdgesDelete}
          onNodeClick={(_, node) => onSelectNode?.(node as StoryNode)}
          onPaneClick={() => onSelectNode?.(null)}
          isValidConnection={isValidConnection}
          onlyRenderVisibleElements
          fitView
          fitViewOptions={{ padding: 0.2 }}
          proOptions={{ hideAttribution: true }}
          nodesConnectable={editable}
          edgesReconnectable={false}
        >
          <Background variant={BackgroundVariant.Dots} gap={20} size={1} className="!bg-muted/30" />
          <Controls showInteractive={false} />
        </ReactFlow>
      </div>
    </StoryCanvasProvider>
  )
}

// Keep a local node array that re-seeds on structural change but preserves
// xyflow's in-flight position/selection edits between rebuilds.
function useReactFlowNodes(serverNodes: StoryNode[]) {
  const [nodes, setNodes] = useState<StoryNode[]>(serverNodes)
  const sig = useMemo(() => serverNodes.map(n => n.id).join(','), [serverNodes])
  const prevSig = useRef(sig)
  useEffect(() => {
    if (prevSig.current === sig) return
    prevSig.current = sig
    // structural change: merge — keep client positions for surviving ids
    setNodes(prev => {
      const byId = new Map(prev.map(n => [n.id, n]))
      return serverNodes.map(sn => {
        const local = byId.get(sn.id)
        return local ? { ...sn, position: local.position, selected: local.selected } : sn
      })
    })
  }, [sig, serverNodes])
  return [nodes, setNodes] as const
}

export function StoryCanvasMounted(props: Props) {
  return <ReactFlowProvider><StoryCanvas {...props} /></ReactFlowProvider>
}
export type { Props as StoryCanvasProps }
