import { z } from 'zod'
import type { Edge } from '@xyflow/react'
import { isGptImageModelId } from '@/lib/ai/ai-image-models'
import {
  createDataFromCatalogEntry,
  findCatalogEntry,
} from '@/components/power-studio/power-studio-catalog'
import {
  createPowerNodeData,
  DEFAULT_REFERENCE_SLOT_COUNT,
  type PowerNodeData,
  type PowerNodeKind,
  type PowerNodeOptionValue,
  type PowerStudioNode,
} from '@/components/power-studio/power-studio-graph'
import { studioDurablePointer } from '@/lib/storage/studio-signed-playback'

/** Matches DB CHECK pg_column_size(graph_state) < 524288 */
export const GRAPH_STATE_MAX_BYTES = 524_288

export const GRAPH_STATE_VERSION = 1 as const

const powerNodeKindSchema = z.enum(['prompt', 'uploadImage', 'uploadVideo', 'imageGen', 'videoGen'])
const powerNodeStatusSchema = z.enum(['idle', 'running', 'done', 'error'])
const optionValueSchema = z.union([z.string().max(500), z.number().finite(), z.boolean()])

const nodeDataSchema = z.object({
  kind: powerNodeKindSchema,
  label: z.string().max(200),
  text: z.string().max(20_000),
  status: powerNodeStatusSchema,
  previewUrl: z.string().max(4_000).nullable(),
  generationId: z.string().max(80).nullable().optional().default(null),
  modelId: z.string().max(120).nullable().optional().default(null),
  options: z.record(z.string().max(64), optionValueSchema).optional().default({}),
  mode: z.string().max(40).nullable().optional().default(null),
  catalogId: z.string().max(80).nullable().optional().default(null),
  referenceSlotCount: z.number().int().min(0).max(20).optional(),
  durationSec: z.number().finite().min(0).max(600).nullable().optional().default(null),
})

const persistedNodeSchema = z.object({
  id: z.string().min(1).max(80),
  type: powerNodeKindSchema,
  position: z.object({
    x: z.number().finite(),
    y: z.number().finite(),
  }),
  data: nodeDataSchema,
})

const persistedEdgeSchema = z.object({
  id: z.string().min(1).max(120),
  source: z.string().min(1).max(80),
  target: z.string().min(1).max(80),
  sourceHandle: z.string().max(40).nullable().optional(),
  targetHandle: z.string().max(40).nullable().optional(),
})

export const graphStateSchema = z.object({
  version: z.literal(GRAPH_STATE_VERSION),
  nodes: z.array(persistedNodeSchema).max(200),
  edges: z.array(persistedEdgeSchema).max(400),
})

export type PowerGraphState = z.infer<typeof graphStateSchema>

function starterNode(
  catalogId: string,
  id: string,
  position: { x: number; y: number },
): PowerGraphState['nodes'][number] {
  const entry = findCatalogEntry(catalogId)
  if (!entry) {
    const kind: PowerNodeKind = 'prompt'
    return { id, type: kind, position, data: createPowerNodeData(kind) }
  }
  const data = createDataFromCatalogEntry(entry)
  if (entry.boxKind === 'imageGen' && entry.modelId && isGptImageModelId(entry.modelId)) {
    data.options = { quality: 'medium', size: '1:1' }
  }
  return { id, type: entry.boxKind, position, data }
}

/** Blank-project seed — mirrors the canvas starter cubes (catalog-aware). */
export const DEFAULT_GRAPH_STATE: PowerGraphState = {
  version: GRAPH_STATE_VERSION,
  nodes: [
    starterNode('tool-prompt', 'prompt-1', { x: 40, y: 120 }),
    starterNode('image-gpt-image-2', 'imageGen-1', { x: 360, y: 80 }),
    starterNode('video-seedance-2-5', 'videoGen-1', { x: 700, y: 140 }),
  ],
  edges: [
    {
      id: 'e-prompt-image',
      source: 'prompt-1',
      target: 'imageGen-1',
      sourceHandle: 'text',
      targetHandle: 'text',
    },
  ],
}

function coerceOptions(raw: unknown): Record<string, PowerNodeOptionValue> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const out: Record<string, PowerNodeOptionValue> = {}
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      out[key.slice(0, 64)] = value
    }
  }
  return out
}

/**
 * What we keep in graph_state for previewUrl:
 * - drop local blob: URLs (they die on refresh)
 * - convert short-lived signed Studio URLs to durable public-shaped pointers
 */
export function persistablePreviewUrl(url: string | null | undefined): string | null {
  if (typeof url !== 'string') return null
  const trimmed = url.trim()
  if (!trimmed || trimmed.startsWith('blob:')) return null
  try {
    return studioDurablePointer(trimmed).slice(0, 4_000)
  } catch {
    // Env may be missing in unit tests — still strip sign tokens from the same origin.
    try {
      const parsed = new URL(trimmed)
      if (parsed.pathname.includes('/object/sign/') || parsed.searchParams.has('token')) {
        parsed.pathname = parsed.pathname.replace('/object/sign/', '/object/public/')
        parsed.search = ''
        return parsed.toString().slice(0, 4_000)
      }
    } catch {
      /* ignore */
    }
    return trimmed.slice(0, 4_000)
  }
}

function normalizeNodeData(kind: PowerNodeKind, raw: Partial<PowerNodeData> | undefined): PowerNodeData {
  const base = createPowerNodeData(kind, raw?.label)
  const status = raw?.status
  const slotRaw = raw?.referenceSlotCount
  const referenceSlotCount = (() => {
    if (typeof slotRaw === 'number' && Number.isFinite(slotRaw) && slotRaw > 0) {
      return Math.min(20, Math.floor(slotRaw))
    }
    if (kind === 'imageGen' || kind === 'videoGen') return DEFAULT_REFERENCE_SLOT_COUNT
    return 0
  })()
  return {
    kind,
    label: typeof raw?.label === 'string' && raw.label.trim() ? raw.label.trim().slice(0, 200) : base.label,
    text: typeof raw?.text === 'string' ? raw.text.slice(0, 20_000) : '',
    status: status === 'idle' || status === 'running' || status === 'done' || status === 'error' ? status : 'idle',
    previewUrl: persistablePreviewUrl(typeof raw?.previewUrl === 'string' ? raw.previewUrl : null),
    generationId: typeof raw?.generationId === 'string' ? raw.generationId.slice(0, 80) : null,
    modelId: typeof raw?.modelId === 'string' ? raw.modelId.slice(0, 120) : null,
    options: coerceOptions(raw?.options),
    mode: typeof raw?.mode === 'string' ? raw.mode.slice(0, 40) : null,
    catalogId: typeof raw?.catalogId === 'string' ? raw.catalogId.slice(0, 80) : null,
    referenceSlotCount,
    durationSec:
      typeof raw?.durationSec === 'number' && Number.isFinite(raw.durationSec) && raw.durationSec > 0
        ? Math.min(600, raw.durationSec)
        : null,
  }
}

/** Strip React Flow UI fields; keep only what we persist. */
export function serializeGraphState(nodes: PowerStudioNode[], edges: Edge[]): PowerGraphState {
  return {
    version: GRAPH_STATE_VERSION,
    nodes: nodes.map(node => {
      const kind = (node.type ?? node.data.kind) as PowerNodeKind
      return {
        id: node.id,
        type: kind,
        position: { x: node.position.x, y: node.position.y },
        data: normalizeNodeData(kind, node.data),
      }
    }),
    edges: edges.map(edge => ({
      id: edge.id,
      source: edge.source,
      target: edge.target,
      sourceHandle: edge.sourceHandle ?? null,
      targetHandle: edge.targetHandle ?? null,
    })),
  }
}

export function deserializeGraphState(raw: unknown): {
  nodes: PowerStudioNode[]
  edges: Edge[]
} {
  const parsed = graphStateSchema.safeParse(raw)
  if (!parsed.success) {
    return {
      nodes: DEFAULT_GRAPH_STATE.nodes.map(toFlowNode),
      edges: DEFAULT_GRAPH_STATE.edges.map(toFlowEdge),
    }
  }
  return {
    nodes: parsed.data.nodes.map(toFlowNode),
    edges: parsed.data.edges.map(toFlowEdge),
  }
}

function toFlowNode(node: PowerGraphState['nodes'][number]): PowerStudioNode {
  return {
    id: node.id,
    type: node.type,
    position: node.position,
    data: normalizeNodeData(node.type, node.data),
  }
}

function toFlowEdge(edge: PowerGraphState['edges'][number]): Edge {
  return {
    id: edge.id,
    source: edge.source,
    target: edge.target,
    sourceHandle: edge.sourceHandle ?? undefined,
    targetHandle: edge.targetHandle ?? undefined,
  }
}

export function graphStateByteLength(state: PowerGraphState): number {
  return new TextEncoder().encode(JSON.stringify(state)).length
}

export function assertGraphStateSize(state: PowerGraphState): { ok: true } | { ok: false; bytes: number } {
  const bytes = graphStateByteLength(state)
  if (bytes >= GRAPH_STATE_MAX_BYTES) return { ok: false, bytes }
  return { ok: true }
}

export function parseGraphStateInput(raw: unknown):
  | { ok: true; state: PowerGraphState }
  | { ok: false; error: string; status: 400 | 413 } {
  // Size-gate the raw payload first so oversized bodies return 413 even when
  // individual fields would also fail schema max lengths.
  try {
    const bytes = new TextEncoder().encode(JSON.stringify(raw)).length
    if (bytes >= GRAPH_STATE_MAX_BYTES) {
      return {
        ok: false,
        error: `graph_state exceeds ${GRAPH_STATE_MAX_BYTES} bytes (${bytes})`,
        status: 413,
      }
    }
  } catch {
    return { ok: false, error: 'Invalid graph_state', status: 400 }
  }

  const parsed = graphStateSchema.safeParse(raw)
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? 'Invalid graph_state', status: 400 }
  }
  return { ok: true, state: parsed.data }
}
