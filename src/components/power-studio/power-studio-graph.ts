import type { Node } from '@xyflow/react'

/** Port kinds for typed Power Studio wires (B1+). */
export type PortKind = 'text' | 'image' | 'video'

export type PowerNodeKind =
  | 'prompt'
  | 'uploadImage'
  | 'uploadVideo'
  | 'imageGen'
  | 'videoGen'
  | 'upscale'
  | 'reframe'
  | 'removeBgImage'
  | 'removeBgVideo'

/**
 * ENG-1495 — one "Remove background" block, stored as two kinds so every port lookup stays static:
 * the block becomes the photo or the video kind from whatever is wired into its `media` input.
 */
export const REMOVE_BG_KINDS = ['removeBgImage', 'removeBgVideo'] as const
export const REMOVE_BG_MEDIA_HANDLE = 'media'

export function isRemoveBgKind(kind: PowerNodeKind | null | undefined): kind is (typeof REMOVE_BG_KINDS)[number] {
  return kind === 'removeBgImage' || kind === 'removeBgVideo'
}

/** The Remove background kind for a wire of this media, or null for text. */
export function removeBgKindFor(out: PortKind): (typeof REMOVE_BG_KINDS)[number] | null {
  return out === 'image' ? 'removeBgImage' : out === 'video' ? 'removeBgVideo' : null
}

export type PowerNodeStatus = 'idle' | 'running' | 'done' | 'error'

/** Why a finished attempt is not a clip. `lost` is a missing job after reopen. */
export type PowerRunProblem = 'lost' | 'failed'

export type PowerNodeOptionValue = string | number | boolean

/** One clip/image from a single Run (quantity N → N entries). */
export type PowerOutputVersion = { generationId: string; url: string }

/**
 * One completed Run on a gen cube. Newest first in `outputRuns`.
 * Switch with activeOutputRunId — does not delete other Runs.
 */
export type PowerOutputRun = {
  id: string
  /** ISO timestamp when the Run finished */
  at: string
  versions: PowerOutputVersion[]
}

/** Keep a short stack so graph_state stays under the byte budget. */
export const MAX_OUTPUT_RUNS = 8

/** ENG-1453 — a Seedance 2.5 480p take and its 1080p, wherever the 1080p was started. */
export type PowerFinalTake = { previewId: string; finalId: string }

/** One 1080p per take; keep as many as the takes a block holds. */
export const MAX_FINAL_TAKES = 16

export type PowerNodeData = {
  kind: PowerNodeKind
  label: string
  /** Prompt / free text on prompt + gen nodes */
  text: string
  status: PowerNodeStatus
  /** Preview URL once a run finishes (B3); local blob for uploads — cache only */
  previewUrl: string | null
  /** Durable AI Images / AI Videos generation id for reopen after signed URLs expire */
  generationId: string | null
  /** Registry model id for imageGen / videoGen */
  modelId: string | null
  /**
   * Currently displayed Run outputs (video multi-quantity, or a single image).
   * Mirrors the active entry in outputRuns; previewUrl / generationId mirror the first version.
   */
  outputVersions: PowerOutputVersion[]
  /** How to lay out 2+ outputVersions on the cube. */
  outputLayout: 'row' | 'square'
  /** Past completed Runs on this cube (newest first), including the active one. */
  outputRuns: PowerOutputRun[]
  /** Which outputRuns entry is shown in the well. */
  activeOutputRunId: string | null
  /**
   * Job ids from POST /api/v1/ai-videos that are still polling.
   * Saved immediately after start so a refresh can resume and attach completed clips.
   */
  pendingGenerationIds: string[]
  /**
   * ISO time the current image/video generation started.
   * After 10 minutes the cube stays Running and switches to the long-run line.
   */
  runStartedAt: string | null
  /** Set when a run fails or the saved job cannot be found. Cleared on the next Run. */
  runProblem: PowerRunProblem | null
  /** Filename left on an upload cube after the file was rejected. */
  uploadError: string | null
  /** Inspector knobs (video registry options, image quality/size, etc.) */
  options: Record<string, PowerNodeOptionValue>
  /** Active video generation mode when the product collapses T2V/I2V/R2V */
  mode: string | null
  /** Catalog entry id that created this node (sidebar / context menu) */
  catalogId: string | null
  /**
   * How many Reference input slots to show on image/video gen cubes (Weave-style).
   * Motion Control keeps fixed Image + Video ports and ignores this.
   */
  referenceSlotCount: number
  /**
   * Measured length for uploadVideo (and optionally other media). Required by
   * /api/v1/ai-videos for Seedance reference_video (2–15 s on 2.0, 2–30 s on 2.5).
   */
  durationSec: number | null
  /** Previous versions of the prompt text for 1-click revert / undo (newest at end). */
  promptHistory?: string[]
  /** Seedance 2.5 takes known to have a 1080p (ENG-1453). Missing on blocks that never had one. */
  finalTakes?: PowerFinalTake[]
}

export function newOutputRunId(): string {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `run-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`
}

/** Prepend a finished Run and select it. Drops oldest beyond MAX_OUTPUT_RUNS. */
export function prependOutputRun(
  existing: PowerOutputRun[],
  versions: PowerOutputVersion[],
  at = new Date().toISOString(),
): { runs: PowerOutputRun[]; activeRunId: string } {
  const id = newOutputRunId()
  const run: PowerOutputRun = { id, at, versions }
  return { runs: [run, ...existing].slice(0, MAX_OUTPUT_RUNS), activeRunId: id }
}

export function findOutputRun(
  runs: PowerOutputRun[],
  activeRunId: string | null | undefined,
): PowerOutputRun | null {
  if (!runs.length) return null
  return runs.find(run => run.id === activeRunId) ?? runs[0] ?? null
}

/** Patch fields when the user picks another Run in the well. */
export function selectOutputRunPatch(
  runs: PowerOutputRun[],
  runId: string,
): Partial<PowerNodeData> | null {
  const run = runs.find(item => item.id === runId)
  if (!run || run.versions.length === 0) return null
  return {
    activeOutputRunId: run.id,
    outputVersions: run.versions,
    previewUrl: run.versions[0]?.url ?? null,
    generationId: run.versions[0]?.generationId ?? null,
  }
}

/** Record a take's 1080p, newest first. */
export function withFinalTake(existing: PowerFinalTake[] | undefined, take: PowerFinalTake): PowerFinalTake[] {
  const rest = (existing ?? []).filter(item => item.previewId !== take.previewId && item.finalId !== take.finalId)
  return [take, ...rest].slice(0, MAX_FINAL_TAKES)
}

/** The block already holds this generation as one of its takes. */
export function blockHoldsTake(data: Pick<PowerNodeData, 'outputRuns' | 'outputVersions'>, generationId: string): boolean {
  return [...(data.outputVersions ?? []), ...(data.outputRuns ?? []).flatMap(run => run.versions)].some(
    version => version.generationId === generationId,
  )
}

/** The take in use is a 1080p. */
export function takeInUseIs1080p(data: Pick<PowerNodeData, 'generationId' | 'finalTakes'>): boolean {
  return Boolean(data.generationId) && (data.finalTakes ?? []).some(take => take.finalId === data.generationId)
}

/** The take in use is a 1080p, or its 480p has a 1080p among this block's takes. */
export function takeInUseHas1080p(
  data: Pick<PowerNodeData, 'generationId' | 'finalTakes' | 'outputRuns' | 'outputVersions'>,
): boolean {
  if (takeInUseIs1080p(data)) return true
  return (data.finalTakes ?? []).some(take => take.previewId === data.generationId && blockHoldsTake(data, take.finalId))
}

export const POWER_NODE_KIND_LABEL: Record<PowerNodeKind, string> = {
  prompt: 'Prompt',
  uploadImage: 'Upload image',
  uploadVideo: 'Upload video',
  imageGen: 'Image gen',
  videoGen: 'Video gen',
  upscale: 'Topaz',
  reframe: 'Reframe',
  removeBgImage: 'Remove background',
  removeBgVideo: 'Remove background',
}

/** Output port kind produced by each node type. */
export const NODE_OUTPUT_KIND: Record<PowerNodeKind, PortKind> = {
  prompt: 'text',
  uploadImage: 'image',
  uploadVideo: 'video',
  imageGen: 'image',
  videoGen: 'video',
  upscale: 'video',
  reframe: 'video',
  removeBgImage: 'image',
  removeBgVideo: 'video',
}

/** Input ports accepted by each node type (media kinds; text is always separate). */
export const NODE_INPUT_KINDS: Record<PowerNodeKind, PortKind[]> = {
  prompt: [],
  uploadImage: [],
  uploadVideo: [],
  imageGen: ['text', 'image'],
  videoGen: ['text', 'image', 'video'],
  upscale: ['video'],
  reframe: ['video'],
  // Either media: the block switches kind to match the wire (see onConnect).
  removeBgImage: ['image', 'video'],
  removeBgVideo: ['image', 'video'],
}

const REFERENCE_HANDLE_RE = /^ref-(\d+)$/

/** Seedance 2.5 frames block. Image only — a clip stays on the Reference block. */
export const FIRST_FRAME_HANDLE = 'first-frame'
export const LAST_FRAME_HANDLE = 'last-frame'

export function isFrameHandle(handle: string | null | undefined): boolean {
  return handle === FIRST_FRAME_HANDLE || handle === LAST_FRAME_HANDLE
}

export function isReferenceHandle(handle: string | null | undefined): boolean {
  return typeof handle === 'string' && REFERENCE_HANDLE_RE.test(handle)
}

/** Measured length of the video wired into a block, when that block is extending a clip. */
export function wiredVideoDurationSec(
  nodeId: string,
  nodes: PowerStudioNode[],
  edges: { source: string; target: string; targetHandle?: string | null }[],
): number | null {
  for (const edge of edges) {
    if (edge.target !== nodeId) continue
    if (edge.targetHandle !== 'video' && !isReferenceHandle(edge.targetHandle)) continue
    const source = nodes.find(node => node.id === edge.source)
    if (!source || NODE_OUTPUT_KIND[source.data.kind] !== 'video') continue
    const seconds = source.data.durationSec
    if (typeof seconds === 'number' && Number.isFinite(seconds) && seconds > 0) return seconds
  }
  return null
}

export function referenceHandleId(slot: number): string {
  return `ref-${slot}`
}

export function parseReferenceSlot(handle: string | null | undefined): number | null {
  if (typeof handle !== 'string') return null
  const match = REFERENCE_HANDLE_RE.exec(handle)
  return match ? Number(match[1]) : null
}

/** Default reference slots when creating a gen cube (Motion ignores this). */
export const DEFAULT_REFERENCE_SLOT_COUNT = 1

/** Fish PS-09: a slow job is still running. Copy changes; the job is not failed. */
export const LONG_RUNNING_AFTER_MS = 10 * 60 * 1000

export function isLongRunning(startedAt: string | null | undefined, now = Date.now()): boolean {
  const started = startedAt ? Date.parse(startedAt) : Number.NaN
  return Number.isFinite(started) && now - started >= LONG_RUNNING_AFTER_MS
}

export function createPowerNodeData(kind: PowerNodeKind, label?: string): PowerNodeData {
  return {
    kind,
    label: label ?? POWER_NODE_KIND_LABEL[kind],
    text: '',
    status: 'idle',
    previewUrl: null,
    generationId: null,
    modelId: null,
    outputVersions: [],
    outputLayout: 'row',
    outputRuns: [],
    activeOutputRunId: null,
    pendingGenerationIds: [],
    runStartedAt: null,
    runProblem: null,
    uploadError: null,
    options: {},
    mode: null,
    catalogId: null,
    referenceSlotCount: kind === 'imageGen' || kind === 'videoGen' ? DEFAULT_REFERENCE_SLOT_COUNT : 0,
    durationSec: null,
    promptHistory: [],
  }
}

export type PowerStudioNode = Node<PowerNodeData, PowerNodeKind>

/**
 * Valid wire: source output kind matches what the target handle accepts.
 * Reference handles (`ref-N`) accept image and/or video when the target node allows them.
 * Rejects self-loops. One wire per handle is enforced at connect time, not here.
 */
export function isValidPowerConnection(args: {
  sourceId: string
  targetId: string
  sourceKind: PowerNodeKind | undefined
  targetKind: PowerNodeKind | undefined
  targetHandle: string | null | undefined
}): boolean {
  const { sourceId, targetId, sourceKind, targetKind, targetHandle } = args
  if (!sourceKind || !targetKind) return false
  if (sourceId === targetId) return false
  if (!targetHandle) return false

  const out = NODE_OUTPUT_KIND[sourceKind]
  const accepted = NODE_INPUT_KINDS[targetKind]
  if (!accepted.includes(out)) return false

  if (targetHandle === 'text') return out === 'text'
  if (targetHandle === 'image') return out === 'image'
  if (targetHandle === 'video') return out === 'video'
  if (isReferenceHandle(targetHandle)) {
    return out === 'image' || out === 'video'
  }
  if (isFrameHandle(targetHandle)) return out === 'image'
  if (targetHandle === REMOVE_BG_MEDIA_HANDLE) return isRemoveBgKind(targetKind) && (out === 'image' || out === 'video')
  return false
}
