import { z } from 'zod'
import type { Edge } from '@xyflow/react'
import {
  AI_IMAGE_MODELS,
  imageModelDisplay,
  isGptImageModelId,
  isImageModelId,
  resolveImageModelChoice,
} from '@/lib/ai/ai-image-models'
import { DEFAULT_GPT_IMAGE_MODEL } from '@/lib/ai/graphic-ladder-limits'
import {
  createDataFromCatalogEntry,
  findCatalogEntry,
} from '@/components/power-studio/power-studio-catalog'
import {
  createPowerNodeData,
  DEFAULT_REFERENCE_SLOT_COUNT,
  MAX_FINAL_TAKES,
  MAX_OUTPUT_RUNS,
  newOutputRunId,
  type PowerFinalTake,
  type PowerNodeData,
  type PowerNodeKind,
  type PowerNodeOptionValue,
  type PowerOutputRun,
  type PowerStudioNode,
} from '@/components/power-studio/power-studio-graph'
import { studioDurablePointer, studioDurableValue } from '@/lib/storage/studio-signed-playback'
import { REFRAME_PROMPT_MAX_CHARS } from '@/lib/video-reframe/reframe-shape'

/** Matches DB CHECK pg_column_size(graph_state) < 524288 */
export const GRAPH_STATE_MAX_BYTES = 524_288

export const GRAPH_STATE_VERSION = 1 as const

const powerNodeKindSchema = z.enum(['prompt', 'uploadImage', 'uploadVideo', 'imageGen', 'videoGen', 'upscale', 'reframe', 'removeBgImage', 'removeBgVideo'])
const powerNodeStatusSchema = z.enum(['idle', 'running', 'done', 'error'])
const OPTION_STRING_MAX_CHARS = 500
/** Options that hold a person's own prompt; their text box allows more than the 500 of other options (ENG-1985). */
const LONG_TEXT_OPTION_MAX_CHARS: Readonly<Record<string, number>> = {
  reframePrompt: REFRAME_PROMPT_MAX_CHARS,
}
const optionsSchema = z
  .record(z.string().max(64), z.union([z.string(), z.number().finite(), z.boolean()]))
  .superRefine((options, ctx) => {
    for (const [key, value] of Object.entries(options)) {
      if (typeof value !== 'string') continue
      const max = Object.hasOwn(LONG_TEXT_OPTION_MAX_CHARS, key)
        ? LONG_TEXT_OPTION_MAX_CHARS[key]!
        : OPTION_STRING_MAX_CHARS
      if (value.length > max) {
        ctx.addIssue({ code: 'custom', path: [key], message: `Option ${key} is longer than ${max} characters` })
      }
    }
  })

const nodeDataSchema = z.object({
  kind: powerNodeKindSchema,
  label: z.string().max(200),
  text: z.string().max(20_000),
  status: powerNodeStatusSchema,
  previewUrl: z.string().max(4_000).nullable(),
  generationId: z.string().max(80).nullable().optional().default(null),
  modelId: z.string().max(120).nullable().optional().default(null),
  outputVersions: z
    .array(
      z.object({
        generationId: z.string().min(1).max(80),
        url: z.string().min(1).max(4_000),
      }),
    )
    .max(8)
    .optional()
    .default([]),
  outputLayout: z.enum(['row', 'square']).optional().default('row'),
  outputRuns: z
    .array(
      z.object({
        id: z.string().min(1).max(80),
        at: z.string().min(1).max(40),
        versions: z
          .array(
            z.object({
              generationId: z.string().min(1).max(80),
              url: z.string().min(1).max(4_000),
            }),
          )
          .min(1)
          .max(8),
      }),
    )
    .max(MAX_OUTPUT_RUNS)
    .optional()
    .default([]),
  activeOutputRunId: z.string().max(80).nullable().optional().default(null),
  pendingGenerationIds: z.array(z.string().min(1).max(80)).max(8).optional().default([]),
  runStartedAt: z.string().max(40).nullable().optional().default(null),
  runProblem: z.enum(['lost', 'failed']).nullable().optional().default(null),
  uploadError: z.string().max(180).nullable().optional().default(null),
  options: optionsSchema.optional().default({}),
  mode: z.string().max(40).nullable().optional().default(null),
  catalogId: z.string().max(80).nullable().optional().default(null),
  referenceSlotCount: z.number().int().min(0).max(20).optional(),
  durationSec: z.number().finite().min(0).max(600).nullable().optional().default(null),
  promptHistory: z.array(z.string().max(8000)).max(20).optional(),
  // A bad entry drops the list, never the block: the canvas looks the 1080p up again.
  finalTakes: z
    .array(z.object({ previewId: z.string().min(1).max(80), finalId: z.string().min(1).max(80) }))
    .max(MAX_FINAL_TAKES)
    .optional()
    .catch(undefined),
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

const KNOWN_NODE_KINDS: readonly string[] = powerNodeKindSchema.options

/**
 * A block saved by a newer build (e.g. a preview deploy sharing the staging DB) whose
 * kind this build does not know. Kept verbatim so a save here never deletes it (ENG-1314).
 */
const foreignNodeSchema = z
  .object({
    id: z.string().min(1).max(80),
    type: z
      .string()
      .min(1)
      .max(40)
      .refine(type => !KNOWN_NODE_KINDS.includes(type)),
    position: z.object({
      x: z.number().finite(),
      y: z.number().finite(),
    }),
    data: z.record(z.string(), z.unknown()),
  })
  .passthrough()

/**
 * A block of a kind this build knows, but whose saved fields it can't read (a newer build added
 * or widened a field, say). Kept verbatim like a foreign block, so the next save never deletes it
 * (ENG-1985). Its media links still go through `studioDurableValue` on save.
 */
const unreadableKnownNodeSchema = z
  .object({
    id: z.string().min(1).max(80),
    type: powerNodeKindSchema,
    position: z.object({
      x: z.number().finite(),
      y: z.number().finite(),
    }),
    data: z.record(z.string(), z.unknown()),
  })
  .passthrough()

/** A block carried through load → save untouched: an unknown kind, or a known kind this build can't read. */
export type ForeignGraphNode = z.infer<typeof foreignNodeSchema> | z.infer<typeof unreadableKnownNodeSchema>
export type PersistedGraphEdge = PowerGraphState['edges'][number]

/** What the DB may hold: known blocks plus blocks kept verbatim (newer kinds, or fields this build can't read). */
const storedGraphStateSchema = z.object({
  version: z.literal(GRAPH_STATE_VERSION),
  nodes: z.array(z.union([persistedNodeSchema, foreignNodeSchema, unreadableKnownNodeSchema])).max(200),
  edges: z.array(persistedEdgeSchema).max(400),
})

export type StoredGraphState = z.infer<typeof storedGraphStateSchema>

/** Blocks (and their wires) this build can't show, carried through load → save untouched. */
export type ForeignGraphPart = {
  nodes: ForeignGraphNode[]
  edges: PersistedGraphEdge[]
}

export const EMPTY_FOREIGN_GRAPH: ForeignGraphPart = { nodes: [], edges: [] }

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
    starterNode(`image-${DEFAULT_GPT_IMAGE_MODEL}`, 'imageGen-1', { x: 340, y: 80 }),
    starterNode('video-seedance-2-5-frames', 'videoGen-1', { x: 680, y: 140 }),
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

/**
 * ENG-1138 — an image box saved on a retired model (GPT Image 2) loads as its replacement: model,
 * catalog id and an untouched default title together, so the box names the model it runs.
 */
function retiredImageBoxReplacement(
  kind: PowerNodeKind,
  raw: Partial<PowerNodeData> | undefined,
): Pick<PowerNodeData, 'modelId' | 'catalogId' | 'label'> | null {
  if (kind !== 'imageGen' || typeof raw?.modelId !== 'string') return null
  const modelId = resolveImageModelChoice(raw.modelId)
  if (modelId === raw.modelId || !isImageModelId(modelId)) return null
  const retiredLabel = isImageModelId(raw.modelId) ? null : imageModelDisplay(raw.modelId)?.label
  return {
    modelId,
    catalogId: `image-${modelId}`,
    label: !raw.label || raw.label === retiredLabel ? AI_IMAGE_MODELS[modelId].label : raw.label,
  }
}

function normalizeNodeData(kind: PowerNodeKind, raw: Partial<PowerNodeData> | undefined): PowerNodeData {
  const retired = retiredImageBoxReplacement(kind, raw)
  if (retired) raw = { ...raw, ...retired }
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
  const runState = normalizeOutputRuns(raw)
  // The take in use: the one the person picked in the active Run (ENG-1191 Runs hold 2 takes), else its first.
  const activeFirst =
    runState.outputVersions.find(version => version.generationId === raw?.generationId) ?? runState.outputVersions[0]
  return {
    kind,
    label: typeof raw?.label === 'string' && raw.label.trim() ? raw.label.trim().slice(0, 200) : base.label,
    text: typeof raw?.text === 'string' ? raw.text.slice(0, 20_000) : '',
    status: status === 'idle' || status === 'running' || status === 'done' || status === 'error' ? status : 'idle',
    previewUrl:
      persistablePreviewUrl(activeFirst?.url ?? (typeof raw?.previewUrl === 'string' ? raw.previewUrl : null)),
    generationId:
      activeFirst?.generationId ??
      (typeof raw?.generationId === 'string' ? raw.generationId.slice(0, 80) : null),
    modelId: typeof raw?.modelId === 'string' ? raw.modelId.slice(0, 120) : null,
    outputVersions: runState.outputVersions,
    outputLayout: raw?.outputLayout === 'square' ? 'square' : 'row',
    outputRuns: runState.outputRuns,
    activeOutputRunId: runState.activeOutputRunId,
    pendingGenerationIds: normalizePendingGenerationIds(raw?.pendingGenerationIds),
    runStartedAt:
      status === 'running' && typeof raw?.runStartedAt === 'string' && raw.runStartedAt.trim()
        ? raw.runStartedAt.trim().slice(0, 40)
        : null,
    runProblem:
      status === 'error' && (raw?.runProblem === 'lost' || raw?.runProblem === 'failed')
        ? raw.runProblem
        : null,
    uploadError:
      typeof raw?.uploadError === 'string' && raw.uploadError.trim()
        ? raw.uploadError.trim().slice(0, 180)
        : null,
    options: coerceOptions(raw?.options),
    mode: typeof raw?.mode === 'string' ? raw.mode.slice(0, 40) : null,
    catalogId: typeof raw?.catalogId === 'string' ? raw.catalogId.slice(0, 80) : null,
    referenceSlotCount,
    durationSec:
      typeof raw?.durationSec === 'number' && Number.isFinite(raw.durationSec) && raw.durationSec > 0
        ? Math.min(600, raw.durationSec)
        : null,
    ...normalizeFinalTakes(raw?.finalTakes),
  }
}

function normalizeFinalTakes(raw: unknown): Pick<PowerNodeData, 'finalTakes'> {
  if (!Array.isArray(raw)) return {}
  const finalTakes = raw
    .filter(
      (take): take is PowerFinalTake =>
        typeof take?.previewId === 'string' && take.previewId.trim() !== '' &&
        typeof take?.finalId === 'string' && take.finalId.trim() !== '',
    )
    .map(take => ({ previewId: take.previewId.trim().slice(0, 80), finalId: take.finalId.trim().slice(0, 80) }))
    .slice(0, MAX_FINAL_TAKES)
  return finalTakes.length > 0 ? { finalTakes } : {}
}

function normalizeOutputRuns(raw: Partial<PowerNodeData> | undefined): {
  outputRuns: PowerOutputRun[]
  activeOutputRunId: string | null
  outputVersions: PowerNodeData['outputVersions']
} {
  const versions = normalizeOutputVersions(raw?.outputVersions, raw?.generationId, raw?.previewUrl)
  const fromArray = Array.isArray(raw?.outputRuns)
    ? raw.outputRuns
        .filter(
          (run): run is PowerOutputRun =>
            !!run &&
            typeof run === 'object' &&
            typeof run.id === 'string' &&
            run.id.trim().length > 0 &&
            typeof run.at === 'string' &&
            Array.isArray(run.versions) &&
            run.versions.length > 0,
        )
        .map(run => ({
          id: run.id.trim().slice(0, 80),
          at: run.at.slice(0, 40),
          versions: normalizeOutputVersions(run.versions, null, null),
        }))
        .filter(run => run.versions.length > 0)
        .slice(0, MAX_OUTPUT_RUNS)
    : []

  let outputRuns = fromArray
  if (outputRuns.length === 0 && versions.length > 0) {
    const id = newOutputRunId()
    outputRuns = [{ id, at: new Date().toISOString(), versions }]
  }

  const requested =
    typeof raw?.activeOutputRunId === 'string' ? raw.activeOutputRunId.trim().slice(0, 80) : null
  const active = outputRuns.find(run => run.id === requested) ?? outputRuns[0] ?? null
  return {
    outputRuns,
    activeOutputRunId: active?.id ?? null,
    outputVersions: active?.versions ?? versions,
  }
}

function normalizePendingGenerationIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  return raw
    .filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
    .map(id => id.trim().slice(0, 80))
    .slice(0, 8)
}

function normalizeOutputVersions(
  raw: PowerNodeData['outputVersions'] | undefined,
  generationId: unknown,
  previewUrl: unknown,
): PowerNodeData['outputVersions'] {
  const fromArray = Array.isArray(raw)
    ? raw
        .filter(
          (item): item is { generationId: string; url: string } =>
            !!item &&
            typeof item === 'object' &&
            typeof item.generationId === 'string' &&
            item.generationId.trim().length > 0 &&
            typeof item.url === 'string' &&
            item.url.trim().length > 0 &&
            !item.url.startsWith('blob:'),
        )
        .slice(0, 8)
        .map(item => ({
          generationId: item.generationId.trim().slice(0, 80),
          url: (persistablePreviewUrl(item.url) ?? item.url.trim()).slice(0, 4_000),
        }))
    : []
  if (fromArray.length > 0) return fromArray
  const id = typeof generationId === 'string' ? generationId.trim().slice(0, 80) : ''
  const url = persistablePreviewUrl(typeof previewUrl === 'string' ? previewUrl : null)
  if (id && url) return [{ generationId: id, url }]
  return []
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

/** Re-attach blocks from a newer build; drop their wires only when an end was deleted here. */
export function withForeignGraph(state: PowerGraphState, foreign: ForeignGraphPart): StoredGraphState {
  if (foreign.nodes.length === 0) return state
  const nodes: StoredGraphState['nodes'] = [...state.nodes, ...foreign.nodes]
  const ids = new Set(nodes.map(node => node.id))
  const edgeIds = new Set(state.edges.map(edge => edge.id))
  const edges = [
    ...state.edges,
    ...foreign.edges.filter(edge => ids.has(edge.source) && ids.has(edge.target) && !edgeIds.has(edge.id)),
  ]
  return { version: GRAPH_STATE_VERSION, nodes, edges }
}

const looseGraphStateSchema = z.object({
  version: z.literal(GRAPH_STATE_VERSION),
  nodes: z.array(z.unknown()).max(200),
  edges: z.array(z.unknown()).max(400),
})

/**
 * Block by block: one block this build can't read must not blank the whole project.
 * Only an unreadable graph falls back to the starter.
 */
export function deserializeGraphState(raw: unknown): {
  nodes: PowerStudioNode[]
  edges: Edge[]
  foreign: ForeignGraphPart
} {
  const parsed = looseGraphStateSchema.safeParse(raw)
  if (!parsed.success) {
    return {
      nodes: DEFAULT_GRAPH_STATE.nodes.map(toFlowNode),
      edges: DEFAULT_GRAPH_STATE.edges.map(toFlowEdge),
      foreign: EMPTY_FOREIGN_GRAPH,
    }
  }
  const known: PowerGraphState['nodes'] = []
  const foreignNodes: ForeignGraphNode[] = []
  for (const rawNode of parsed.data.nodes) {
    const node = persistedNodeSchema.safeParse(rawNode)
    if (node.success) {
      known.push(node.data)
      continue
    }
    const foreignNode = foreignNodeSchema.safeParse(rawNode)
    if (foreignNode.success) {
      foreignNodes.push(foreignNode.data)
      continue
    }
    const unreadable = unreadableKnownNodeSchema.safeParse(rawNode)
    if (unreadable.success) foreignNodes.push(unreadable.data)
  }
  const knownIds = new Set(known.map(node => node.id))
  const foreignIds = new Set(foreignNodes.map(node => node.id))
  const edges: PersistedGraphEdge[] = []
  const foreignEdges: PersistedGraphEdge[] = []
  for (const rawEdge of parsed.data.edges) {
    const edge = persistedEdgeSchema.safeParse(rawEdge)
    if (!edge.success) continue
    const { source, target } = edge.data
    if (knownIds.has(source) && knownIds.has(target)) edges.push(edge.data)
    else if ((knownIds.has(source) || foreignIds.has(source)) && (knownIds.has(target) || foreignIds.has(target))) {
      foreignEdges.push(edge.data)
    }
  }
  return {
    nodes: known.map(toFlowNode),
    edges: edges.map(toFlowEdge),
    foreign: { nodes: foreignNodes, edges: foreignEdges },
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

/** Write job ids onto one block so a leave during start can still be resumed. */
export function withPendingVideoJobs(
  graph: StoredGraphState,
  nodeId: string,
  generationIds: string[],
): StoredGraphState {
  const ids = [...new Set(generationIds.map(id => id.trim()).filter(id => id.length > 0 && id.length <= 80))].slice(0, 8)
  if (!nodeId || ids.length === 0) return graph
  let changed = false
  const nodes = graph.nodes.map(node => {
    if (node.id !== nodeId) return node
    changed = true
    return {
      ...node,
      data: {
        ...node.data,
        status: 'running',
        pendingGenerationIds: ids,
      },
    } as StoredGraphState['nodes'][number]
  })
  return changed ? { ...graph, nodes } : graph
}

export function assertGraphStateSize(state: PowerGraphState): { ok: true } | { ok: false; bytes: number } {
  const bytes = graphStateByteLength(state)
  if (bytes >= GRAPH_STATE_MAX_BYTES) return { ok: false, bytes }
  return { ok: true }
}

function parseGraphStateWith<T>(
  schema: z.ZodType<T>,
  raw: unknown,
): { ok: true; state: T } | { ok: false; error: string; status: 400 | 413 } {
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

  const parsed = schema.safeParse(raw)
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? 'Invalid graph_state', status: 400 }
  }
  // The browser plays a short-lived signed URL. Postgres keeps the public-shaped pointer only.
  try {
    return { ok: true, state: studioDurableValue(parsed.data) }
  } catch {
    return { ok: true, state: parsed.data }
  }
}

/** Known blocks only — for graphs this build generates (extend board, showcase). */
export function parseGraphStateInput(raw: unknown) {
  return parseGraphStateWith(graphStateSchema, raw)
}

/** A saved project: known blocks plus blocks from a newer build, kept verbatim. */
export function parseStoredGraphStateInput(raw: unknown) {
  return parseGraphStateWith(storedGraphStateSchema, raw)
}
