import { describe, expect, it } from 'vitest'
import { parseGraphStateInput } from '@/lib/power-studio/graph-state'
import {
  UGC_AD_GRAPH_STATE,
  UGC_AD_TEMPLATE_ID,
  buildUgcAdGraphState,
  createProjectFromUgcSnapshot,
  ugcAdStarterPromptText,
} from './ugc-ad'
import { resolvePowerStudioTemplate } from './index'

describe('UGC Ad template seed', () => {
  it('registers ugc_ad and parses as valid graph_state', () => {
    const seed = resolvePowerStudioTemplate(UGC_AD_TEMPLATE_ID)
    expect(seed?.name).toBe('UGC Ad')
    const parsed = parseGraphStateInput(UGC_AD_GRAPH_STATE)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.state.nodes).toHaveLength(5)
    expect(parsed.state.edges).toHaveLength(6)
  })

  it('wires person → ref-1, Scale chart → ref-2, product → ref-3, prompt → text on Seedance', () => {
    const graph = buildUgcAdGraphState()
    const kinds = Object.fromEntries(graph.nodes.map(n => [n.id, n.data.kind]))
    expect(kinds).toMatchObject({
      'uploadImage-person': 'uploadImage',
      'uploadImage-product': 'uploadImage',
      'prompt-ugc': 'prompt',
      'videoGen-ugc': 'videoGen',
    })
    expect(graph.nodes.some(n => n.data.kind === 'uploadVideo')).toBe(false)

    const personImage = graph.nodes.find(n => n.id === 'uploadImage-person')!
    const productImage = graph.nodes.find(n => n.id === 'uploadImage-product')!
    const prompt = graph.nodes.find(n => n.id === 'prompt-ugc')!
    expect(personImage.data.label).toBe('Upload image')
    expect(personImage.data.previewUrl).toBeNull()
    expect(personImage.data.status).toBe('idle')
    expect(productImage.data.label).toBe('Upload image')
    expect(productImage.data.previewUrl).toBeNull()
    expect(productImage.data.status).toBe('idle')
    expect(prompt.data.label).toBe('Prompt')
    expect(prompt.data.text).toBe('')

    const video = graph.nodes.find(n => n.id === 'videoGen-ugc')!
    expect(video.data.modelId).toBe('seedance-2-5')
    expect(video.data.referenceSlotCount).toBe(3)
    expect(video.data.options).toMatchObject({
      ratio: '9:16',
      duration: 12,
      resolution: '480p',
      quantity: 1,
    })

    expect(graph.edges).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          source: 'prompt-ugc',
          target: 'videoGen-ugc',
          targetHandle: 'text',
        }),
        expect.objectContaining({
          source: 'uploadImage-person',
          target: 'videoGen-ugc',
          sourceHandle: 'image',
          targetHandle: 'ref-1',
        }),
        expect.objectContaining({
          source: 'imageGen-scale-chart',
          target: 'videoGen-ugc',
          sourceHandle: 'image',
          targetHandle: 'ref-2',
        }),
        expect.objectContaining({
          source: 'uploadImage-product',
          target: 'videoGen-ugc',
          sourceHandle: 'image',
          targetHandle: 'ref-3',
        }),
      ]),
    )
  })

  it('places the Scale chart with the person and product wired in (ENG-1191)', () => {
    const graph = buildUgcAdGraphState()
    const chart = graph.nodes.find(n => n.id === 'imageGen-scale-chart')!
    expect(chart.data).toMatchObject({ kind: 'imageGen', catalogId: 'image-scale-chart', modelId: 'gpt-image-2.5-sunburst', referenceSlotCount: 2 })
    expect(graph.edges).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ source: 'uploadImage-person', target: 'imageGen-scale-chart', targetHandle: 'ref-1' }),
        expect.objectContaining({ source: 'uploadImage-product', target: 'imageGen-scale-chart', targetHandle: 'ref-2' }),
      ]),
    )
    expect(graph.edges.some(e => e.source === 'uploadImage-product' && e.targetHandle === 'ref-2' && e.target === 'videoGen-ugc')).toBe(false)
  })

  it('gives the Scale chart the product name from the page', () => {
    const graph = createProjectFromUgcSnapshot({ productName: ' UA Triumph Campus Backpack ' })
    expect(graph.nodes.find(n => n.id === 'imageGen-scale-chart')!.data.options.productName).toBe('UA Triumph Campus Backpack')
  })

  it('seeds locked UGC prompt shape with @Image 1 / @Image 2', () => {
    const text = ugcAdStarterPromptText(12)
    expect(text).toContain('Vertical 9:16')
    expect(text).toContain('@Image 1')
    expect(text).toContain('@Image 2')
    expect(text).toContain('No subtitles.')
  })

  it('rejects unknown template ids', () => {
    expect(resolvePowerStudioTemplate('nope')).toBeNull()
  })

  it('createProjectFromUgcSnapshot hydrates person/product previews', () => {
    const graph = createProjectFromUgcSnapshot({
      personPreviewUrl: 'https://cdn.example/person.png',
      productPreviewUrl: 'https://cdn.example/product.png',
      promptText: 'custom prompt',
      durationSec: 10,
    })
    const person = graph.nodes.find(n => n.id === 'uploadImage-person')!
    const product = graph.nodes.find(n => n.id === 'uploadImage-product')!
    const prompt = graph.nodes.find(n => n.id === 'prompt-ugc')!
    const video = graph.nodes.find(n => n.id === 'videoGen-ugc')!
    expect(person.data.previewUrl).toBe('https://cdn.example/person.png')
    expect(person.data.status).toBe('done')
    expect(product.data.previewUrl).toBe('https://cdn.example/product.png')
    expect(prompt.data.text).toBe('custom prompt')
    expect(video.data.options.duration).toBe(10)
  })

  it('createProjectFromUgcSnapshot keeps the product size on the product block (ENG-1188)', () => {
    const graph = createProjectFromUgcSnapshot({
      productPreviewUrl: 'https://cdn.example/product.png',
      productSize: { heightCm: 46.5, widthCm: 29, depthCm: 17.5, source: 'text' },
    })
    const product = graph.nodes.find(n => n.id === 'uploadImage-product')!
    expect(product.data.options).toMatchObject({ heightCm: 46.5, widthCm: 29, depthCm: 17.5, sizeSource: 'text' })
    expect(createProjectFromUgcSnapshot({}).nodes.find(n => n.id === 'uploadImage-product')!.data.options).not.toHaveProperty('heightCm')
  })
})
