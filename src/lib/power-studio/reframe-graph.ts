/**
 * ENG-1249 — the Reframe template: an Upload video block wired into a Reframe block (AI fill on Luma),
 * plus a Smart crop block (free, goes tall) while Smart crop is switched on. Drop a clip, run either,
 * then wire the result into any next block.
 */
import {
  createDataFromCatalogEntry,
  findCatalogEntry,
  REFRAME_CATALOG_ID,
  SMART_CROP_CATALOG_ID,
  smartCropTileEnabled,
} from '@/components/power-studio/power-studio-catalog'
import { GRAPH_STATE_VERSION, type PowerGraphState } from '@/lib/power-studio/graph-state'

export const REFRAME_TEMPLATE_ID = 'reframe'
export const REFRAME_TEMPLATE_NAME = 'Reframe'

export function reframeTemplateEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.NEXT_PUBLIC_VIDEO_REFRAME_ENABLED === 'true'
}

/** The blocks, before a clip is chosen. Null while Reframe is switched off. */
export function reframeBoardGraph(): PowerGraphState | null {
  const upload = findCatalogEntry('tool-upload-video')
  const reframe = findCatalogEntry(REFRAME_CATALOG_ID)
  if (!upload || !reframe) return null
  const crop = smartCropTileEnabled() ? findCatalogEntry(SMART_CROP_CATALOG_ID) : undefined
  const reframeData = createDataFromCatalogEntry(reframe)
  reframeData.options = { reframeMode: 'ai_fill', reframeRatio: '16:9', reframeResolution: '720p' }
  const cropData = crop ? createDataFromCatalogEntry(crop) : null
  if (cropData) cropData.options = { reframeMode: 'crop_follow', reframeRatio: '9:16' }
  return {
    version: GRAPH_STATE_VERSION,
    nodes: [
      { id: 'upload-1', type: 'uploadVideo', position: { x: 40, y: 120 }, data: createDataFromCatalogEntry(upload) },
      ...(cropData ? [{ id: 'crop-1', type: 'reframe' as const, position: { x: 420, y: -60 }, data: cropData }] : []),
      { id: 'reframe-1', type: 'reframe', position: { x: 420, y: cropData ? 260 : 80 }, data: reframeData },
    ],
    edges: [
      ...(cropData ? [{ id: 'e-clip-crop', source: 'upload-1', target: 'crop-1', sourceHandle: 'video', targetHandle: 'video' }] : []),
      { id: 'e-clip-reframe', source: 'upload-1', target: 'reframe-1', sourceHandle: 'video', targetHandle: 'video' },
    ],
  }
}
