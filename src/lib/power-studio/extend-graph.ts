/**
 * Extend opens a canvas: one finished clip wired into Seedance as a reference video.
 * The +5 / +10 choice is the new clip's length, not extra seconds stitched on the file.
 */

import {
  createDataFromCatalogEntry,
  findCatalogEntry,
} from '@/components/power-studio/power-studio-catalog'
import { GRAPH_STATE_VERSION, type PowerGraphState } from '@/lib/power-studio/graph-state'

export const EXTEND_TEMPLATE_ID = 'extend'
export const EXTEND_LENGTHS = [5, 10] as const
export type ExtendLength = (typeof EXTEND_LENGTHS)[number]
export const EXTEND_CLIP_MIN_SEC = 2
export const EXTEND_CLIP_MAX_SEC = 15
export const EXTEND_PROMPT = 'What happens next'

export function isExtendLength(value: unknown): value is ExtendLength {
  return value === 5 || value === 10
}

/** Seedance accepts a reference video only from 2 to 15 seconds. */
export function extendClipError(durationSec: number | null | undefined): string | null {
  if (typeof durationSec !== 'number' || !Number.isFinite(durationSec)) {
    return 'This clip has no length on file, so it cannot be extended.'
  }
  if (durationSec < EXTEND_CLIP_MIN_SEC || durationSec > EXTEND_CLIP_MAX_SEC) {
    return 'This clip must be between 2 and 15 seconds to extend.'
  }
  return null
}

export function extendPromptText(raw: unknown): string {
  if (typeof raw !== 'string') return EXTEND_PROMPT
  const trimmed = raw.trim().slice(0, 5_000)
  return trimmed || EXTEND_PROMPT
}

export function buildExtendGraph(input: {
  clipUrl: string
  durationSec: number
  generationId: string
  addedSeconds: ExtendLength
  prompt?: unknown
}): PowerGraphState {
  const prompt = findCatalogEntry('tool-prompt')
  const upload = findCatalogEntry('tool-upload-video')
  const video = findCatalogEntry('video-seedance-2-5')
  if (!prompt || !upload || !video) {
    throw new Error('Power Studio catalog is missing Extend nodes')
  }

  const promptData = createDataFromCatalogEntry(prompt)
  promptData.text = extendPromptText(input.prompt)

  const uploadData = createDataFromCatalogEntry(upload)
  uploadData.status = 'done'
  uploadData.label = 'Finished clip'
  uploadData.previewUrl = input.clipUrl
  uploadData.durationSec = input.durationSec
  uploadData.generationId = input.generationId

  const videoData = createDataFromCatalogEntry(video)
  videoData.options = {
    ...videoData.options,
    duration: input.addedSeconds,
    resolution: '720p',
    quantity: 1,
  }
  videoData.referenceSlotCount = 1

  return {
    version: GRAPH_STATE_VERSION,
    nodes: [
      { id: 'prompt-1', type: 'prompt', position: { x: 40, y: 80 }, data: promptData },
      { id: 'upload-1', type: 'uploadVideo', position: { x: 40, y: 280 }, data: uploadData },
      { id: 'video-1', type: 'videoGen', position: { x: 460, y: 140 }, data: videoData },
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
