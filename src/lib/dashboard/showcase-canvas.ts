import { SEEDANCE_25_REFERENCE_CATALOG_ID } from '@/components/power-studio/power-studio-catalog'
import { GRAPH_STATE_VERSION, type PowerGraphState } from '@/lib/power-studio/graph-state'
import { catalogNode } from '@/lib/power-studio/templates/catalog-node'
import {
  SEEDANCE_RATIOS,
  SHOWCASE_IMAGE_CAP,
  showcaseVideoDuration,
} from '@/lib/dashboard/showcase-intake'

function httpsImage(url: string): boolean {
  if (!url.startsWith('https://')) return false
  const path = url.split('?')[0]?.toLowerCase() ?? ''
  return !path.endsWith('.mp4') && !path.endsWith('.webm') && !path.endsWith('.mov')
}

/**
 * Reviewer or customer canvas. The video block stays empty so Run is their own take.
 * Their clip, our 480p, our 1080p, and the logo are not nodes.
 * A null sheet is a post with no reference image: the image slot is left empty for staff to fill.
 */
export function buildShowcaseCanvasGraph(input: {
  prompt: string
  sheetUrl: string | null
  extraUrls: string[]
  ratio: string | null
  duration: number | null
  generateAudio: boolean
}): PowerGraphState {
  const sheetUrl = input.sheetUrl?.trim() ?? null
  if (sheetUrl !== null && !httpsImage(sheetUrl)) throw new Error('Character sheet must be our stored image')
  const extras = sheetUrl === null
    ? []
    : input.extraUrls
      .map((url) => url.trim())
      .filter((url) => httpsImage(url) && url !== sheetUrl)
      .slice(0, SHOWCASE_IMAGE_CAP - 1)
  const pictures = sheetUrl === null ? [null] : [sheetUrl, ...extras]
  const ratio = input.ratio && SEEDANCE_RATIOS.has(input.ratio) ? input.ratio : '16:9'
  const uploads = pictures.map((url, index) => catalogNode(
    'tool-upload-image',
    index === 0 ? 'upload-sheet' : `upload-extra-${index + 1}`,
    { x: 40, y: 40 + index * 200 },
    url === null
      ? { label: 'Your character image' }
      : {
          label: index === 0 ? 'Character sheet' : `Picture ${index + 1}`,
          previewUrl: url.slice(0, 4_000),
          status: 'done',
        },
  ))
  const prompt = catalogNode('tool-prompt', 'prompt-showcase', { x: 360, y: 80 }, {
    label: 'Prompt',
    text: input.prompt.slice(0, 5_000),
  })
  const video = catalogNode(SEEDANCE_25_REFERENCE_CATALOG_ID, 'video-showcase', { x: 720, y: 80 }, {
    label: 'Seedance 2.5',
    referenceSlotCount: pictures.length,
    options: {
      ratio,
      duration: showcaseVideoDuration(input.duration),
      resolution: '480p',
      quantity: 1,
      generateAudio: input.generateAudio,
    },
  })
  return {
    version: GRAPH_STATE_VERSION,
    nodes: [...uploads, prompt, video],
    edges: [
      {
        id: 'e-prompt-video',
        source: 'prompt-showcase',
        target: 'video-showcase',
        sourceHandle: 'text',
        targetHandle: 'text',
      },
      ...pictures.map((_, index) => ({
        id: `e-picture-${index + 1}`,
        source: index === 0 ? 'upload-sheet' : `upload-extra-${index + 1}`,
        target: 'video-showcase',
        sourceHandle: 'image',
        targetHandle: `ref-${index + 1}`,
      })),
    ],
  }
}
