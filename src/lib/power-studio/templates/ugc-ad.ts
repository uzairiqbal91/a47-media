/**
 * Phase A / PR-4 P0 — UGC Ad set-canvas template.
 * Empty person + product upload slots, locked prompt shape (ENG-823), Seedance 2.5 draft options.
 * No DDL — writes `template_id = 'ugc_ad'` into existing `power_studio_projects`.
 */

import { buildUgcAdPrompt } from '@/lib/ai/ugc-ad-prompt'
import { GRAPH_STATE_VERSION, type PowerGraphState } from '@/lib/power-studio/graph-state'
import { catalogNode } from '@/lib/power-studio/templates/catalog-node'
import { withProductSizeOptions, type ProductSize } from '@/lib/studio/product-size'
import { SCALE_CHART_CATALOG_ID } from '@/lib/studio/scale-chart'

export const UGC_AD_TEMPLATE_ID = 'ugc_ad' as const
export const UGC_AD_TEMPLATE_NAME = 'UGC Ad'

/** Sample clips for the UGC person and product blocks. Served from /public. */
export const UGC_SAMPLE_PERSON_URL = '/power-studio/ugc/dry-hair-girl.mp4'
export const UGC_SAMPLE_PRODUCT_URL = '/power-studio/ugc/dry-hair-bottle.mp4'

/** Shown in "What happens" while it's empty. The template itself starts with no prompt. */
export const UGC_SUGGESTED_PROMPT =
  'They hold the product up to the camera, say one line about why they like it, and smile. Handheld phone shot, natural light.'

/** Default draft length for empty template (matches ENG-823 mid-range). */
const UGC_AD_DEFAULT_DURATION_SEC = 12

/** Placeholder locked prompt — user replaces lines / uploads after open. */
export function ugcAdStarterPromptText(durationSec = UGC_AD_DEFAULT_DURATION_SEC): string {
  return buildUgcAdPrompt({
    durationSec,
    personName: 'the person',
    whyFilming: 'They are filming a quick phone UGC ad.',
    tone: 'Natural and conversational.',
    personCard: 'Replace this with a short description of who they are and what they wear.',
    room: 'Their usual room at home.',
    productName: 'the product',
    slices: [
      {
        startSec: 0,
        endSec: 4,
        camera: 'Handheld medium shot.',
        action: 'They face the camera and name the problem.',
        line: 'Okay so I kept running into this…',
        emotion: 'frustrated',
        tone: 'honest',
        pace: 'natural',
      },
      {
        startSec: 4,
        endSec: 8,
        camera: 'Slight push-in toward the product.',
        action: 'They pick up the product and show the packaging.',
        line: 'This is what I switched to.',
        emotion: 'curious',
        tone: 'helpful',
        pace: 'natural',
      },
      {
        startSec: 8,
        endSec: durationSec,
        camera: 'Crooked framing, product still in shot.',
        action: 'They use the product once and react.',
        line: 'Honestly? Way better than I expected.',
        emotion: 'relieved',
        tone: 'warm',
        pace: 'natural',
      },
    ],
  })
}

export const UGC_SCALE_CHART_NODE_ID = 'imageGen-scale-chart'

/**
 * Pre-wired empty UGC board: person + product → Scale chart (ENG-1191), then person, chart and
 * product photo + Prompt → Seedance 2.5. The chart's picked take keeps the product its real size.
 */
export function buildUgcAdGraphState(opts?: {
  promptText?: string
  durationSec?: number
}): PowerGraphState {
  const durationSec = opts?.durationSec ?? UGC_AD_DEFAULT_DURATION_SEC
  const promptText = opts?.promptText ?? ''

  // Image 1 is the person. Image 2 is the Scale chart (person + product at true size), which the
  // locked UGC prompt calls the product. Image 3 is the product photo, for its exact packaging.
  // Spaced for 256 px photo blocks and 288 px gen blocks, so filled blocks never overlap.
  const person = catalogNode('tool-upload-image', 'uploadImage-person', { x: 0, y: 0 })
  const product = catalogNode('tool-upload-image', 'uploadImage-product', { x: 0, y: 400 })
  const scaleChart = catalogNode(SCALE_CHART_CATALOG_ID, UGC_SCALE_CHART_NODE_ID, { x: 320, y: 400 })
  const prompt = catalogNode('tool-prompt', 'prompt-ugc', { x: 320, y: 0 }, {
    text: promptText,
  })
  const videoGen = catalogNode('video-seedance-2-5', 'videoGen-ugc', { x: 680, y: 120 }, {
    label: 'Seedance 2.5',
    referenceSlotCount: 3,
    options: {
      ratio: '9:16',
      duration: durationSec,
      resolution: '480p',
      quantity: 1,
      generateAudio: true,
    },
  })

  return {
    version: GRAPH_STATE_VERSION,
    nodes: [person, product, scaleChart, prompt, videoGen],
    edges: [
      {
        id: 'e-prompt-video',
        source: 'prompt-ugc',
        target: 'videoGen-ugc',
        sourceHandle: 'text',
        targetHandle: 'text',
      },
      {
        id: 'e-person-ref1',
        source: 'uploadImage-person',
        target: 'videoGen-ugc',
        sourceHandle: 'image',
        targetHandle: 'ref-1',
      },
      {
        id: 'e-person-chart',
        source: 'uploadImage-person',
        target: UGC_SCALE_CHART_NODE_ID,
        sourceHandle: 'image',
        targetHandle: 'ref-1',
      },
      {
        id: 'e-product-chart',
        source: 'uploadImage-product',
        target: UGC_SCALE_CHART_NODE_ID,
        sourceHandle: 'image',
        targetHandle: 'ref-2',
      },
      {
        id: 'e-chart-ref2',
        source: UGC_SCALE_CHART_NODE_ID,
        target: 'videoGen-ugc',
        sourceHandle: 'image',
        targetHandle: 'ref-2',
      },
      {
        id: 'e-product-ref3',
        source: 'uploadImage-product',
        target: 'videoGen-ugc',
        sourceHandle: 'image',
        targetHandle: 'ref-3',
      },
    ],
  }
}

export const UGC_AD_GRAPH_STATE: PowerGraphState = buildUgcAdGraphState()

export type UgcAdProjectSnapshot = {
  promptText?: string
  durationSec?: number
  personPreviewUrl?: string | null
  productPreviewUrl?: string | null
  /** ENG-1188 — the product's real size read from its page, kept on the product block's options. */
  productSize?: ProductSize | null
  /** The product's name from its page. The Scale chart writes it into its prompt. */
  productName?: string | null
  /** Optional finished draft clip on the Seedance cube. */
  videoPreviewUrl?: string | null
  videoGenerationId?: string | null
}

/** Hydrate the UGC template from ENG-823 panel / library assets (P1–P2). */
export function createProjectFromUgcSnapshot(snapshot: UgcAdProjectSnapshot = {}): PowerGraphState {
  const graph = buildUgcAdGraphState({
    promptText: snapshot.promptText,
    durationSec: snapshot.durationSec,
  })

  const personUrl =
    typeof snapshot.personPreviewUrl === 'string' ? snapshot.personPreviewUrl.trim() : ''
  const productUrl =
    typeof snapshot.productPreviewUrl === 'string' ? snapshot.productPreviewUrl.trim() : ''
  const videoUrl =
    typeof snapshot.videoPreviewUrl === 'string' ? snapshot.videoPreviewUrl.trim() : ''
  const generationId =
    typeof snapshot.videoGenerationId === 'string' ? snapshot.videoGenerationId.trim() : ''
  const productName = typeof snapshot.productName === 'string' ? snapshot.productName.trim().slice(0, 120) : ''

  return {
    ...graph,
    nodes: graph.nodes.map(node => {
      if (node.id === 'uploadImage-person' && personUrl) {
        return {
          ...node,
          data: { ...node.data, previewUrl: personUrl.slice(0, 4_000), status: 'done' as const },
        }
      }
      if (node.id === 'uploadImage-product' && (productUrl || snapshot.productSize)) {
        const options = withProductSizeOptions(node.data.options, snapshot.productSize ?? null)
        return {
          ...node,
          data: productUrl
            ? { ...node.data, options, previewUrl: productUrl.slice(0, 4_000), status: 'done' as const }
            : { ...node.data, options },
        }
      }
      if (node.id === UGC_SCALE_CHART_NODE_ID && productName) {
        return { ...node, data: { ...node.data, options: { ...node.data.options, productName } } }
      }
      if (node.id === 'videoGen-ugc' && videoUrl) {
        return {
          ...node,
          data: {
            ...node.data,
            previewUrl: videoUrl.slice(0, 4_000),
            generationId: generationId || null,
            status: 'done' as const,
            outputVersions: generationId
              ? [{ generationId, url: videoUrl.slice(0, 4_000) }]
              : node.data.outputVersions,
          },
        }
      }
      return node
    }),
  }
}
