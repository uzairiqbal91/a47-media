import { describe, expect, it } from 'vitest'
import { parseGraphStateInput } from '@/lib/power-studio/graph-state'
import {
  PRODUCT_HERO_GRAPH_STATE,
  PRODUCT_HERO_TEMPLATE_ID,
  buildProductHeroGraphState,
  createProjectFromProductHeroSnapshot,
} from './product-hero'
import { resolvePowerStudioTemplate } from './index'

describe('Product Hero template seed', () => {
  it('registers product_hero and parses as valid graph_state', () => {
    const seed = resolvePowerStudioTemplate(PRODUCT_HERO_TEMPLATE_ID)
    expect(seed?.name).toBe('Product Hero')
    const parsed = parseGraphStateInput(PRODUCT_HERO_GRAPH_STATE)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.state.nodes).toHaveLength(3)
    expect(parsed.state.edges).toHaveLength(2)
  })

  it('wires product → ref-1 and prompt → text on Seedance (no person cube)', () => {
    const graph = buildProductHeroGraphState()
    expect(graph.nodes.map(n => n.id)).toEqual([
      'uploadImage-product',
      'prompt-hero',
      'videoGen-hero',
    ])
    const video = graph.nodes.find(n => n.id === 'videoGen-hero')!
    expect(video.data.modelId).toBe('seedance-2-5')
    expect(video.data.referenceSlotCount).toBe(1)
    expect(video.data.options).toMatchObject({
      ratio: '9:16',
      duration: 5,
      resolution: '480p',
      generateAudio: false,
    })
    expect(graph.edges).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          source: 'prompt-hero',
          target: 'videoGen-hero',
          targetHandle: 'text',
        }),
        expect.objectContaining({
          source: 'uploadImage-product',
          target: 'videoGen-hero',
          targetHandle: 'ref-1',
        }),
      ]),
    )
  })

  it('createProjectFromProductHeroSnapshot hydrates product preview and prompt', () => {
    const graph = createProjectFromProductHeroSnapshot({
      promptText: 'hero prompt',
      productPreviewUrl: 'https://cdn.example/product.png',
      durationSec: 5,
      ratio: '1:1',
    })
    const product = graph.nodes.find(n => n.id === 'uploadImage-product')!
    const prompt = graph.nodes.find(n => n.id === 'prompt-hero')!
    const video = graph.nodes.find(n => n.id === 'videoGen-hero')!
    expect(product.data.previewUrl).toBe('https://cdn.example/product.png')
    expect(prompt.data.text).toBe('hero prompt')
    expect(video.data.options.ratio).toBe('1:1')
  })
})
