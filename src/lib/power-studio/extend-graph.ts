/**
 * Extend opens a canvas whose Seedance block continues the uploaded clip.
 * +5 / +10 is how many new seconds Seedance adds. The result on the block is those new seconds.
 */

import {
  createDataFromCatalogEntry,
  findCatalogEntry,
} from '@/components/power-studio/power-studio-catalog'
import { GRAPH_STATE_VERSION, type PowerGraphState } from '@/lib/power-studio/graph-state'

export const EXTEND_TEMPLATE_ID = 'extend'
export const EXTEND_TEMPLATE_NAME = 'Extend +5'
export const EXTEND_LENGTHS = [5, 10] as const
export type ExtendLength = (typeof EXTEND_LENGTHS)[number]
export const EXTEND_CLIP_MIN_SEC = 0
export const EXTEND_CLIP_MAX_SEC = 30
export const EXTEND_PROMPT = 'What happens next'

export function isExtendLength(value: unknown): value is ExtendLength {
  return value === 5 || value === 10
}

/** Seedance video-extend takes a source clip of up to 30 seconds. */
export function extendClipError(durationSec: number | null | undefined): string | null {
  if (typeof durationSec !== 'number' || !Number.isFinite(durationSec) || durationSec <= 0) {
    return 'This clip has no length on file, so it cannot be extended.'
  }
  if (durationSec < 4 || durationSec > EXTEND_CLIP_MAX_SEC) {
    return 'Seedance can extend a clip between 4 and 30 seconds.'
  }
  return null
}

export function extendPromptText(raw: unknown): string {
  if (typeof raw !== 'string') return EXTEND_PROMPT
  const trimmed = raw.trim().slice(0, 5_000)
  return trimmed || EXTEND_PROMPT
}

export type ExtendNodePositions = {
  prompt?: { x: number; y: number }
  upload?: { x: number; y: number }
  video?: { x: number; y: number }
}

function finitePoint(raw: unknown): { x: number; y: number } | null {
  if (!raw || typeof raw !== 'object') return null
  const point = raw as { x?: unknown; y?: unknown }
  if (typeof point.x !== 'number' || typeof point.y !== 'number') return null
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return null
  return { x: point.x, y: point.y }
}

/** Keeps a dragged layout when Extend opens the saved canvas. */
export function parseExtendPositions(raw: unknown): ExtendNodePositions | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const record = raw as Record<string, unknown>
  const positions: ExtendNodePositions = {}
  const prompt = finitePoint(record.prompt)
  const upload = finitePoint(record.upload)
  const video = finitePoint(record.video)
  if (prompt) positions.prompt = prompt
  if (upload) positions.upload = upload
  if (video) positions.video = video
  return positions
}

/** The three real Extend blocks, before a clip is chosen. */
export function extendBoardGraph(input?: {
  addedSeconds?: ExtendLength
  prompt?: unknown
  positions?: ExtendNodePositions
}): PowerGraphState {
  const prompt = findCatalogEntry('tool-prompt')
  const upload = findCatalogEntry('tool-upload-video')
  const video = findCatalogEntry('video-seedance-2-5')
  if (!prompt || !upload || !video) {
    throw new Error('Power Studio catalog is missing Extend nodes')
  }

  const promptData = createDataFromCatalogEntry(prompt)
  promptData.text = extendPromptText(input?.prompt)

  const uploadData = createDataFromCatalogEntry(upload)

  const videoData = createDataFromCatalogEntry(video)
  videoData.options = {
    ...videoData.options,
    duration: input?.addedSeconds ?? 5,
    quantity: 1,
    extendTask: true,
  }
  videoData.referenceSlotCount = 1

  const positions = input?.positions
  return {
    version: GRAPH_STATE_VERSION,
    nodes: [
      {
        id: 'prompt-1',
        type: 'prompt',
        position: positions?.prompt ?? { x: 40, y: 80 },
        data: promptData,
      },
      {
        id: 'upload-1',
        type: 'uploadVideo',
        position: positions?.upload ?? { x: 40, y: 360 },
        data: uploadData,
      },
      {
        id: 'video-1',
        type: 'videoGen',
        position: positions?.video ?? { x: 460, y: 140 },
        data: videoData,
      },
    ],
    edges: [
      {
        id: 'e-prompt-video',
        source: 'prompt-1',
        target: 'video-1',
        sourceHandle: 'text',
        targetHandle: 'text',
      },
      {
        id: 'e-clip-video',
        source: 'upload-1',
        target: 'video-1',
        sourceHandle: 'video',
        targetHandle: 'ref-1',
      },
    ],
  }
}

/** Keep extra blocks the person added, and stamp the server-owned clip onto Upload video. */
export function applyExtendBoard(
  graph: PowerGraphState,
  input: {
    clipUrl: string
    durationSec: number
    generationId: string
    addedSeconds: ExtendLength
    prompt?: unknown
  },
): PowerGraphState {
  const ids = new Set(graph.nodes.map(node => node.id))
  if (!ids.has('prompt-1') || !ids.has('upload-1') || !ids.has('video-1')) {
    return buildExtendGraph(input)
  }
  return {
    ...graph,
    nodes: graph.nodes.map(node => {
      if (node.id === 'prompt-1') {
        return { ...node, data: { ...node.data, text: extendPromptText(input.prompt) } }
      }
      if (node.id === 'upload-1') {
        return {
          ...node,
          data: {
            ...node.data,
            status: 'done',
            label: 'Finished clip',
            previewUrl: input.clipUrl,
            durationSec: input.durationSec,
            generationId: input.generationId,
            uploadError: null,
          },
        }
      }
      if (node.id === 'video-1') {
        return {
          ...node,
          data: {
            ...node.data,
            options: { ...node.data.options, duration: input.addedSeconds },
          },
        }
      }
      return node
    }),
  }
}

export function buildExtendGraph(input: {
  clipUrl: string
  durationSec: number
  generationId: string
  addedSeconds: ExtendLength
  prompt?: unknown
  positions?: ExtendNodePositions
}): PowerGraphState {
  const graph = extendBoardGraph({
    addedSeconds: input.addedSeconds,
    prompt: input.prompt,
    positions: input.positions,
  })
  const upload = graph.nodes.find(node => node.id === 'upload-1')
  if (!upload) return graph
  upload.data = {
    ...upload.data,
    status: 'done',
    label: 'Finished clip',
    previewUrl: input.clipUrl,
    durationSec: input.durationSec,
    generationId: input.generationId,
  }
  return graph
}
