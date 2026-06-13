'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ReactFlow, ReactFlowProvider, Background, BackgroundVariant, Controls,
  applyNodeChanges, type NodeChange,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { storyNodeTypes } from './StoryNodes'
import { StoryCanvasProvider, type StoryCanvasContextValue } from './StoryCanvasContext'
import type { StoryNode, StoryEdge } from '@/lib/story-studio/canvas-types'

// Thin controlled ReactFlow wrapper (written fresh — not lifted from the ai-flow
// FlowCanvas, which is wired to executable pipeline nodes). Structural nodes are
// derived upstream (build-graph); we keep position changes local via
// applyNodeChanges so a graph rebuild doesn't clobber an in-flight drag.
// onlyRenderVisibleElements pairs with lazy/poster video for the 20-shot case.

interface Props {
  nodes: StoryNode[]
  edges: StoryEdge[]
  ctx: StoryCanvasContextValue
}

export function StoryCanvas({ nodes, edges, ctx }: Props) {
  // local copy so xyflow can own positions/selection; re-seeded when the
  // structural node set changes (Phase 1 read-only: positions still derive
  // from build-graph; Phase 4 adds drag-persist).
  const [localNodes, setLocalNodes] = useReactFlowNodes(nodes)

  const onNodesChange = (changes: NodeChange<StoryNode>[]) =>
    setLocalNodes(prev => applyNodeChanges(changes, prev))

  return (
    <StoryCanvasProvider value={ctx}>
      <div className="h-full w-full">
        <ReactFlow
          nodes={localNodes}
          edges={edges}
          nodeTypes={storyNodeTypes}
          onNodesChange={onNodesChange}
          onlyRenderVisibleElements
          fitView
          fitViewOptions={{ padding: 0.2 }}
          proOptions={{ hideAttribution: true }}
          nodesConnectable={false}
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
