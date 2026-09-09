import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/ai/ai-image-models', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/ai/ai-image-models')>()),
  isAllowedImageHost: (url: string) => url.startsWith('https://allowed.example/'),
}))

import { decomposeSeedreamImage, parseSeedreamLayerResponse } from './seedream-layer-decomposition'

const base = { url: 'https://allowed.example/base.png', size: '1024x1024', output_format: 'png', z_index: 0 }
const layer = {
  url: 'https://allowed.example/layer.png', size: '512x512', output_format: 'png', z_index: 1,
  bounding_box: { absolute: [10, 20, 510, 520], normalized: [10, 20, 500, 510] },
}

describe('parseSeedreamLayerResponse', () => {
  it('parses and orders a complete decomposition', () => {
    const result = parseSeedreamLayerResponse({ data: [{ ...layer, z_index: 2 }, base, { ...layer, z_index: 1 }], usage: { generated_images: 3 } })
    expect(result.base.zIndex).toBe(0)
    expect(result.layers.map(item => item.zIndex)).toEqual([1, 2])
    expect(result.usage?.generatedImages).toBe(3)
  })

  it.each([
    ['missing base', [layer]],
    ['duplicate index', [base, layer, { ...layer }]],
    ['missing layer bbox', [base, { ...layer, bounding_box: undefined }]],
    ['malformed bbox', [base, { ...layer, bounding_box: { absolute: [50, 20, 10, 30], normalized: [0, 0, 500, 500] } }]],
    ['blocked URL', [base, { ...layer, url: 'https://evil.example/layer.png' }]],
  ])('rejects %s', (_label, data) => {
    expect(() => parseSeedreamLayerResponse({ data })).toThrow(/Invalid Seedream layer response/)
  })
})

describe('decomposeSeedreamImage', () => {
  beforeEach(() => { process.env.BYTEPLUS_MODELARK_API_KEY = 'test-key' })

  it('rejects multiple images before fetch', async () => {
    const fetchImpl = vi.fn()
    await expect(decomposeSeedreamImage({ imageUrls: ['a', 'b'], timeoutMs: 1000, fetchImpl })).rejects.toThrow(/exactly one/)
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('sends the dedicated decomposition contract and permits an empty prompt', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ data: [base, layer] }), { status: 200 }))
    await decomposeSeedreamImage({ imageUrls: ['https://source.example/input.png'], timeoutMs: 1000, fetchImpl })
    const init = fetchImpl.mock.calls[0]![1] as RequestInit
    expect(JSON.parse(String(init.body))).toMatchObject({
      image: 'https://source.example/input.png', layer_decomposition: true, size: 'auto',
      response_format: 'url', output_format: 'png', watermark: false,
    })
    expect(JSON.parse(String(init.body))).not.toHaveProperty('prompt')
  })

  it('classifies definitive provider rejection separately from an unknown submission', async () => {
    const rejected = vi.fn<typeof fetch>(async () => new Response('moderated', { status: 400 }))
    await expect(decomposeSeedreamImage({ imageUrls: ['https://source.example/input.png'], timeoutMs: 1000, fetchImpl: rejected }))
      .rejects.toMatchObject({ outcome: 'rejected' })

    const disconnected = vi.fn<typeof fetch>(async () => { throw new Error('socket closed') })
    await expect(decomposeSeedreamImage({ imageUrls: ['https://source.example/input.png'], timeoutMs: 1000, fetchImpl: disconnected }))
      .rejects.toMatchObject({ outcome: 'unknown' })
  })
})
