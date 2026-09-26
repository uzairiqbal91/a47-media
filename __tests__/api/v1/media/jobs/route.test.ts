import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { createServiceClient } from '@/lib/supabase/server'
import { GET } from '@/app/api/v1/media/jobs/[id]/route'
import { STORY_STUDIO_SOURCE } from '@/types/story-studio'
import {
  VALID_TOKEN,
  JOB_ID,
  PUBLISHER_ID,
  bearerHeaders,
  makeChain,
  makeRequest,
  type Resolved,
} from '../../test-helpers'

vi.mock('@/lib/supabase/server', () => ({
  createServiceClient: vi.fn(),
}))

function setJob(resolved: Resolved) {
  const chain = makeChain(resolved)
  vi.mocked(createServiceClient).mockImplementation(async () => ({
    from: vi.fn((table: string) => {
      if (table === 'ai_video_generations') return chain
      throw new Error(`unexpected table ${table}`)
    }),
  }) as never)
  return chain
}

const PARAMS = (id: string) => ({ params: Promise.resolve({ id }) })

beforeEach(() => {
  vi.clearAllMocks()
  process.env.MASTER_LENS_EXPORT_TOKEN = VALID_TOKEN
})

afterEach(() => {
  delete process.env.MASTER_LENS_EXPORT_TOKEN
})

describe('GET /api/v1/media/jobs/:id', () => {
  it('returns 401 when Bearer is missing', async () => {
    const res = await GET(makeRequest(), PARAMS(JOB_ID))
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: 'Unauthorized' })
  })

  it('returns one publisher job without polling', async () => {
    const chain = setJob({
      data: {
        id: JOB_ID,
        status: 'completed',
        publisher_id: PUBLISHER_ID,
        video_url: 'https://cdn.example/video.mp4',
        created_at: '2026-09-20T12:00:00Z',
        completed_at: '2026-09-20T12:05:00Z',
        error_message: null,
        model: 'seedance',
        provider: 'byteplus',
      },
      error: null,
    })

    const res = await GET(makeRequest(bearerHeaders()), PARAMS(JOB_ID))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      id: JOB_ID,
      status: 'completed',
      publisher_id: PUBLISHER_ID,
      video_url: 'https://cdn.example/video.mp4',
      created_at: '2026-09-20T12:00:00Z',
      completed_at: '2026-09-20T12:05:00Z',
      error_message: null,
      model: 'seedance',
      provider: 'byteplus',
    })
    expect(chain.or).toHaveBeenCalledWith(
      `source.is.null,source.neq.${STORY_STUDIO_SOURCE}`,
    )
  })

  it('returns the same 404 body for a missing or Studio job', async () => {
    setJob({ data: null, error: null })

    const res = await GET(makeRequest(bearerHeaders()), PARAMS(JOB_ID))
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'not_found' })
  })
})
