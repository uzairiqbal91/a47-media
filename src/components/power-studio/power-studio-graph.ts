/** Port kinds for typed Power Studio wires (B1). */
export type PortKind = 'text' | 'image' | 'video'

export type PowerNodeKind = 'prompt' | 'uploadImage' | 'imageGen' | 'videoGen'

export type PowerNodeStatus = 'idle' | 'running' | 'done' | 'error'

export type PowerNodeData = {
  kind: PowerNodeKind
  label: string
  /** Prompt / free text on prompt + gen nodes */
  text: string
  status: PowerNodeStatus
  /** Preview URL once a run finishes (B3); unused in B1 */
  previewUrl: string | null
}

export const POWER_NODE_KIND_LABEL: Record<PowerNodeKind, string> = {
  prompt: 'Prompt',
  uploadImage: 'Upload image',
  imageGen: 'Image gen',
  videoGen: 'Video gen',
}

/** Output port kind produced by each node type. */
export const NODE_OUTPUT_KIND: Record<PowerNodeKind, PortKind> = {
  prompt: 'text',
  uploadImage: 'image',
  imageGen: 'image',
  videoGen: 'video',
}

/** Input ports accepted by each node type (handle id = port kind for B1). */
export const NODE_INPUT_KINDS: Record<PowerNodeKind, PortKind[]> = {
  prompt: [],
  uploadImage: [],
  imageGen: ['text'],
  videoGen: ['text', 'image'],
}

export function createPowerNodeData(kind: PowerNodeKind, label?: string): PowerNodeData {
  return {
    kind,
    label: label ?? POWER_NODE_KIND_LABEL[kind],
    text: '',
    status: 'idle',
    previewUrl: null,
  }
}

/**
 * Valid wire: source output kind matches target handle (port), and target
 * actually accepts that input. Rejects self-loops.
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
  const out = NODE_OUTPUT_KIND[sourceKind]
  const accepted = NODE_INPUT_KINDS[targetKind]
  if (!accepted.includes(out)) return false
  return targetHandle === out
}
