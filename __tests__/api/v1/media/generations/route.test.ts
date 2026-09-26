import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { createServiceClient } from '@/lib/supabase/server'
import { GET } from '@/app/api/v1/media/generations/[kind]/[id]/route'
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

function setTable(table: string, resolved: Resolved) {
  const chain = makeChain(resolved)
  vi.mocked(createServiceClient).mockImplementation(async () => ({
    from: vi.fn((name: string) => {
      if (name === table) return chain
      throw new Error(`unexpected table ${name}`)
    }),
  }) as never)
  return chain
}

const PARAMS = (kind: string, id = JOB_ID) => ({ params: Promise.resolve({ kind, id }) })

beforeEach(() => {
  vi.clearAllMocks()
  process.env.MASTER_LENS_EXPORT_TOKEN = VALID_TOKEN
})

afterEach(() => {
  delete process.env.MASTER_LENS_EXPORT_TOKEN
})

describe('GET /api/v1/media/generations/:kind/:id', () => {
  it('returns 401 when Bearer is missing, even with a cookie session', async () => {
    const res = await GET(
      makeRequest({ Cookie: 'sb-access-token=session' }),
      PARAMS('image'),
    )
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: 'Unauthorized' })
    expect(createServiceClient).not.toHaveBeenCalled()
  })

  it('returns 404 for an unknown image id', async () => {
    setTable('ai_image_generations', { data: null, error: null })
    const res = await GET(makeRequest(bearerHeaders()), PARAMS('image'))
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'not_found' })
  })

  it('returns 404 for an unknown kind', async () => {
    const res = await GET(makeRequest(bearerHeaders()), PARAMS('studio'))
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'not_found' })
  })

  it('maps a pending image to queued and does not write', async () => {
    const chain = setTable('ai_image_generations', {
      data: {
        id: JOB_ID,
        status: 'pending',
        publisher_id: PUBLISHER_ID,
        image_url: null,
        created_at: '2026-09-23T05:00:00.000Z',
        error_message: null,
      },
      error: null,
    })

    const res = await GET(makeRequest(bearerHeaders()), PARAMS('image'))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      id: JOB_ID,
      kind: 'image',
      status: 'queued',
      publisher_id: PUBLISHER_ID,
      created_at: '2026-09-23T05:00:00.000Z',
      completed_at: null,
      error_message: null,
      output_url: null,
    })
    expect(chain.or).toHaveBeenCalledWith(`source.is.null,source.neq.${STORY_STUDIO_SOURCE}`)
    expect(chain.is).toHaveBeenCalledWith('deleted_at', null)
    expect(chain.update).not.toHaveBeenCalled()
    expect(chain.insert).not.toHaveBeenCalled()
  })

  it('maps a downloading video to running', async () => {
    const chain = setTable('ai_video_generations', {
      data: {
        id: JOB_ID,
        status: 'downloading',
        publisher_id: PUBLISHER_ID,
        video_url: null,
        created_at: '2026-09-23T05:00:00.000Z',
        completed_at: null,
        error_message: null,
      },
      error: null,
    })

    const res = await GET(makeRequest(bearerHeaders()), PARAMS('video'))
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ kind: 'video', status: 'running', output_url: null })
    expect(chain.update).not.toHaveBeenCalled()
  })

  it('maps a cancelled video to failed', async () => {
    setTable('ai_video_generations', {
      data: {
        id: JOB_ID,
        status: 'cancelled',
        publisher_id: PUBLISHER_ID,
        video_url: null,
        created_at: '2026-09-23T05:00:00.000Z',
        completed_at: '2026-09-23T05:03:00.000Z',
        error_message: null,
      },
      error: null,
    })

    const res = await GET(makeRequest(bearerHeaders()), PARAMS('video'))
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({
      kind: 'video',
      status: 'failed',
      completed_at: '2026-09-23T05:03:00.000Z',
    })
  })

  it('maps a completed voice row to ready', async () => {
    const chain = setTable('ai_voice_generations', {
      data: {
        id: JOB_ID,
        status: 'completed',
        publisher_id: PUBLISHER_ID,
        audio_url: 'https://cdn.example/voice.mp3',
        created_at: '2026-09-23T05:00:00.000Z',
        completed_at: '2026-09-23T05:04:00.000Z',
        error_message: null,
      },
      error: null,
    })

    const res = await GET(makeRequest(bearerHeaders()), PARAMS('voice'))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      id: JOB_ID,
      kind: 'voice',
      status: 'ready',
      publisher_id: PUBLISHER_ID,
      created_at: '2026-09-23T05:00:00.000Z',
      completed_at: '2026-09-23T05:04:00.000Z',
      error_message: null,
      output_url: 'https://cdn.example/voice.mp3',
    })
    expect(chain.or).not.toHaveBeenCalled()
    expect(chain.update).not.toHaveBeenCalled()
  })

  it('returns 500 when a stored status is outside the four-state map', async () => {
    setTable('ai_image_generations', {
      data: {
        id: JOB_ID,
        status: 'mystery',
        publisher_id: PUBLISHER_ID,
        image_url: null,
        created_at: '2026-09-23T05:00:00.000Z',
        error_message: null,
      },
      error: null,
    })

    const res = await GET(makeRequest(bearerHeaders()), PARAMS('image'))
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'server_error' })
  })
})
