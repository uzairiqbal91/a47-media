import { describe, expect, it, vi } from 'vitest'
import {
  imageRunErrorMessage,
  resolveImageRunRequest,
  resolvePromptForNode,
  runImageGeneration,
  uploadImageReference,
} from './power-studio-run-image'
import type { PowerNodeData } from './power-studio-graph'
import { HEIC_TOO_BIG_MESSAGE, HEIC_UPLOAD_MAX_BYTES } from '@/lib/media/heic-shared'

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
        count: 1,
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

describe('Scale chart run (ENG-1191)', () => {
  const chart = (options = {}) =>
    node('chart', { kind: 'imageGen', modelId: 'gpt-image-2.5-sunburst', catalogId: 'image-scale-chart', referenceSlotCount: 2, options })
  const person = node('person', { kind: 'uploadImage', previewUrl: 'https://cdn/person.jpg', status: 'done' })
  const product = node('product', {
    kind: 'uploadImage',
    previewUrl: 'https://cdn/backpack.jpg',
    status: 'done',
    options: { heightCm: 46.5, widthCm: 29, depthCm: 17.5, sizeSource: 'text' },
  })
  // Wired product first on purpose: the person must still be image 1.
  const edges = [
    { id: 'e2', source: 'product', target: 'chart', targetHandle: 'ref-2' },
    { id: 'e1', source: 'person', target: 'chart', targetHandle: 'ref-1' },
  ]

  it('writes its own prompt and asks Sunburst for 2 square takes at medium quality, person first', () => {
    const resolved = resolveImageRunRequest('chart', [chart({ productName: 'backpack' }), person, product], edges)
    expect(resolved.ok).toBe(true)
    if (!resolved.ok) return
    expect(resolved.request).toMatchObject({
      model: 'gpt-image-2.5-sunburst',
      quality: 'medium',
      gpt_size: '1:1',
      count: 2,
      reference_image_urls: ['https://cdn/person.jpg', 'https://cdn/backpack.jpg'],
      scaleChart: { productName: 'backpack', pose: 'worn', personHeightCm: 175 },
    })
    expect(resolved.request.prompt).toContain('46.5 cm tall, 29 cm wide and 17.5 cm deep')
  })

  it('needs both a person and a product', () => {
    const resolved = resolveImageRunRequest('chart', [chart(), person, product], [edges[1]])
    expect(resolved.ok).toBe(false)
    if (resolved.ok) return
    expect(resolved.error.code).toBe('scale_chart_inputs')
  })

  it('needs a size, and says where to add it', () => {
    const bare = node('product', { kind: 'uploadImage', previewUrl: 'https://cdn/backpack.jpg', status: 'done' })
    const resolved = resolveImageRunRequest('chart', [chart(), person, bare], edges)
    expect(resolved.ok).toBe(false)
    if (resolved.ok) return
    expect(imageRunErrorMessage(resolved.error)).toMatch(/real size/)
  })
})

describe('Character lock run (ENG-1190)', () => {
  // A person who answered step 1 (Human) and nothing else: runs on the defaults.
  const lock = (options = {}) =>
    node('lock', {
      kind: 'imageGen',
      modelId: 'gpt-image-2.5-flare',
      catalogId: 'image-character-lock',
      referenceSlotCount: 0,
      options: { characterType: 'human', ...options },
    })

  it('will not run before step 1 is answered, so nobody pays for a default person', () => {
    const bare = node('lock', { kind: 'imageGen', modelId: 'gpt-image-2.5-flare', catalogId: 'image-character-lock', referenceSlotCount: 0 })
    const resolved = resolveImageRunRequest('lock', [bare], [])
    expect(resolved.ok).toBe(false)
    if (resolved.ok) return
    expect(resolved.error.code).toBe('character_lock_unanswered')
    expect(imageRunErrorMessage(resolved.error)).toBe('Answer the Character lock questions first.')
  })

  it('writes its own prompt from the form and asks Flare for 2 wide takes, with no pictures in', () => {
    const resolved = resolveImageRunRequest('lock', [lock({ characterGender: 'man', characterHair: 'red curls' })], [])
    expect(resolved.ok).toBe(true)
    if (!resolved.ok) return
    expect(resolved.request).toMatchObject({
      model: 'gpt-image-2.5-flare',
      quality: 'medium',
      gpt_size: '16:9',
      size: '16:9',
      count: 2,
      reference_image_urls: [],
    })
    expect(resolved.request.prompt).toContain('a man')
    expect(resolved.request.prompt).toContain('hair: red curls')
  })

  it('will not run an animal until the user says which animal', () => {
    const resolved = resolveImageRunRequest('lock', [lock({ characterType: 'animal' })], [])
    expect(resolved.ok).toBe(false)
    if (resolved.ok) return
    expect(resolved.error.code).toBe('character_lock_incomplete')
    expect(imageRunErrorMessage(resolved.error)).toMatch(/say what your character is/)
  })

  it('wraps a "Describe it yourself" text in the fixed sheet layout', () => {
    const resolved = resolveImageRunRequest(
      'lock',
      [lock({ characterType: 'custom', characterStyle: 'cartoon', characterDescription: 'A tall robot chef with a red apron.' })],
      [],
    )
    expect(resolved.ok).toBe(true)
    if (!resolved.ok) return
    expect(resolved.request.prompt).toContain('The character: A tall robot chef with a red apron.')
    expect(resolved.request.prompt).toContain('front view, right side profile, and back view')
    expect(resolved.request.prompt).toContain('not a real or famous person')
    expect(resolved.request).toMatchObject({ model: 'gpt-image-2.5-flare', gpt_size: '16:9', count: 2 })
  })

  it('will not run "Describe it yourself" with an empty box', () => {
    const resolved = resolveImageRunRequest('lock', [lock({ characterType: 'custom', characterDescription: '   ' })], [])
    expect(resolved.ok).toBe(false)
  })

  it('draws an alien in 3D when the answers say so', () => {
    const resolved = resolveImageRunRequest('lock', [lock({ characterType: 'creature', characterKind: 'alien', characterStyle: '3d' })], [])
    expect(resolved.ok && resolved.request.prompt).toContain('The character: an alien')
  })

  it('ignores the block text box, so a stray prompt cannot replace the sheet', () => {
    const resolved = resolveImageRunRequest('lock', [lock()].map(n => ({ ...n, data: { ...n.data, text: 'a cat' } })), [])
    expect(resolved.ok && resolved.request.prompt).toContain('Character reference sheet')
  })

  it('sends its 2 takes as 2 GPT requests', async () => {
    const resolved = resolveImageRunRequest('lock', [lock()], [])
    if (!resolved.ok) throw new Error('expected ok')
    const fetchImpl = vi.fn(async () =>
      new Response(JSON.stringify({ images: [{ id: 'g', status: 'completed', image_url: 'https://cdn/sheet.png' }] }), { status: 200 }),
    )
    const result = await runImageGeneration(resolved.request, fetchImpl as unknown as typeof fetch)
    expect(fetchImpl).toHaveBeenCalledTimes(2)
    expect(result.ok && result.images).toHaveLength(2)
    const body = JSON.parse((fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].body as string)
    expect(body).toMatchObject({ model: 'gpt-image-2.5-flare', gpt_size: '16:9', count: 1 })
  })

  it('stops with "not enough usage left" and keeps nothing when the user has no usage left', async () => {
    const resolved = resolveImageRunRequest('lock', [lock()], [])
    if (!resolved.ok) throw new Error('expected ok')
    const fetchImpl = vi.fn(async () =>
      new Response(JSON.stringify({ error: 'Not enough usage left. 1 image(s) need $0.14.' }), { status: 402 }),
    )
    const result = await runImageGeneration(resolved.request, fetchImpl as unknown as typeof fetch)
    expect(result).toMatchObject({ ok: false, code: 'insufficient_credits' })
    expect(!result.ok && result.message).toMatch(/Not enough usage left/)
  })
})

describe('runImageGeneration', () => {
  it('keeps every finished take of a batch', async () => {
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        images: [
          { id: 'gen-1', status: 'completed', image_url: 'https://cdn/1.png' },
          { id: 'gen-2', status: 'failed', error_message: 'nope' },
          { id: 'gen-3', status: 'completed', image_url: 'https://cdn/3.png' },
        ],
      }),
    })
    const result = await runImageGeneration(
      { prompt: 'p', model: 'seedream-pro', quality: 'medium', gpt_size: '1:1', size: '2K', reference_image_urls: [], count: 2 },
      fetchImpl as unknown as typeof fetch,
    )
    expect(result.ok && result.images.map(image => image.generationId)).toEqual(['gen-1', 'gen-3'])
    expect(JSON.parse(fetchImpl.mock.calls[0][1].body).count).toBe(2)
  })

  // ENG-1191 — the route makes one GPT image per request, so 2 Sunburst takes are 2 requests.
  const sunburst = { prompt: 'p', model: 'gpt-image-2.5-sunburst' as const, quality: 'medium' as const, gpt_size: '1:1' as const, size: '1:1', reference_image_urls: [], count: 2 }
  const reply = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body })

  it('sends 2 GPT takes as 2 requests of one image and keeps both', async () => {
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(reply({ images: [{ id: 'gen-1', status: 'completed', image_url: 'https://cdn/1.png' }] }))
      .mockResolvedValueOnce(reply({ images: [{ id: 'gen-2', status: 'completed', image_url: 'https://cdn/2.png' }] }))
    const result = await runImageGeneration(sunburst, fetchImpl as unknown as typeof fetch)
    expect(fetchImpl).toHaveBeenCalledTimes(2)
    expect(fetchImpl.mock.calls.map(call => JSON.parse(call[1].body).count)).toEqual([1, 1])
    expect(result.ok && result.images.map(image => image.generationId)).toEqual(['gen-1', 'gen-2'])
  })

  it('keeps the take that worked when the other GPT request fails', async () => {
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(reply({ error: 'boom' }, 500))
      .mockResolvedValueOnce(reply({ images: [{ id: 'gen-2', status: 'completed', image_url: 'https://cdn/2.png' }] }))
    const result = await runImageGeneration(sunburst, fetchImpl as unknown as typeof fetch)
    expect(result.ok && result.images.map(image => image.generationId)).toEqual(['gen-2'])
  })

  it('reports a credit shortfall when no GPT take could start', async () => {
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(reply({ error: 'boom' }, 500))
      .mockResolvedValueOnce(reply({ error: 'Insufficient credits' }, 402))
    const result = await runImageGeneration(sunburst, fetchImpl as unknown as typeof fetch)
    expect(result).toMatchObject({ ok: false, code: 'insufficient_credits' })
  })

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
        count: 1,
      },
      fetchImpl as unknown as typeof fetch,
    )
    expect(result).toEqual({
      ok: true,
      imageUrl: 'https://cdn/out.png',
      generationId: 'gen-1',
      images: [{ url: 'https://cdn/out.png', generationId: 'gen-1' }],
    })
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

  it('stops a HEIC photo over 4 MB before uploading, saying what to do (ENG-1117)', async () => {
    const fetchImpl = vi.fn()
    const file = new File([new Uint8Array(HEIC_UPLOAD_MAX_BYTES + 1)], 'IMG_0001.HEIC', { type: 'image/heic' })
    expect(await uploadImageReference(file, fetchImpl as unknown as typeof fetch)).toEqual({ ok: false, message: HEIC_TOO_BIG_MESSAGE })
    expect(fetchImpl).not.toHaveBeenCalled()
  })
})
