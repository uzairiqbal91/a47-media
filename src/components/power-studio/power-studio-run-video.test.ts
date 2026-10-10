import { describe, expect, it, vi } from 'vitest'
import { createDataFromCatalogEntry, findCatalogEntry } from './power-studio-catalog'
import {
  bridgeSeedanceImageReferences,
  canvasRatioLockedAdaptive,
  ensureAiVideoReferenceImageUrl,
  hideCanvasVideoSetting,
  looksLikeAiVideoUploadUrl,
  resolveVideoRunRequest,
  runVideoGeneration,
  videoBlockShowsCamera,
  videoRunErrorMessage,
} from './power-studio-run-video'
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

describe('resolveVideoRunRequest', () => {
  it('builds a Seedance T2V request from prompt + defaults', () => {
    const entry = findCatalogEntry('video-seedance-2-5-frames')!
    const data = createDataFromCatalogEntry(entry)
    data.text = 'a cat walks'
    const nodes = [node('v', data)]
    const resolved = resolveVideoRunRequest('v', nodes, [])
    expect(resolved.ok).toBe(true)
    if (!resolved.ok) return
    expect(resolved.request.model).toBe('seedance-2-5')
    expect(resolved.request.prompt).toBe('a cat walks')
    expect(resolved.request.options.cameraMode).toBeUndefined()
    expect(resolved.request.options.cameraMove).toBeUndefined()
    expect(resolved.request.draftPreview).toBe(true)
    expect(resolved.request.options.quantity).toBe(1)
    expect(resolved.request.options.resolution).toBeDefined()
    expect(resolved.request.options.references).toBeUndefined()
  })

  it('writes one camera line when a video block picks a move', () => {
    const entry = findCatalogEntry('video-seedance-2-5-frames')!
    const data = createDataFromCatalogEntry(entry)
    data.text = 'a cat walks'
    data.options = { ...data.options, cameraMode: 'move', cameraMove: 'slow_push_in' }
    const resolved = resolveVideoRunRequest('v', [node('v', data)], [])
    expect(resolved.ok).toBe(true)
    if (!resolved.ok) return
    expect(resolved.request.prompt).toContain('a cat walks')
    expect(resolved.request.prompt).toContain('Camera: a slow, almost imperceptible push in')
    expect(resolved.request.options.cameraMode).toBeUndefined()
    expect(resolved.request.options.cameraMove).toBeUndefined()
    expect(videoBlockShowsCamera('seedance-2-5')).toBe(true)
    expect(videoBlockShowsCamera('kling-3-0-motion')).toBe(false)
    expect(videoBlockShowsCamera('genjutsu-restyle')).toBe(false)
  })

  it('runs Restyle from a clip and a style, with no prompt and no draft', () => {
    const entry = findCatalogEntry('video-genjutsu-restyle')!
    const data = createDataFromCatalogEntry(entry)
    const nodes = [
      node('v', data),
      node('vid', {
        kind: 'uploadVideo',
        previewUrl: 'https://cdn/clip.mp4',
        status: 'done',
        durationSec: 8,
      }),
    ]
    const edges = [{ id: 'e1', source: 'vid', target: 'v', targetHandle: 'video' }]
    const resolved = resolveVideoRunRequest('v', nodes, edges)
    expect(resolved.ok).toBe(true)
    if (!resolved.ok) return
    expect(resolved.request.prompt).toBe('')
    expect(resolved.request.draftPreview).toBeUndefined()
    expect(resolved.request.options.resolution).toBe('720p')
    expect(resolved.request.options.sourceDurationSec).toBe(8)
    expect(resolved.request.options.presetId).toBe(data.options.presetId)
    expect(resolved.request.options.videoUrl).toBe('https://cdn/clip.mp4')
  })

  it('marks Seedance 2.5 draftPreview when resolution is 480p', () => {
    const entry = findCatalogEntry('video-seedance-2-5-frames')!
    const data = createDataFromCatalogEntry(entry)
    data.text = 'preview me'
    expect(data.options.resolution).toBe('480p')
    const resolved = resolveVideoRunRequest('v', [node('v', data)], [])
    expect(resolved.ok).toBe(true)
    if (!resolved.ok) return
    expect(resolved.request.draftPreview).toBe(true)
  })

  it('does not draftPreview when Seedance 2.5 resolution is 720p', () => {
    const entry = findCatalogEntry('video-seedance-2-5-frames')!
    const data = createDataFromCatalogEntry(entry)
    data.text = 'full run'
    data.options = { ...data.options, resolution: '720p' }
    const resolved = resolveVideoRunRequest('v', [node('v', data)], [])
    expect(resolved.ok).toBe(true)
    if (!resolved.ok) return
    expect(resolved.request.draftPreview).toBeUndefined()
    expect(resolved.request.options.resolution).toBe('720p')
  })

  it('attaches Seedance reference images from a Reference port', () => {
    const entry = findCatalogEntry('video-seedance-2-5')!
    const data = createDataFromCatalogEntry(entry)
    data.text = 'with ref'
    const nodes = [
      node('v', data),
      node('img', { kind: 'uploadImage', previewUrl: 'https://cdn/ref.png', status: 'done' }),
    ]
    const edges = [{ id: 'e1', source: 'img', target: 'v', targetHandle: 'ref-1' }]
    const resolved = resolveVideoRunRequest('v', nodes, edges)
    expect(resolved.ok).toBe(true)
    if (!resolved.ok) return
    expect(resolved.request.options.references).toEqual([
      {
        type: 'image',
        url: 'https://cdn/ref.png',
        role: 'reference_image',
        fileName: 'ref_1.jpg',
      },
    ])
  })

  it('attaches Seedance reference video from a Reference port', () => {
    const entry = findCatalogEntry('video-seedance-2-5')!
    const data = createDataFromCatalogEntry(entry)
    data.text = 'with clip'
    const nodes = [
      node('v', data),
      node('vid', {
        kind: 'uploadVideo',
        previewUrl: 'https://cdn/clip.mp4',
        status: 'done',
        durationSec: 6,
      }),
    ]
    const edges = [{ id: 'e1', source: 'vid', target: 'v', targetHandle: 'ref-1' }]
    const resolved = resolveVideoRunRequest('v', nodes, edges)
    expect(resolved.ok).toBe(true)
    if (!resolved.ok) return
    expect(resolved.request.options.references).toEqual([
      {
        type: 'video',
        url: 'https://cdn/clip.mp4',
        role: 'reference_video',
        fileName: 'ref_video_1.mp4',
        durationSec: 6,
      },
    ])
  })

  it('tells Seedance the product’s real size, numbered in the order the images are sent (ENG-1194)', () => {
    const entry = findCatalogEntry('video-seedance-2-5')!
    const data = createDataFromCatalogEntry(entry)
    data.text = 'She holds up the bottle.'
    const nodes = [
      node('v', data),
      node('person', { kind: 'uploadImage', previewUrl: 'https://cdn/person.jpg', status: 'done' }),
      node('product', {
        kind: 'uploadImage',
        previewUrl: 'https://cdn/bottle.jpg',
        status: 'done',
        options: { heightCm: 7.3, widthCm: 4.4, depthCm: 4.5, sizeSource: 'photo' },
      }),
    ]
    const edges = [
      { id: 'e1', source: 'person', target: 'v', targetHandle: 'ref-1' },
      { id: 'e2', source: 'product', target: 'v', targetHandle: 'ref-2' },
    ]
    const resolved = resolveVideoRunRequest('v', nodes, edges)
    expect(resolved.ok).toBe(true)
    if (!resolved.ok) return
    expect(resolved.request.prompt).toBe(
      'She holds up the bottle. @Image 2 (the product) is 7.3 cm tall, 4.4 cm wide and 4.5 cm deep in real life. Keep it exactly that size next to the person; do not enlarge or shrink it.',
    )
  })

  it('adds no size line when no image has a size', () => {
    const entry = findCatalogEntry('video-seedance-2-5')!
    const data = createDataFromCatalogEntry(entry)
    data.text = 'She holds up the bottle.'
    const nodes = [node('v', data), node('product', { kind: 'uploadImage', previewUrl: 'https://cdn/bottle.jpg', status: 'done' })]
    const resolved = resolveVideoRunRequest('v', nodes, [{ id: 'e1', source: 'product', target: 'v', targetHandle: 'ref-1' }])
    expect(resolved.ok).toBe(true)
    if (!resolved.ok) return
    expect(resolved.request.prompt).toBe('She holds up the bottle.')
  })

  it('rejects Seedance reference video without a measured duration', () => {
    const entry = findCatalogEntry('video-seedance-2-5')!
    const data = createDataFromCatalogEntry(entry)
    data.text = 'with clip'
    const nodes = [
      node('v', data),
      node('vid', { kind: 'uploadVideo', previewUrl: 'https://cdn/clip.mp4', status: 'done' }),
    ]
    const edges = [{ id: 'e1', source: 'vid', target: 'v', targetHandle: 'ref-1' }]
    const resolved = resolveVideoRunRequest('v', nodes, edges)
    expect(resolved.ok).toBe(false)
    if (resolved.ok) return
    expect(videoRunErrorMessage(resolved.error)).toMatch(/re-upload|length/i)
  })

  it('dedupes the same media when both legacy image and ref-N edges exist', () => {
    const entry = findCatalogEntry('video-seedance-2-5')!
    const data = createDataFromCatalogEntry(entry)
    data.text = 'with ref'
    const nodes = [
      node('v', data),
      node('img', { kind: 'uploadImage', previewUrl: 'https://cdn/ref.png', status: 'done' }),
    ]
    const edges = [
      { id: 'legacy', source: 'img', target: 'v', targetHandle: 'image' },
      { id: 'ref', source: 'img', target: 'v', targetHandle: 'ref-1' },
    ]
    const resolved = resolveVideoRunRequest('v', nodes, edges)
    expect(resolved.ok).toBe(true)
    if (!resolved.ok) return
    expect(resolved.request.options.references).toEqual([
      {
        type: 'image',
        url: 'https://cdn/ref.png',
        role: 'reference_image',
        fileName: 'ref_1.jpg',
      },
    ])
  })

  it('honors Videos quantity from the cube options (Seedance max 2)', () => {
    const entry = findCatalogEntry('video-seedance-2-5-frames')!
    const data = createDataFromCatalogEntry(entry)
    data.text = 'two takes'
    data.options = { ...data.options, quantity: 2 }
    const resolved = resolveVideoRunRequest('v', [node('v', data)], [])
    expect(resolved.ok).toBe(true)
    if (!resolved.ok) return
    expect(resolved.request.options.quantity).toBe(2)
    // 480p draft must still carry quantity — server used to force qty 1 on draftPreview.
    expect(resolved.request.draftPreview).toBe(true)
  })

  it('requires a prompt for multimodal T2V', () => {
    const entry = findCatalogEntry('video-seedance-2-5')!
    const data = createDataFromCatalogEntry(entry)
    const resolved = resolveVideoRunRequest('v', [node('v', data)], [])
    expect(resolved.ok).toBe(false)
    if (resolved.ok) return
    expect(videoRunErrorMessage(resolved.error)).toMatch(/prompt/i)
  })

  it('does not start Seedance 2.5 Reference from a prompt alone', () => {
    const entry = findCatalogEntry('video-seedance-2-5')!
    const data = createDataFromCatalogEntry(entry)
    data.text = 'a cat walks'
    const resolved = resolveVideoRunRequest('v', [node('v', data)], [])
    expect(resolved.ok).toBe(false)
    if (resolved.ok) return
    expect(resolved.error.code).toBe('missing_seedance_reference')
    expect(videoRunErrorMessage(resolved.error)).toMatch(/picture or clip/i)
  })

  it('sends a first frame as first_frame and keeps the ratio adaptive', () => {
    const entry = findCatalogEntry('video-seedance-2-5-frames')!
    const data = createDataFromCatalogEntry(entry)
    data.text = 'from the still'
    data.options = { ...data.options, ratio: '16:9' }
    const nodes = [
      node('v', data),
      node('img', { kind: 'uploadImage', previewUrl: 'https://cdn/start.png', status: 'done' }),
    ]
    const resolved = resolveVideoRunRequest('v', nodes, [
      { id: 'e1', source: 'img', target: 'v', targetHandle: 'first-frame' },
    ])
    expect(resolved.ok).toBe(true)
    if (!resolved.ok) return
    expect(resolved.request.options.ratio).toBe('adaptive')
    expect(resolved.request.options.references).toEqual([
      {
        type: 'image',
        url: 'https://cdn/start.png',
        role: 'first_frame',
        fileName: 'first_frame.jpg',
      },
    ])
  })

  it('sends first and last frames together', () => {
    const entry = findCatalogEntry('video-seedance-2-5-frames')!
    const data = createDataFromCatalogEntry(entry)
    data.text = 'from both stills'
    const nodes = [
      node('v', data),
      node('start', { kind: 'uploadImage', previewUrl: 'https://cdn/start.png', status: 'done' }),
      node('end', { kind: 'uploadImage', previewUrl: 'https://cdn/end.png', status: 'done' }),
    ]
    const resolved = resolveVideoRunRequest('v', nodes, [
      { id: 'e1', source: 'start', target: 'v', targetHandle: 'first-frame' },
      { id: 'e2', source: 'end', target: 'v', targetHandle: 'last-frame' },
    ])
    expect(resolved.ok).toBe(true)
    if (!resolved.ok) return
    expect(resolved.request.options.references).toEqual([
      {
        type: 'image',
        url: 'https://cdn/start.png',
        role: 'first_frame',
        fileName: 'first_frame.jpg',
      },
      {
        type: 'image',
        url: 'https://cdn/end.png',
        role: 'last_frame',
        fileName: 'last_frame.jpg',
      },
    ])
  })

  it('does not start when only a last frame is wired', () => {
    const entry = findCatalogEntry('video-seedance-2-5-frames')!
    const data = createDataFromCatalogEntry(entry)
    data.text = 'ending only'
    const nodes = [
      node('v', data),
      node('end', { kind: 'uploadImage', previewUrl: 'https://cdn/end.png', status: 'done' }),
    ]
    const resolved = resolveVideoRunRequest('v', nodes, [
      { id: 'e1', source: 'end', target: 'v', targetHandle: 'last-frame' },
    ])
    expect(resolved.ok).toBe(false)
    if (resolved.ok) return
    expect(resolved.error.code).toBe('missing_first_frame')
    expect(videoRunErrorMessage(resolved.error)).toMatch(/first frame/i)
  })

  it('runs Kling 3.0 from a prompt and sends a first frame when one is wired', () => {
    const entry = findCatalogEntry('video-kling-3-0')!
    const data = createDataFromCatalogEntry(entry)
    data.text = 'a street'
    const plain = resolveVideoRunRequest('v', [node('v', data)], [])
    expect(plain.ok).toBe(true)
    if (!plain.ok) return
    expect(plain.request.model).toBe('kling-3-0')
    expect(plain.request.options.firstFrameUrl).toBeUndefined()
    expect(plain.request.options.ratio).toBe('16:9')

    const framed = resolveVideoRunRequest(
      'v',
      [
        node('v', data),
        node('img', { kind: 'uploadImage', previewUrl: 'https://cdn/start.png', status: 'done' }),
      ],
      [{ id: 'e1', source: 'img', target: 'v', targetHandle: 'first-frame' }],
    )
    expect(framed.ok).toBe(true)
    if (!framed.ok) return
    expect(framed.request.options.firstFrameUrl).toBe('https://cdn/start.png')
    expect(hideCanvasVideoSetting('kling-3-0', 'ratio', {}, true)).toBe(true)
    expect(hideCanvasVideoSetting('kling-3-0', 'quantity', { min: 1, max: 1 }, false)).toBe(true)
  })

  it('refuses Kling 3.0 when only a last frame is wired', () => {
    const entry = findCatalogEntry('video-kling-3-0')!
    const data = createDataFromCatalogEntry(entry)
    data.text = 'ending'
    const resolved = resolveVideoRunRequest(
      'v',
      [
        node('v', data),
        node('end', { kind: 'uploadImage', previewUrl: 'https://cdn/end.png', status: 'done' }),
      ],
      [{ id: 'e1', source: 'end', target: 'v', targetHandle: 'last-frame' }],
    )
    expect(resolved.ok).toBe(false)
    if (resolved.ok) return
    expect(resolved.error.code).toBe('missing_first_frame')
  })

  it('sends Kling Motion Control the appearance picture and the motion clip', () => {
    const entry = findCatalogEntry('video-kling-3-0-motion')!
    const data = createDataFromCatalogEntry(entry)
    const resolved = resolveVideoRunRequest(
      'v',
      [
        node('v', data),
        node('img', { kind: 'uploadImage', previewUrl: 'https://cdn/person.png', status: 'done' }),
        node('vid', {
          kind: 'uploadVideo',
          previewUrl: 'https://cdn/move.mp4',
          status: 'done',
          durationSec: 8,
        }),
      ],
      [
        { id: 'e1', source: 'img', target: 'v', targetHandle: 'image' },
        { id: 'e2', source: 'vid', target: 'v', targetHandle: 'video' },
      ],
    )
    expect(resolved.ok).toBe(true)
    if (!resolved.ok) return
    expect(resolved.request.options.motionImageUrl).toBe('https://cdn/person.png')
    expect(resolved.request.options.motionVideoUrl).toBe('https://cdn/move.mp4')
    expect(resolved.request.options.motionVideoDurationSec).toBe(8)
    expect(hideCanvasVideoSetting('kling-3-0-motion', 'duration', { min: 3, max: 30 }, false)).toBe(true)
  })

  it('sends Gemini Omni reference pictures and hides the locked settings', () => {
    const entry = findCatalogEntry('video-gemini-omni-flash')!
    const data = createDataFromCatalogEntry(entry)
    data.text = 'a wave'
    const resolved = resolveVideoRunRequest(
      'v',
      [
        node('v', data),
        node('img', { kind: 'uploadImage', previewUrl: 'https://cdn/ref.png', status: 'done' }),
      ],
      [{ id: 'e1', source: 'img', target: 'v', targetHandle: 'ref-1' }],
    )
    expect(resolved.ok).toBe(true)
    if (!resolved.ok) return
    expect(resolved.request.options.referenceUrls).toEqual(['https://cdn/ref.png'])
    expect(resolved.request.options.imgUrl).toBeUndefined()
    expect(hideCanvasVideoSetting('gemini-omni-flash', 'duration', { min: 10, max: 10 }, false)).toBe(true)
    expect(hideCanvasVideoSetting('gemini-omni-flash', 'resolution', { choices: ['720p'] }, false)).toBe(true)
    expect(hideCanvasVideoSetting('gemini-omni-flash', 'ratio', { choices: ['16:9', '9:16'] }, false)).toBe(false)
  })

  it('turns a HappyHorse text cube with a picture into image-to-video', () => {
    const entry = findCatalogEntry('video-happyhorse-1.1-t2v')!
    const data = createDataFromCatalogEntry(entry)
    data.text = 'walk'
    const plain = resolveVideoRunRequest('v', [node('v', data)], [])
    expect(plain.ok).toBe(true)
    if (!plain.ok) return
    expect(plain.request.model).toBe('happyhorse-1.1-t2v')
    expect(plain.request.options.ratio).toBe('16:9')

    const pictured = resolveVideoRunRequest(
      'v',
      [
        node('v', data),
        node('img', { kind: 'uploadImage', previewUrl: 'https://cdn/start.png', status: 'done' }),
      ],
      [{ id: 'e1', source: 'img', target: 'v', targetHandle: 'first-frame' }],
    )
    expect(pictured.ok).toBe(true)
    if (!pictured.ok) return
    expect(pictured.request.model).toBe('happyhorse-1.1-i2v')
    expect(pictured.request.options.imgUrl).toBe('https://cdn/start.png')
    expect(pictured.request.options.ratio).toBeUndefined()
    expect(pictured.request.options.quantity).toBeUndefined()
    expect(hideCanvasVideoSetting('happyhorse-1.1-t2v', 'ratio', {}, true)).toBe(true)
    expect(hideCanvasVideoSetting('happyhorse-1.1-t2v', 'quantity', { min: 1, max: 2 }, true)).toBe(true)
  })

  it('locks Seedance 2.5 shape once a first frame is wired', () => {
    expect(canvasRatioLockedAdaptive('seedance-2-5', 'video-seedance-2-5-frames', true)).toBe(true)
    expect(canvasRatioLockedAdaptive('seedance-2-5', 'video-seedance-2-5-frames', false)).toBe(false)
    expect(canvasRatioLockedAdaptive('seedance-2-5', 'video-seedance-2-5', true)).toBe(false)
  })

  it('still runs a saved Seedance 2.0 board from a prompt', () => {
    const resolved = resolveVideoRunRequest(
      'v',
      [
        node('v', {
          kind: 'videoGen',
          modelId: 'seedance-2-0',
          catalogId: 'video-seedance-2-0',
          text: 'old board',
          mode: 'multimodal',
        }),
      ],
      [],
    )
    expect(resolved.ok).toBe(true)
    if (!resolved.ok) return
    expect(resolved.request.model).toBe('seedance-2-0')
    expect(resolved.request.options.references).toBeUndefined()
  })
})

describe('Seedance image URL bridge (reuse upload-frame)', () => {
  it('recognizes ai_videos upload URLs only', () => {
    expect(
      looksLikeAiVideoUploadUrl(
        'https://proj.supabase.co/storage/v1/object/public/ai_videos/user-1/uploads/ref.jpg',
      ),
    ).toBe(true)
    expect(
      looksLikeAiVideoUploadUrl(
        'https://proj.supabase.co/storage/v1/object/public/ai-generated-images/user-1/ref.jpg',
      ),
    ).toBe(false)
  })

  it('copies ai-generated images through /api/v1/ai-videos/upload-frame', async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('ai-generated-images')) {
        return {
          ok: true,
          blob: async () => new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }),
        }
      }
      if (url === '/api/v1/ai-videos/upload-frame') {
        expect(init?.method).toBe('POST')
        expect(init?.body).toBeInstanceOf(FormData)
        return {
          ok: true,
          json: async () => ({
            url: 'https://proj.supabase.co/storage/v1/object/public/ai_videos/user-1/uploads/bridged.png',
          }),
        }
      }
      return { ok: false, json: async () => ({}) }
    })

    const result = await ensureAiVideoReferenceImageUrl({
      url: 'https://proj.supabase.co/storage/v1/object/public/ai-generated-images/user-1/sheet.png',
      fetchImpl: fetchImpl as unknown as typeof fetch,
    })
    expect(result).toEqual({
      ok: true,
      url: 'https://proj.supabase.co/storage/v1/object/public/ai_videos/user-1/uploads/bridged.png',
    })
  })

  it('prefers sourceImageId import on upload-frame when generationId is present', async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe('/api/v1/ai-videos/upload-frame')
      expect(init?.headers).toMatchObject({ 'Content-Type': 'application/json' })
      expect(JSON.parse(String(init?.body))).toEqual({ sourceImageId: 'gen-1' })
      return {
        ok: true,
        json: async () => ({
          url: 'https://proj.supabase.co/storage/v1/object/public/ai_videos/user-1/uploads/from-gen.png',
        }),
      }
    })

    const result = await ensureAiVideoReferenceImageUrl({
      url: 'https://proj.supabase.co/storage/v1/object/public/ai-generated-images/user-1/out.png',
      generationId: 'gen-1',
      fetchImpl: fetchImpl as unknown as typeof fetch,
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.url).toContain('/ai_videos/')
  })

  it('rewrites Seedance request image refs in place', async () => {
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        url: 'https://proj.supabase.co/storage/v1/object/public/ai_videos/user-1/uploads/ok.png',
      }),
    }))
    const bridged = await bridgeSeedanceImageReferences(
      {
        prompt: 'go',
        model: 'seedance-2-5',
        options: {
          references: [
            {
              type: 'image',
              url: 'https://proj.supabase.co/storage/v1/object/public/ai-generated-images/user-1/a.png',
              role: 'reference_image',
            },
          ],
        },
        draftPreview: true,
      },
      [
        {
          url: 'https://proj.supabase.co/storage/v1/object/public/ai-generated-images/user-1/a.png',
          generationId: 'g1',
        },
      ],
      fetchImpl as unknown as typeof fetch,
    )
    expect(bridged.ok).toBe(true)
    if (!bridged.ok) return
    expect(bridged.request.options.references).toEqual([
      {
        type: 'image',
        url: 'https://proj.supabase.co/storage/v1/object/public/ai_videos/user-1/uploads/ok.png',
        role: 'reference_image',
      },
    ])
  })
})

describe('runVideoGeneration', () => {
  it('POSTs then polls until completed', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 202,
        json: async () => ({ ids: ['vid-1'] }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ status: 'processing' }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ status: 'completed', video_url: 'https://cdn/out.mp4' }),
      })

    const sleep = vi.fn(async () => {})
    const result = await runVideoGeneration(
      {
        prompt: 'go',
        model: 'seedance-2-5',
        options: { duration: 5, resolution: '720p', quantity: 1 },
      },
      { fetchImpl: fetchImpl as unknown as typeof fetch, sleep, intervalMs: 1, maxAttempts: 5 },
    )

    expect(result).toEqual({
      ok: true,
      videoUrl: 'https://cdn/out.mp4',
      generationId: 'vid-1',
      versions: [{ generationId: 'vid-1', url: 'https://cdn/out.mp4' }],
    })
    expect(fetchImpl).toHaveBeenNthCalledWith(
      1,
      '/api/v1/ai-videos',
      expect.objectContaining({ method: 'POST' }),
    )
    const postBody = JSON.parse((fetchImpl.mock.calls[0][1] as { body: string }).body) as {
      draftPreview?: boolean
      client_source?: string
    }
    expect(postBody.draftPreview).toBeUndefined()
    expect(postBody.client_source).toBe('power-studio')
    expect(fetchImpl).toHaveBeenCalledWith('/api/v1/ai-videos/vid-1')
    expect(sleep).toHaveBeenCalled()
  })

  it('calls onStarted with job ids before polling finishes', async () => {
    const onStarted = vi.fn()
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 202,
        json: async () => ({ ids: ['vid-a', 'vid-b'] }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ status: 'completed', video_url: 'https://cdn/a.mp4' }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ status: 'completed', video_url: 'https://cdn/b.mp4' }),
      })

    await runVideoGeneration(
      {
        prompt: 'go',
        model: 'seedance-2-5',
        options: { duration: 5, resolution: '720p', quantity: 2 },
      },
      {
        fetchImpl: fetchImpl as unknown as typeof fetch,
        sleep: async () => {},
        intervalMs: 1,
        onStarted,
      },
    )

    expect(onStarted).toHaveBeenCalledWith(['vid-a', 'vid-b'])
  })

  it('POSTs draftPreview for Seedance 2.5 preview runs', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ ids: ['vid-draft'] }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ status: 'completed', video_url: 'https://cdn/draft.mp4' }),
      })

    await runVideoGeneration(
      {
        prompt: 'go',
        model: 'seedance-2-5',
        options: { duration: 5, resolution: '720p', quantity: 1 },
        draftPreview: true,
      },
      { fetchImpl: fetchImpl as unknown as typeof fetch, sleep: async () => {}, intervalMs: 1 },
    )

    const body = JSON.parse((fetchImpl.mock.calls[0][1] as { body: string }).body) as {
      draftPreview?: boolean
    }
    expect(body.draftPreview).toBe(true)
  })

  it('surfaces provider failure from poll', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ ids: ['vid-2'] }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ status: 'failed', error_message: 'moderation' }),
      })

    const result = await runVideoGeneration(
      { prompt: 'x', model: 'seedance-2-5', options: {} },
      { fetchImpl: fetchImpl as unknown as typeof fetch, sleep: async () => {}, intervalMs: 1 },
    )
    expect(result).toEqual({ ok: false, message: 'moderation' })
  })
})

describe('MiniMax H3 blocks', () => {
  it('builds a prompt-only H3 Max request with no references', () => {
    const entry = findCatalogEntry('video-minimax-h3-max')!
    expect(entry.modelId).toBe('minimax-h3-max')
    const data = createDataFromCatalogEntry(entry)
    data.text = 'a lighthouse at dusk'
    const resolved = resolveVideoRunRequest('v', [node('v', data)], [])
    expect(resolved.ok).toBe(true)
    if (!resolved.ok) return
    expect(resolved.request.model).toBe('minimax-h3-max')
    expect(resolved.request.options.references).toBeUndefined()
  })

  it('sends H3 Max first and last frames as frame roles without forcing adaptive ratio', () => {
    const entry = findCatalogEntry('video-minimax-h3-max')!
    const data = createDataFromCatalogEntry(entry)
    data.text = 'from both stills'
    const nodes = [
      node('v', data),
      node('start', { kind: 'uploadImage', previewUrl: 'https://cdn/start.png', status: 'done' }),
      node('end', { kind: 'uploadImage', previewUrl: 'https://cdn/end.png', status: 'done' }),
    ]
    const resolved = resolveVideoRunRequest('v', nodes, [
      { id: 'e1', source: 'start', target: 'v', targetHandle: 'first-frame' },
      { id: 'e2', source: 'end', target: 'v', targetHandle: 'last-frame' },
    ])
    expect(resolved.ok).toBe(true)
    if (!resolved.ok) return
    expect(resolved.request.options.ratio).not.toBe('adaptive')
    expect(resolved.request.options.references).toEqual([
      { type: 'image', url: 'https://cdn/start.png', role: 'first_frame', fileName: 'first_frame.jpg' },
      { type: 'image', url: 'https://cdn/end.png', role: 'last_frame', fileName: 'last_frame.jpg' },
    ])
  })

  it('sends H3 Reference images and clips from reference ports', () => {
    const entry = findCatalogEntry('video-minimax-h3-max-reference')!
    expect(entry.modelId).toBe('minimax-h3-max-reference')
    const data = createDataFromCatalogEntry(entry)
    data.text = 'in the style of the clip'
    const nodes = [
      node('v', data),
      node('img', { kind: 'uploadImage', previewUrl: 'https://cdn/ref.png', status: 'done' }),
      node('vid', { kind: 'uploadVideo', previewUrl: 'https://cdn/clip.mp4', status: 'done', durationSec: 6 }),
    ]
    const resolved = resolveVideoRunRequest('v', nodes, [
      { id: 'e1', source: 'img', target: 'v', targetHandle: 'ref-1' },
      { id: 'e2', source: 'vid', target: 'v', targetHandle: 'ref-2' },
    ])
    expect(resolved.ok).toBe(true)
    if (!resolved.ok) return
    expect(resolved.request.model).toBe('minimax-h3-max-reference')
    expect(resolved.request.options.references).toEqual([
      { type: 'image', url: 'https://cdn/ref.png', role: 'reference_image', fileName: 'ref_1.jpg' },
      { type: 'video', url: 'https://cdn/clip.mp4', role: 'reference_video', fileName: 'ref_video_1.mp4', durationSec: 6 },
    ])
  })
})
