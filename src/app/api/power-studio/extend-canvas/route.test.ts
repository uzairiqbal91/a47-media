import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const GENERATION_ID = '11111111-1111-4111-8111-111111111111'

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  maybeSingle: vi.fn(),
  countEq: vi.fn(),
  insert: vi.fn(),
  single: vi.fn(),
  copy: vi.fn(),
  info: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({
    auth: { getUser: mocks.getUser },
    from: (table: string) => {
      if (table === 'ai_video_generations') {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: mocks.maybeSingle,
              }),
            }),
          }),
        }
      }
      return {
        select: () => ({ eq: mocks.countEq }),
        insert: (row: unknown) => {
          mocks.insert(row)
          return { select: () => ({ single: mocks.single }) }
        },
      }
    },
  })),
  createServiceClient: vi.fn(async () => ({
    storage: {
      from: () => ({
        copy: mocks.copy,
        info: mocks.info,
      }),
    },
  })),
}))

import { POST } from './route'

function request(body: unknown) {
  return new NextRequest('http://localhost/api/power-studio/extend-canvas', {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

describe('POST /api/power-studio/extend-canvas', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://proj.supabase.co'
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'user-1' } } })
    mocks.maybeSingle.mockResolvedValue({
      data: {
        id: GENERATION_ID,
        publisher_id: 'user-1',
        status: 'completed',
        duration_sec: 6,
        storage_path: 'user-1/outputs/clip.mp4',
        storage_provider: 'supabase',
        video_url: null,
      },
      error: null,
    })
    mocks.countEq.mockResolvedValue({ count: 0, error: null })
    mocks.copy.mockResolvedValue({ error: null })
    mocks.single.mockResolvedValue({
      data: {
        id: '33333333-3333-4333-8333-333333333333',
        name: 'Extend +5',
        template_id: 'extend',
        created_at: '2026-09-28T00:00:00Z',
        updated_at: '2026-09-28T00:00:00Z',
      },
      error: null,
    })
  })

  it('returns 401 when signed out', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: null } })
    const res = await POST(request({ generationId: GENERATION_ID, addedSeconds: 5 }))
    expect(res.status).toBe(401)
    expect(mocks.maybeSingle).not.toHaveBeenCalled()
  })

  it('rejects a length that is not 5 or 10', async () => {
    const res = await POST(request({ generationId: GENERATION_ID, addedSeconds: 7 }))
    expect(res.status).toBe(400)
    expect(mocks.copy).not.toHaveBeenCalled()
  })

  it('rejects a clip outside 4 to 30 seconds before copying', async () => {
    mocks.maybeSingle.mockResolvedValue({
      data: {
        id: GENERATION_ID,
        publisher_id: 'user-1',
        status: 'completed',
        duration_sec: 31,
        storage_path: 'user-1/outputs/clip.mp4',
        storage_provider: 'supabase',
      },
      error: null,
    })
    const res = await POST(request({ generationId: GENERATION_ID, addedSeconds: 5 }))
    expect(res.status).toBe(400)
    expect(mocks.copy).not.toHaveBeenCalled()
  })

  it('copies the clip into uploads and saves a pre-wired project', async () => {
    const res = await POST(request({ generationId: GENERATION_ID, addedSeconds: 10 }))
    const body = await res.json()

    expect(res.status).toBe(201)
    expect(mocks.copy).toHaveBeenCalledWith(
      'user-1/outputs/clip.mp4',
      `user-1/uploads/extend-${GENERATION_ID}.mp4`,
    )
    expect(body.project).toMatchObject({ id: '33333333-3333-4333-8333-333333333333', templateId: 'extend' })
    const inserted = mocks.insert.mock.calls[0][0] as {
      publisher_id: string
      template_id: string
      name: string
      graph_state: { nodes: Array<{ id: string; data: { durationSec?: number; options?: { duration?: number } } }> }
    }
    expect(inserted.publisher_id).toBe('user-1')
    expect(inserted.template_id).toBe('extend')
    expect(inserted.name).toBe('Extend +10')
    expect(inserted.graph_state.nodes.find(node => node.id === 'upload-1')?.data.durationSec).toBe(6)
    expect(inserted.graph_state.nodes.find(node => node.id === 'video-1')?.data.options?.duration).toBe(10)
  })
})
