/**
 * ENG-824 — Product hero set-canvas template.
 * Product photo (@Image 1) + locked pack-shot prompt + Seedance 2.5 (no person / no speech).
 */

import { starterProductHeroPlan } from '@/lib/ai/product-hero-brief'
import { GRAPH_STATE_VERSION, type PowerGraphState } from '@/lib/power-studio/graph-state'
import { catalogNode } from '@/lib/power-studio/templates/catalog-node'

export const PRODUCT_HERO_TEMPLATE_ID = 'product_hero' as const
export const PRODUCT_HERO_TEMPLATE_NAME = 'Product Hero'

const PRODUCT_HERO_DEFAULT_DURATION_SEC = 5

export function productHeroStarterPromptText(): string {
  return starterProductHeroPlan().prompt
}

export function buildProductHeroGraphState(opts?: {
  promptText?: string
  durationSec?: number
  ratio?: '9:16' | '1:1'
}): PowerGraphState {
  const durationSec = opts?.durationSec ?? PRODUCT_HERO_DEFAULT_DURATION_SEC
  const ratio = opts?.ratio ?? '9:16'
  const promptText = opts?.promptText ?? productHeroStarterPromptText()

  const product = catalogNode('tool-upload-image', 'uploadImage-product', { x: 40, y: 140 }, {
    label: 'Product photo',
  })
  const prompt = catalogNode('tool-prompt', 'prompt-hero', { x: 320, y: 140 }, {
    label: 'Product hero prompt',
    text: promptText,
  })
  const video = catalogNode('video-seedance-2-5', 'videoGen-hero', { x: 680, y: 120 }, {
    label: 'Seedance 2.5',
    referenceSlotCount: 1,
    options: {
      ratio,
      duration: durationSec,
      resolution: '480p',
      quantity: 1,
      generateAudio: false,
    },
  })

  return {
    version: GRAPH_STATE_VERSION,
    nodes: [product, prompt, video],
    edges: [
      {
        id: 'e-prompt-video',
        source: 'prompt-hero',
        target: 'videoGen-hero',
        sourceHandle: 'text',
        targetHandle: 'text',
      },
      {
        id: 'e-product-ref1',
        source: 'uploadImage-product',
        target: 'videoGen-hero',
        sourceHandle: 'image',
        targetHandle: 'ref-1',
      },
    ],
  }
}

export const PRODUCT_HERO_GRAPH_STATE: PowerGraphState = buildProductHeroGraphState()

export type ProductHeroProjectSnapshot = {
  promptText?: string
  durationSec?: number
  ratio?: '9:16' | '1:1'
  productPreviewUrl?: string | null
  videoPreviewUrl?: string | null
  videoGenerationId?: string | null
}

export function createProjectFromProductHeroSnapshot(
  snapshot: ProductHeroProjectSnapshot = {},
): PowerGraphState {
  const graph = buildProductHeroGraphState({
    promptText: snapshot.promptText,
    durationSec: snapshot.durationSec,
    ratio: snapshot.ratio,
  })
  const productUrl =
    typeof snapshot.productPreviewUrl === 'string' ? snapshot.productPreviewUrl.trim() : ''
  const videoUrl =
    typeof snapshot.videoPreviewUrl === 'string' ? snapshot.videoPreviewUrl.trim() : ''
  const generationId =
    typeof snapshot.videoGenerationId === 'string' ? snapshot.videoGenerationId.trim() : ''

  return {
    ...graph,
    nodes: graph.nodes.map(node => {
      if (node.id === 'uploadImage-product' && productUrl) {
        return {
          ...node,
          data: { ...node.data, previewUrl: productUrl.slice(0, 4_000), status: 'done' as const },
        }
      }
      if (node.id === 'videoGen-hero' && videoUrl) {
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
