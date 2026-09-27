'use client'

import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react'
import {
  Background,
  BackgroundVariant,
  Controls,
  Handle,
  Position,
  ReactFlow,
  useUpdateNodeInternals,
  addEdge,
  applyEdgeChanges,
  applyNodeChanges,
  type Connection,
  type Edge,
  type EdgeChange,
  type IsValidConnection,
  type Node,
  type NodeChange,
  type NodeProps,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { cn } from '@/lib/utils'
import {
  NODE_INPUT_KINDS,
  NODE_OUTPUT_KIND,
  POWER_NODE_KIND_LABEL,
  createPowerNodeData,
  isValidPowerConnection,
  type PowerNodeData,
  type PowerNodeKind,
  type PortKind,
} from './power-studio-graph'

export type PowerStudioNode = Node<PowerNodeData, PowerNodeKind>

const PORT_COLORS: Record<PortKind, string> = {
  text: 'bg-sky-500',
  image: 'bg-emerald-500',
  video: 'bg-amber-500',
}

function PortHandle({
  kind,
  type,
  id,
  index = 0,
  count = 1,
}: {
  kind: PortKind
  type: 'source' | 'target'
  id: string
  index?: number
  count?: number
}) {
  const top = count <= 1 ? '50%' : `${((index + 1) / (count + 1)) * 100}%`
  const style: CSSProperties = type === 'source' ? { right: -6, top } : { left: -6, top }
  return (
    <Handle
      id={id}
      type={type}
      position={type === 'source' ? Position.Right : Position.Left}
      className={cn('!h-2.5 !w-2.5 !rounded-full !border-2 !border-background', PORT_COLORS[kind])}
      style={style}
      aria-label={`${type} ${kind}`}
    />
  )
}

function NodeFace({ id, data, selected }: NodeProps<PowerStudioNode>) {
  const updateNodeInternals = useUpdateNodeInternals()
  const inputs = NODE_INPUT_KINDS[data.kind]
  const output = NODE_OUTPUT_KIND[data.kind]
  useEffect(() => {
    updateNodeInternals(id)
  }, [id, inputs, updateNodeInternals])
  return (
    <div
      className={cn(
        'w-44 rounded-md border bg-background px-3 py-2 shadow-none',
        selected ? 'border-primary ring-1 ring-primary/30' : 'border-border',
      )}
    >
      {inputs.map((kind, index) => (
        <PortHandle
          key={`in-${kind}`}
          kind={kind}
          type="target"
          id={kind}
          index={index}
          count={inputs.length}
        />
      ))}
      <p className="text-[10px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
        {POWER_NODE_KIND_LABEL[data.kind]}
      </p>
      <p className="mt-1 truncate text-sm font-medium text-foreground">{data.label}</p>
      <p className="mt-1 text-xs text-muted-foreground capitalize">{data.status}</p>
      {data.previewUrl ? (
        // eslint-disable-next-line @next/next/no-img-element -- remote gen preview; B3 will use next/image where hosts are known
        <img src={data.previewUrl} alt="" className="mt-2 h-16 w-full rounded object-cover" />
      ) : null}
      <PortHandle kind={output} type="source" id={output} />
    </div>
  )
}

const nodeTypes = {
  prompt: NodeFace,
  uploadImage: NodeFace,
  imageGen: NodeFace,
  videoGen: NodeFace,
}

let nodeSeq = 0
function nextNodeId(kind: PowerNodeKind, existingIds: Iterable<string>) {
  const taken = new Set(existingIds)
  let id = ''
  do {
    nodeSeq += 1
    id = `${kind}-${nodeSeq}`
  } while (taken.has(id))
  return id
}

const INITIAL_NODES: PowerStudioNode[] = [
  {
    id: 'prompt-1',
    type: 'prompt',
    position: { x: 40, y: 120 },
    data: createPowerNodeData('prompt', 'Prompt'),
  },
  {
    id: 'imageGen-1',
    type: 'imageGen',
    position: { x: 320, y: 80 },
    data: createPowerNodeData('imageGen', 'Image'),
  },
  {
    id: 'videoGen-1',
    type: 'videoGen',
    position: { x: 600, y: 160 },
    data: createPowerNodeData('videoGen', 'Video'),
  },
]

const INITIAL_EDGES: Edge[] = [
  {
    id: 'e-prompt-image',
    source: 'prompt-1',
    target: 'imageGen-1',
    sourceHandle: 'text',
    targetHandle: 'text',
  },
]

const ADDABLE: PowerNodeKind[] = ['prompt', 'uploadImage', 'imageGen', 'videoGen']

const fieldClass =
  'nodrag nopan w-full rounded-md border border-input bg-background px-2 py-1.5 text-sm text-foreground'

export function PowerStudioCanvas() {
  const [nodes, setNodes] = useState<PowerStudioNode[]>(INITIAL_NODES)
  const [edges, setEdges] = useState<Edge[]>(INITIAL_EDGES)
  const [selectedId, setSelectedId] = useState<string | null>(null)

  const selected = useMemo(
    () => nodes.find(node => node.id === selectedId) ?? null,
    [nodes, selectedId],
  )

  const kindById = useMemo(() => {
    const map = new Map<string, PowerNodeKind>()
    for (const node of nodes) map.set(node.id, node.data.kind)
    return map
  }, [nodes])

  const onNodesChange = useCallback((changes: NodeChange<PowerStudioNode>[]) => {
    setNodes(prev => applyNodeChanges(changes, prev))
  }, [])

  const onEdgesChange = useCallback((changes: EdgeChange[]) => {
    setEdges(prev => applyEdgeChanges(changes, prev))
  }, [])

  const isValidConnection = useCallback<IsValidConnection>(
    connection => {
      const sourceId = connection.source
      const targetId = connection.target
      if (!sourceId || !targetId) return false
      return isValidPowerConnection({
        sourceId,
        targetId,
        sourceKind: kindById.get(sourceId),
        targetKind: kindById.get(targetId),
        targetHandle: connection.targetHandle,
      })
    },
    [kindById],
  )

  const onConnect = useCallback(
    (connection: Connection) => {
      if (!isValidConnection(connection)) return
      setEdges(prev => addEdge({ ...connection, id: `e-${connection.source}-${connection.target}-${connection.targetHandle ?? 'in'}` }, prev))
    },
    [isValidConnection],
  )

  function addNode(kind: PowerNodeKind) {
    const id = nextNodeId(kind, nodes.map(node => node.id))
    const slot = Math.max(0, nodes.length - INITIAL_NODES.length)
    setNodes(prev => [
      ...prev.map(node => (node.selected ? { ...node, selected: false } : node)),
      {
        id,
        type: kind,
        selected: true,
        position: { x: 40 + (slot % 4) * 220, y: 340 + Math.floor(slot / 4) * 120 },
        data: createPowerNodeData(kind),
      },
    ])
    setSelectedId(id)
  }

  const onSelectionChange = useCallback((selection: { nodes: Array<{ id: string }> }) => {
    setSelectedId(selection.nodes.length === 1 ? selection.nodes[0]!.id : null)
  }, [])

  function patchSelected(partial: Partial<PowerNodeData>) {
    if (!selectedId) return
    setNodes(prev =>
      prev.map(node =>
        node.id === selectedId ? { ...node, data: { ...node.data, ...partial } } : node,
      ),
    )
  }

  function deleteSelected() {
    if (!selectedId) return
    setNodes(prev => prev.filter(node => node.id !== selectedId))
    setEdges(prev => prev.filter(edge => edge.source !== selectedId && edge.target !== selectedId))
    setSelectedId(null)
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 lg:flex-row">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2">
        <div className="flex flex-wrap gap-2" aria-label="Add node">
          {ADDABLE.map(kind => (
            <button
              key={kind}
              type="button"
              className="rounded-md border border-border bg-background px-3 py-1.5 text-sm text-foreground hover:bg-muted"
              onClick={() => addNode(kind)}
            >
              Add {POWER_NODE_KIND_LABEL[kind].toLowerCase()}
            </button>
          ))}
        </div>
        <div className="min-h-[28rem] min-w-0 flex-1 overflow-hidden rounded-md border border-border bg-muted/30 lg:min-h-0">
          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onConnect={onConnect}
            isValidConnection={isValidConnection}
            onNodeClick={(_, node) => setSelectedId(node.id)}
            onPaneClick={() => setSelectedId(null)}
            onSelectionChange={onSelectionChange}
            fitView
            fitViewOptions={{ padding: 0.2 }}
            proOptions={{ hideAttribution: true }}
            deleteKeyCode={['Backspace', 'Delete']}
            nodesDraggable
            elementsSelectable
          >
            <Background variant={BackgroundVariant.Dots} gap={20} size={1} />
            <Controls showInteractive={false} />
          </ReactFlow>
        </div>
      </div>

      <aside className="flex w-full shrink-0 flex-col gap-3 lg:w-80" aria-label="Node inspector">
        <div>
          <h2 className="text-sm font-semibold text-foreground">Inspector</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Select a node to edit. Wires must match port types (text, image, video).
          </p>
        </div>
        {selected ? (
          <div className="grid gap-3">
            <p className="text-xs font-semibold uppercase tracking-[0.08em] text-muted-foreground">
              {POWER_NODE_KIND_LABEL[selected.data.kind]}
            </p>
            <label className="grid gap-1 text-sm">
              <span className="text-muted-foreground">Label</span>
              <input
                aria-label="Node label"
                className={fieldClass}
                value={selected.data.label}
                onChange={event => patchSelected({ label: event.target.value })}
              />
            </label>
            {(selected.data.kind === 'prompt' ||
              selected.data.kind === 'imageGen' ||
              selected.data.kind === 'videoGen') && (
              <label className="grid gap-1 text-sm">
                <span className="text-muted-foreground">Text</span>
                <textarea
                  aria-label="Node text"
                  className={cn(fieldClass, 'min-h-28')}
                  value={selected.data.text}
                  onChange={event => patchSelected({ text: event.target.value })}
                />
              </label>
            )}
            {selected.data.kind === 'uploadImage' && (
              <p className="text-sm text-muted-foreground">
                Upload runs in a later step. This node is a typed image output placeholder.
              </p>
            )}
            <button
              type="button"
              className="rounded-md border border-border px-3 py-2 text-sm text-foreground hover:bg-muted"
              onClick={deleteSelected}
            >
              Delete node
            </button>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">Click a node on the canvas.</p>
        )}
      </aside>
    </div>
  )
}
