import type { Node } from '@xyflow/react'

/** Port kinds for typed Power Studio wires (B1+). */
export type PortKind = 'text' | 'image' | 'video'

export type PowerNodeKind = 'prompt' | 'uploadImage' | 'uploadVideo' | 'imageGen' | 'videoGen'

export type PowerNodeStatus = 'idle' | 'running' | 'done' | 'error'

export type PowerNodeOptionValue = string | number | boolean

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
   * /api/ai-videos for Seedance reference_video (2–15s).
   */
  durationSec: number | null
}

export const POWER_NODE_KIND_LABEL: Record<PowerNodeKind, string> = {
  prompt: 'Prompt',
  uploadImage: 'Upload image',
  uploadVideo: 'Upload video',
  imageGen: 'Image gen',
  videoGen: 'Video gen',
}

/** Output port kind produced by each node type. */
export const NODE_OUTPUT_KIND: Record<PowerNodeKind, PortKind> = {
  prompt: 'text',
  uploadImage: 'image',
  uploadVideo: 'video',
  imageGen: 'image',
  videoGen: 'video',
}

/** Input ports accepted by each node type (media kinds; text is always separate). */
export const NODE_INPUT_KINDS: Record<PowerNodeKind, PortKind[]> = {
  prompt: [],
  uploadImage: [],
  uploadVideo: [],
  imageGen: ['text', 'image'],
  videoGen: ['text', 'image', 'video'],
}

const REFERENCE_HANDLE_RE = /^ref-(\d+)$/

export function isReferenceHandle(handle: string | null | undefined): boolean {
  return typeof handle === 'string' && REFERENCE_HANDLE_RE.test(handle)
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

export function createPowerNodeData(kind: PowerNodeKind, label?: string): PowerNodeData {
  return {
    kind,
    label: label ?? POWER_NODE_KIND_LABEL[kind],
    text: '',
    status: 'idle',
    previewUrl: null,
    generationId: null,
    modelId: null,
    options: {},
    mode: null,
    catalogId: null,
    referenceSlotCount: kind === 'imageGen' || kind === 'videoGen' ? DEFAULT_REFERENCE_SLOT_COUNT : 0,
    durationSec: null,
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
  return false
}
