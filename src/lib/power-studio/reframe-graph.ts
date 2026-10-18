/**
 * ENG-1249 — the Reframe template: an Upload video block wired into a Reframe block. Drop a clip,
 * pick a shape, then wire the result into any next block.
 */
import {
  createDataFromCatalogEntry,
  findCatalogEntry,
} from '@/components/power-studio/power-studio-catalog'
import { GRAPH_STATE_VERSION, type PowerGraphState } from '@/lib/power-studio/graph-state'

export const REFRAME_TEMPLATE_ID = 'reframe'
export const REFRAME_TEMPLATE_NAME = 'Reframe'

export function reframeTemplateEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.NEXT_PUBLIC_VIDEO_REFRAME_ENABLED === 'true'
}

/** The two Reframe blocks, before a clip is chosen. Null while the Reframe block is switched off. */
export function reframeBoardGraph(): PowerGraphState | null {
  const upload = findCatalogEntry('tool-upload-video')
  const reframe = findCatalogEntry('tool-reframe')
  if (!upload || !reframe) return null
  const reframeData = createDataFromCatalogEntry(reframe)
  reframeData.options = { reframeMode: 'crop_follow', reframeRatio: '9:16', reframeResolution: '720p' }
  return {
    version: GRAPH_STATE_VERSION,
    nodes: [
      { id: 'upload-1', type: 'uploadVideo', position: { x: 40, y: 120 }, data: createDataFromCatalogEntry(upload) },
      { id: 'reframe-1', type: 'reframe', position: { x: 420, y: 80 }, data: reframeData },
    ],
    edges: [
      { id: 'e-clip-reframe', source: 'upload-1', target: 'reframe-1', sourceHandle: 'video', targetHandle: 'video' },
    ],
  }
}
