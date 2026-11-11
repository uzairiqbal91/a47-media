import { describe, expect, it, vi } from 'vitest'
import { createPowerNodeData, type PowerStudioNode } from '@/components/power-studio/power-studio-graph'
import { hydrateNodePreviews, requestSignedPreviewUrls, resetStrandedRun } from './hydrate-previews'

function node(
  id: string,
  kind: 'imageGen' | 'videoGen',
  generationId: string | null,
): PowerStudioNode {
  return {
    id,
    type: kind,
    position: { x: 0, y: 0 },
    data: {
      ...createPowerNodeData(kind),
      generationId,
      previewUrl: null,
      status: 'done',
    },
  }
}

describe('hydrateNodePreviews', () => {
  it('attaches completed pendingGenerationIds after a mid-run refresh', async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url === '/api/v1/ai-videos/pending-1') {
        return {
          ok: true,
          json: async () => ({ status: 'completed', video_url: 'https://cdn/new-12s.mp4' }),
        }
      }
      if (url === '/api/power-studio/resign-previews') {
        return { ok: true, json: async () => ({ urls: {} }) }
      }
      return { ok: false, json: async () => ({}) }
    })

    const stuck: PowerStudioNode = {
      id: 'v1',
      type: 'videoGen',
      position: { x: 0, y: 0 },
      data: {
        ...createPowerNodeData('videoGen'),
        status: 'running',
        pendingGenerationIds: ['pending-1'],
        generationId: 'old-5s',
        previewUrl: 'https://cdn/old-5s.mp4',
        outputVersions: [{ generationId: 'old-5s', url: 'https://cdn/old-5s.mp4' }],
      },
    }

    const result = await hydrateNodePreviews([stuck], fetchImpl as unknown as typeof fetch)
    expect(result[0]?.data.status).toBe('done')
    expect(result[0]?.data.pendingGenerationIds).toEqual([])
    expect(result[0]?.data.generationId).toBe('pending-1')
    expect(result[0]?.data.previewUrl).toBe('https://cdn/new-12s.mp4')
    expect(result[0]?.data.outputRuns).toHaveLength(1)
  })

  it('clears stuck running status when there are no pending ids', async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url === '/api/v1/ai-videos/old-5s') {
        return {
          ok: true,
          json: async () => ({ status: 'completed', video_url: 'https://cdn/old-5s.mp4' }),
        }
      }
      if (url === '/api/power-studio/resign-previews') {
        return { ok: true, json: async () => ({ urls: {} }) }
      }
      return { ok: false, json: async () => ({}) }
    })

    const stuck: PowerStudioNode = {
      id: 'v1',
      type: 'videoGen',
      position: { x: 0, y: 0 },
      data: {
        ...createPowerNodeData('videoGen'),
        status: 'running',
        pendingGenerationIds: [],
        generationId: 'old-5s',
        previewUrl: 'https://cdn/old-5s.mp4',
        outputVersions: [{ generationId: 'old-5s', url: 'https://cdn/old-5s.mp4' }],
      },
    }

    const result = await hydrateNodePreviews([stuck], fetchImpl as unknown as typeof fetch)
    expect(result[0]?.data.status).toBe('done')
  })

  it('marks a missing job as lost instead of leaving it running', async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url === '/api/v1/ai-videos/gone') {
        return { ok: false, status: 404, json: async () => ({}) }
      }
      return { ok: true, json: async () => ({ urls: {} }) }
    })

    const stuck: PowerStudioNode = {
      id: 'v1',
      type: 'videoGen',
      position: { x: 0, y: 0 },
      data: {
        ...createPowerNodeData('videoGen'),
        status: 'running',
        pendingGenerationIds: ['gone'],
        generationId: null,
        previewUrl: null,
      },
    }

    const result = await hydrateNodePreviews([stuck], fetchImpl as unknown as typeof fetch)
    expect(result[0]?.data.status).toBe('error')
    expect(result[0]?.data.runProblem).toBe('lost')
    expect(result[0]?.data.pendingGenerationIds).toEqual([])
  })

  it('refreshes image and video preview URLs from generation ids', async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url === '/api/v1/ai-images') {
        return {
          ok: true,
          json: async () => ({
            images: [{ id: 'img-1', status: 'completed', image_url: 'https://cdn/fresh.png' }],
          }),
        }
      }
      if (url === '/api/v1/ai-videos/vid-1') {
        return {
          ok: true,
          json: async () => ({ status: 'completed', video_url: 'https://cdn/fresh.mp4' }),
        }
      }
      if (url === '/api/power-studio/resign-previews') {
        return { ok: true, json: async () => ({ urls: {} }) }
      }
      return { ok: false, json: async () => ({}) }
    })

    const result = await hydrateNodePreviews(
      [node('a', 'imageGen', 'img-1'), node('b', 'videoGen', 'vid-1')],
      fetchImpl as unknown as typeof fetch,
    )

    expect(result[0].data.previewUrl).toBe('https://cdn/fresh.png')
    expect(result[1].data.previewUrl).toBe('https://cdn/fresh.mp4')
  })

  it('leaves nodes alone when generation is missing', async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url === '/api/v1/ai-images') {
        return { ok: true, json: async () => ({ images: [] }) }
      }
      if (url === '/api/power-studio/resign-previews') {
        return { ok: true, json: async () => ({ urls: {} }) }
      }
      return { ok: false, json: async () => ({}) }
    })
    const input = [node('a', 'imageGen', 'missing')]
    const result = await hydrateNodePreviews(input, fetchImpl as unknown as typeof fetch)
    expect(result[0].data.previewUrl).toBeNull()
  })

  it('re-signs durable upload preview URLs on reopen', async () => {
    const durable =
      'https://proj.supabase.co/storage/v1/object/public/ai-generated-images/user-1/ref.jpg'
    const signed = `${durable}?token=fresh`
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url === '/api/power-studio/resign-previews') {
        expect(init?.method).toBe('POST')
        return {
          ok: true,
          json: async () => ({ urls: { [durable]: signed } }),
        }
      }
      return { ok: false, json: async () => ({}) }
    })

    const uploadNode: PowerStudioNode = {
      id: 'up-1',
      type: 'uploadImage',
      position: { x: 0, y: 0 },
      data: {
        ...createPowerNodeData('uploadImage'),
        previewUrl: durable,
        status: 'done',
        label: 'ref.jpg',
      },
    }
    const result = await hydrateNodePreviews([uploadNode], fetchImpl as unknown as typeof fetch)
    expect(result[0].data.previewUrl).toBe(signed)
  })

  it('requests one signed review link for a freshly uploaded video pointer', async () => {
    const durable =
      'https://proj.supabase.co/storage/v1/object/public/ai_videos/user-1/uploads/clip.mp4'
    const signed = `${durable.replace('/object/public/', '/object/sign/')}?token=fresh`
    const fetchImpl = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      expect(JSON.parse(String(init?.body))).toEqual({ urls: [durable] })
      return { ok: true, json: async () => ({ urls: { [durable]: signed } }) }
    })
    const map = await requestSignedPreviewUrls([durable], fetchImpl as unknown as typeof fetch)
    expect(map[durable]).toBe(signed)
    expect(map[durable]).toContain('token=')
    expect(map[durable]).not.toContain('/object/public/')
  })

  it('re-signs every saved take, including an older run', async () => {
    const current =
      'https://proj.supabase.co/storage/v1/object/public/ai_videos/user-1/current.mp4'
    const older = 'https://proj.supabase.co/storage/v1/object/public/ai_videos/user-1/older.mp4'
    const signedCurrent = `${current}?token=current`
    const signedOlder = `${older}?token=older`
    const calls: string[] = []
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      calls.push(url)
      if (url === '/api/power-studio/resign-previews') {
        const body = JSON.parse(String(init?.body)) as { urls: string[] }
        expect(body.urls).toEqual(expect.arrayContaining([current, older]))
        return {
          ok: true,
          json: async () => ({ urls: { [current]: signedCurrent, [older]: signedOlder } }),
        }
      }
      return { ok: false, json: async () => ({}) }
    })

    const clip: PowerStudioNode = {
      id: 'v1',
      type: 'videoGen',
      position: { x: 0, y: 0 },
      data: {
        ...createPowerNodeData('videoGen'),
        status: 'done',
        generationId: 'vid-current',
        previewUrl: current,
        outputVersions: [{ generationId: 'vid-current', url: current }],
        activeOutputRunId: 'run-new',
        outputRuns: [
          {
            id: 'run-new',
            at: '2026-01-02T00:00:00.000Z',
            versions: [{ generationId: 'vid-current', url: current }],
          },
          {
            id: 'run-old',
            at: '2026-01-01T00:00:00.000Z',
            versions: [{ generationId: 'vid-old', url: older }],
          },
        ],
      },
    }

    const result = await hydrateNodePreviews([clip], fetchImpl as unknown as typeof fetch)
    expect(result[0]?.data.previewUrl).toBe(signedCurrent)
    expect(result[0]?.data.outputVersions[0]?.url).toBe(signedCurrent)
    expect(result[0]?.data.outputRuns[1]?.versions[0]?.url).toBe(signedOlder)
    expect(calls.some(url => url.startsWith('/api/v1/ai-videos/'))).toBe(false)
  })

  it('writes a video API link onto a take resign could not refresh', async () => {
    const stored = 'https://cdn.example/expired.mp4'
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url === '/api/power-studio/resign-previews') {
        return { ok: true, json: async () => ({ urls: {} }) }
      }
      if (url === '/api/v1/ai-videos/vid-old') {
        return {
          ok: true,
          json: async () => ({ status: 'completed', video_url: 'https://cdn/fresh-old.mp4' }),
        }
      }
      return { ok: false, json: async () => ({}) }
    })

    const clip: PowerStudioNode = {
      id: 'v1',
      type: 'videoGen',
      position: { x: 0, y: 0 },
      data: {
        ...createPowerNodeData('videoGen'),
        status: 'done',
        generationId: 'vid-current',
        previewUrl: 'https://cdn/current.mp4',
        outputVersions: [{ generationId: 'vid-current', url: 'https://cdn/current.mp4' }],
        outputRuns: [
          {
            id: 'run-old',
            at: '2026-01-01T00:00:00.000Z',
            versions: [{ generationId: 'vid-old', url: stored }],
          },
        ],
      },
    }

    const result = await hydrateNodePreviews([clip], fetchImpl as unknown as typeof fetch)
    expect(result[0]?.data.outputRuns[0]?.versions[0]?.url).toBe('https://cdn/fresh-old.mp4')
    expect(result[0]?.data.outputVersions[0]?.url).toBe('https://cdn/current.mp4')
  })

  it('re-signs more than 40 takes in batches', async () => {
    const sizes: number[] = []
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url === '/api/power-studio/resign-previews') {
        const body = JSON.parse(String(init?.body)) as { urls: string[] }
        sizes.push(body.urls.length)
        const urls: Record<string, string> = {}
        for (const item of body.urls) urls[item] = `${item}?token=1`
        return { ok: true, json: async () => ({ urls }) }
      }
      return { ok: false, json: async () => ({}) }
    })

    const nodes: PowerStudioNode[] = Array.from({ length: 41 }, (_, index) => ({
      id: `up-${index}`,
      type: 'uploadImage',
      position: { x: 0, y: 0 },
      data: {
        ...createPowerNodeData('uploadImage'),
        status: 'done' as const,
        previewUrl: `https://proj.supabase.co/storage/v1/object/public/ai-generated-images/user-1/${index}.jpg`,
      },
    }))

    const result = await hydrateNodePreviews(nodes, fetchImpl as unknown as typeof fetch)
    expect(sizes).toEqual([40, 1])
    expect(result[40]?.data.previewUrl).toBe(
      'https://proj.supabase.co/storage/v1/object/public/ai-generated-images/user-1/40.jpg?token=1',
    )
  })
})

describe('resetStrandedRun (ENG-1984)', () => {
  const stuck = (kind: 'imageGen' | 'uploadImage' | 'uploadVideo' | 'videoGen', data: Partial<PowerStudioNode['data']> = {}): PowerStudioNode => ({
    id: kind,
    type: kind,
    position: { x: 0, y: 0 },
    data: { ...createPowerNodeData(kind), status: 'running', runStartedAt: '2026-11-09T08:00:00Z', ...data },
  })

  it('puts an image block saved mid-run back to idle, keeping its submit key for a free replay', () => {
    const node = resetStrandedRun(stuck('imageGen', { previewUrl: null, options: { imageSubmitKeys: 'k|f' } }))
    expect(node.data).toMatchObject({ status: 'idle', runStartedAt: null, options: { imageSubmitKeys: 'k|f' } })
  })

  it('puts an image block with an earlier take back to done', () => {
    const node = resetStrandedRun(stuck('imageGen', { previewUrl: 'https://cdn/1.png' }))
    expect(node.data.status).toBe('done')
  })

  it('drops the dead local preview of an upload cut off by the reload', () => {
    const node = resetStrandedRun(stuck('uploadImage', { previewUrl: 'blob:https://app/123' }))
    expect(node.data).toMatchObject({ status: 'idle', previewUrl: null, runStartedAt: null })
    expect(resetStrandedRun(stuck('uploadVideo', { previewUrl: 'https://cdn/v.mp4' })).data.status).toBe('done')
  })

  it('leaves video blocks to the pending-id resume', () => {
    const node = stuck('videoGen')
    expect(resetStrandedRun(node)).toBe(node)
  })

  it('runs on load, so no image or upload block spins forever', async () => {
    const fetchImpl = vi.fn(async () => ({ ok: true, json: async () => ({ urls: {}, images: [] }) }))
    const [image, upload] = await hydrateNodePreviews(
      [stuck('imageGen', { previewUrl: null }), stuck('uploadImage', { previewUrl: 'blob:https://app/1' })],
      fetchImpl as unknown as typeof fetch,
    )
    expect(image.data.status).toBe('idle')
    expect(upload.data.status).toBe('idle')
  })
})
