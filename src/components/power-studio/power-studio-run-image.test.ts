import { describe, expect, it, vi } from 'vitest'
import {
  imageRunErrorMessage,
  resolveImageRunRequest,
  resolvePromptForNode,
  runImageGeneration,
  uploadImageReference,
} from './power-studio-run-image'
import type { PowerNodeData } from './power-studio-graph'

function node(id: string, partial: Partial<PowerNodeData> & Pick<PowerNodeData, 'kind'>): {
  id: string
  data: PowerNodeData
} {
  return {
    id,
    data: {
      label: id,
      text: '',
      status: 'idle',
      previewUrl: null,
      generationId: null,
      modelId: null,
      options: {},
      mode: null,
      catalogId: null,
      referenceSlotCount: partial.kind === 'imageGen' || partial.kind === 'videoGen' ? 1 : 0,
      durationSec: null,
      outputVersions: [],
      outputLayout: 'row',
      outputRuns: [],
      activeOutputRunId: null,
      pendingGenerationIds: [],
      runStartedAt: null,
      runProblem: null,
      uploadError: null,
      ...partial,
    },
  }
}

describe('resolvePromptForNode', () => {
  it('prefers the cube’s own text', () => {
    const nodes = [
      node('img', { kind: 'imageGen', text: ' on cube ', modelId: 'gpt-image-2.5-flare' }),
      node('p', { kind: 'prompt', text: 'from wire' }),
    ]
    const edges = [{ id: 'e1', source: 'p', target: 'img', targetHandle: 'text' }]
    expect(resolvePromptForNode('img', nodes, edges)).toBe('on cube')
  })

  it('falls back to wired prompt text', () => {
    const nodes = [
      node('img', { kind: 'imageGen', text: '  ', modelId: 'seedream' }),
      node('p', { kind: 'prompt', text: ' wired prompt ' }),
    ]
    const edges = [{ id: 'e1', source: 'p', target: 'img', targetHandle: 'text' }]
    expect(resolvePromptForNode('img', nodes, edges)).toBe('wired prompt')
  })
})

describe('resolveImageRunRequest', () => {
  it('builds a GPT Image 2.5 Flare body with optional refs', () => {
    const nodes = [
      node('img', {
        kind: 'imageGen',
        text: 'a cat',
        modelId: 'gpt-image-2.5-flare',
        options: { quality: 'high', size: '16:9' },
      }),
      node('up', {
        kind: 'uploadImage',
        previewUrl: 'https://example.supabase.co/storage/v1/object/sign/ai-generated-images/u/ref.png',
      }),
    ]
    const edges = [{ id: 'e1', source: 'up', target: 'img', targetHandle: 'ref-1' }]
    const resolved = resolveImageRunRequest('img', nodes, edges)
    expect(resolved).toEqual({
      ok: true,
      request: {
        prompt: 'a cat',
        model: 'gpt-image-2.5-flare',
        quality: 'high',
        gpt_size: '16:9',
        size: '16:9',
        reference_image_urls: [
          'https://example.supabase.co/storage/v1/object/sign/ai-generated-images/u/ref.png',
        ],
      },
    })
  })

  it('still resolves legacy image-handle wires', () => {
    const nodes = [
      node('img', { kind: 'imageGen', text: 'a cat', modelId: 'gpt-image-2.5-flare' }),
      node('up', {
        kind: 'uploadImage',
        previewUrl: 'https://example.supabase.co/storage/v1/object/sign/ai-generated-images/u/ref.png',
      }),
    ]
    const edges = [{ id: 'e1', source: 'up', target: 'img', targetHandle: 'image' }]
    const resolved = resolveImageRunRequest('img', nodes, edges)
    expect(resolved.ok && resolved.request.reference_image_urls).toEqual([
      'https://example.supabase.co/storage/v1/object/sign/ai-generated-images/u/ref.png',
    ])
  })

  it('passes Nano Banana the chosen aspect ratio', () => {
    const nodes = [
      node('img', {
        kind: 'imageGen',
        text: 'a poster',
        modelId: 'nano-banana-pro',
        options: { size: '9:16' },
      }),
    ]
    const resolved = resolveImageRunRequest('img', nodes, [])
    expect(resolved.ok && resolved.request.size).toBe('9:16')
    expect(resolved.ok && resolved.request.gpt_size).toBe('9:16')
  })

  it('uses 2K size for Seedream', () => {
    const nodes = [node('img', { kind: 'imageGen', text: 'city', modelId: 'seedream' })]
    const resolved = resolveImageRunRequest('img', nodes, [])
    expect(resolved.ok && resolved.request.size).toBe('2K')
  })

  it('rejects blob references', () => {
    const nodes = [
      node('img', { kind: 'imageGen', text: 'x', modelId: 'seedream' }),
      node('up', { kind: 'uploadImage', previewUrl: 'blob:http://localhost/1' }),
    ]
    const edges = [{ id: 'e1', source: 'up', target: 'img', targetHandle: 'image' }]
    const resolved = resolveImageRunRequest('img', nodes, edges)
    expect(resolved.ok).toBe(false)
    if (!resolved.ok) {
      expect(resolved.error.code).toBe('blob_reference')
      expect(imageRunErrorMessage(resolved.error)).toMatch(/finish storing/)
    }
  })
})

describe('runImageGeneration', () => {
  it('POSTs client_source power-studio and returns the image url', async () => {
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        images: [{ id: 'gen-1', status: 'completed', image_url: 'https://cdn/out.png' }],
      }),
    })
    const result = await runImageGeneration(
      {
        prompt: 'hello',
        model: 'gpt-image-2.5-flare',
        quality: 'medium',
        gpt_size: '1:1',
        size: '1:1',
        reference_image_urls: [],
      },
      fetchImpl as unknown as typeof fetch,
    )
    expect(result).toEqual({ ok: true, imageUrl: 'https://cdn/out.png', generationId: 'gen-1' })
    expect(fetchImpl).toHaveBeenCalledWith(
      '/api/v1/ai-images',
      expect.objectContaining({
        method: 'POST',
        body: expect.stringContaining('"client_source":"power-studio"'),
      }),
    )
  })
})

describe('uploadImageReference', () => {
  it('posts multipart file and returns url', async () => {
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ url: 'https://cdn/ref.png' }),
    })
    const file = new File(['x'], 'a.png', { type: 'image/png' })
    const result = await uploadImageReference(file, fetchImpl as unknown as typeof fetch)
    expect(result).toEqual({ ok: true, url: 'https://cdn/ref.png' })
    expect(fetchImpl).toHaveBeenCalledWith(
      '/api/v1/ai-images/upload-reference',
      expect.objectContaining({ method: 'POST' }),
    )
  })
})
