import { describe, expect, it, vi } from 'vitest'
import { createPowerNodeData, type PowerStudioNode } from '@/components/power-studio/power-studio-graph'
import { hydrateNodePreviews, requestSignedPreviewUrls } from './hydrate-previews'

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
})
