import { describe, expect, it, vi } from 'vitest'
import { createPowerNodeData, type PowerStudioNode } from '@/components/power-studio/power-studio-graph'
import { hydrateNodePreviews } from './hydrate-previews'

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
  it('refreshes image and video preview URLs from generation ids', async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url === '/api/ai-images') {
        return {
          ok: true,
          json: async () => ({
            images: [{ id: 'img-1', status: 'completed', image_url: 'https://cdn/fresh.png' }],
          }),
        }
      }
      if (url === '/api/ai-videos/vid-1') {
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
      if (url === '/api/ai-images') {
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
})
