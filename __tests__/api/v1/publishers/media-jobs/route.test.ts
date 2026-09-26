import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'
import { POST as postImage } from '@/app/api/v1/publishers/[publisherId]/ai-images/route'
import { POST as postVideo } from '@/app/api/v1/publishers/[publisherId]/ai-videos/route'
import { POST as postVoice } from '@/app/api/v1/publishers/[publisherId]/ai-voice/route'
import { runPublisherImagePost } from '@/app/api/ai-images/route'
import { runPublisherVideoPost } from '@/app/api/ai-videos/route'
import { runPublisherVoicePost } from '@/app/api/ai-voice/route'
import {
  JOB_ID,
  PUBLISHER_ID,
  ACTOR_ID,
  SAME_LENGTH_WRONG_TOKEN,
  VALID_TOKEN,
  bearerHeaders,
  makeChain,
  type Resolved,
} from '../../test-helpers'

const runners = vi.hoisted(() => ({
  image: vi.fn(),
  video: vi.fn(),
  voice: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({
  createServiceClient: vi.fn(),
}))

vi.mock('@/app/api/ai-images/route', () => ({
  runPublisherImagePost: runners.image,
}))

vi.mock('@/app/api/ai-videos/route', () => ({
  runPublisherVideoPost: runners.video,
}))

vi.mock('@/app/api/ai-voice/route', () => ({
  runPublisherVoicePost: runners.voice,
}))

const CREATED = '2026-09-25T05:00:00.000Z'

const PARAMS = (publisherId = PUBLISHER_ID) => ({ params: Promise.resolve({ publisherId }) })

function actorHeaders(extra: Record<string, string> = {}) {
  return { ...bearerHeaders(), 'x-actor-id': PUBLISHER_ID, ...extra }
}

function call(
  handler: (req: NextRequest, ctx: { params: Promise<{ publisherId: string }> }) => Promise<Response>,
  url: string,
  headers: Record<string, string>,
  body?: unknown,
  publisherId = PUBLISHER_ID,
) {
  return handler(
    new NextRequest(url, {
      method: 'POST',
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    PARAMS(publisherId),
  )
}

function setDb(tables: Record<string, Resolved>) {
  const chains = Object.fromEntries(
    Object.entries(tables).map(([name, resolved]) => [name, makeChain(resolved)]),
  )
  const from = vi.fn((name: string) => {
    if (name === 'credits') throw new Error('credits table must not be touched')
    const chain = chains[name]
    if (!chain) throw new Error(`unexpected table ${name}`)
    return chain
  })
  vi.mocked(createServiceClient).mockImplementation(async () => ({ from, rpc: vi.fn() }) as never)
  return { from, chains }
}

function withPublisher(extra: Record<string, Resolved> = {}) {
  return setDb({
    publishers: { data: { id: PUBLISHER_ID }, error: null },
    ...extra,
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  process.env.MASTER_LENS_EXPORT_TOKEN = VALID_TOKEN
})

afterEach(() => {
  delete process.env.MASTER_LENS_EXPORT_TOKEN
})

describe('POST /api/v1/publishers/:publisherId media jobs', () => {
  it.each([
    ['image', postImage, '/api/v1/publishers/x/ai-images'],
    ['video', postVideo, '/api/v1/publishers/x/ai-videos'],
    ['voice', postVoice, '/api/v1/publishers/x/ai-voice'],
  ] as const)('returns 401 for cookie-only %s calls', async (_kind, handler, url) => {
    const res = await call(handler, `http://localhost${url}`, { Cookie: 'sb-access-token=session' })
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: 'Unauthorized' })
    expect(createServiceClient).not.toHaveBeenCalled()
    expect(runners.image).not.toHaveBeenCalled()
    expect(runners.video).not.toHaveBeenCalled()
    expect(runners.voice).not.toHaveBeenCalled()
  })

  it('returns 401 for a bad bearer token', async () => {
    const res = await call(
      postVideo,
      'http://localhost/api/v1/publishers/x/ai-videos',
      { ...bearerHeaders(SAME_LENGTH_WRONG_TOKEN), 'x-actor-id': PUBLISHER_ID },
      { prompt: 'A skyline', model: 'seedance-1-5' },
    )
    expect(res.status).toBe(401)
    expect(runners.video).not.toHaveBeenCalled()
  })

  it('returns 403 when the actor is not the publisher being charged', async () => {
    const res = await call(
      postImage,
      'http://localhost/api/v1/publishers/x/ai-images',
      { ...bearerHeaders(), 'x-actor-id': ACTOR_ID },
      { prompt: 'A skyline' },
    )
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ error: 'Forbidden' })
    expect(createServiceClient).not.toHaveBeenCalled()
    expect(runners.image).not.toHaveBeenCalled()
  })

  it('returns 404 when the publisher row does not exist and does not create credits', async () => {
    const db = setDb({ publishers: { data: null, error: null } })
    const res = await call(
      postVoice,
      'http://localhost/api/v1/publishers/x/ai-voice',
      actorHeaders(),
      { text: 'Hello', voice: { type: 'stock', model: 'ilmu', voiceId: 'en' } },
    )
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'not_found' })
    expect(runners.voice).not.toHaveBeenCalled()
    expect(db.chains.publishers.insert).not.toHaveBeenCalled()
    expect(db.from).not.toHaveBeenCalledWith('credits')
  })

  it('returns 400 for an unknown field and does not start a job', async () => {
    withPublisher()
    const res = await call(
      postImage,
      'http://localhost/api/v1/publishers/x/ai-images',
      actorHeaders(),
      { prompt: 'A skyline', autoPlan: { version: 1 } },
    )
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'invalid_request' })
    expect(runners.image).not.toHaveBeenCalled()
  })

  it('does not start a Higgsfield model', async () => {
    withPublisher()
    const res = await call(
      postVideo,
      'http://localhost/api/v1/publishers/x/ai-videos',
      actorHeaders(),
      { prompt: 'A skyline', model: 'higgsfield-generate' },
    )
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'invalid_request' })
    expect(runners.video).not.toHaveBeenCalled()
  })

  it('queues a video and returns the watchable generation', async () => {
    const db = withPublisher({
      ai_video_generations: {
        data: {
          id: JOB_ID,
          status: 'pending',
          publisher_id: PUBLISHER_ID,
          video_url: null,
          created_at: CREATED,
          completed_at: null,
          error_message: null,
        },
        error: null,
      },
    })
    runners.video.mockResolvedValue(NextResponse.json({ ids: [JOB_ID], status: 'pending' }, { status: 202 }))

    const res = await call(
      postVideo,
      'http://localhost/api/v1/publishers/x/ai-videos',
      actorHeaders(),
      { prompt: 'A skyline', model: 'seedance-1-5' },
    )

    expect(res.status).toBe(202)
    expect(await res.json()).toEqual({
      generations: [{
        id: JOB_ID,
        kind: 'video',
        status: 'queued',
        publisher_id: PUBLISHER_ID,
        created_at: CREATED,
        completed_at: null,
        error_message: null,
        output_url: null,
      }],
    })
    expect(runners.video).toHaveBeenCalledWith(expect.any(NextRequest), PUBLISHER_ID)
    expect(db.chains.publishers.insert).not.toHaveBeenCalled()
    expect(db.chains.ai_video_generations.insert).not.toHaveBeenCalled()
    expect(db.from).not.toHaveBeenCalledWith('credits')
  })

  it('returns a finished image from the generation row', async () => {
    withPublisher({
      ai_image_generations: {
        data: {
          id: JOB_ID,
          status: 'completed',
          publisher_id: PUBLISHER_ID,
          image_url: 'https://cdn.example/out.png',
          created_at: CREATED,
          error_message: null,
        },
        error: null,
      },
    })
    runners.image.mockResolvedValue(NextResponse.json({
      images: [{ id: JOB_ID, status: 'completed', image_url: 'https://signed.example/out.png' }],
    }))

    const res = await call(
      postImage,
      'http://localhost/api/v1/publishers/x/ai-images',
      actorHeaders(),
      { prompt: 'A skyline' },
    )

    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({
      generations: [{ id: JOB_ID, kind: 'image', status: 'ready', output_url: 'https://cdn.example/out.png' }],
    })
    expect(runPublisherImagePost).toBe(runners.image)
  })

  it('returns the RPC insufficient-credits error with no extra fields', async () => {
    withPublisher()
    runners.voice.mockResolvedValue(NextResponse.json(
      { error: 'Insufficient credits. You need 2 credits for this generation.', required: 2 },
      { status: 402 },
    ))

    const res = await call(
      postVoice,
      'http://localhost/api/v1/publishers/x/ai-voice',
      actorHeaders(),
      { text: 'Hello there', voice: { type: 'stock', model: 'ilmu', voiceId: 'en' } },
    )

    expect(res.status).toBe(402)
    expect(await res.json()).toEqual({ error: 'Insufficient credits' })
    const [request, publisherId] = runners.voice.mock.calls[0]
    expect(publisherId).toBe(PUBLISHER_ID)
    const sent = await request.json()
    expect(sent.text).toBe('Hello there')
    expect(sent.generationId).toMatch(/^[0-9a-f-]{36}$/i)
    expect(runPublisherVoicePost).toBe(runners.voice)
    expect(runPublisherVideoPost).toBe(runners.video)
  })

  it('returns a failed voice generation when synthesis fails after the charge', async () => {
    withPublisher({
      ai_voice_generations: {
        data: {
          id: JOB_ID,
          status: 'failed',
          publisher_id: PUBLISHER_ID,
          audio_url: null,
          created_at: CREATED,
          completed_at: CREATED,
          error_message: 'Voice generation failed. Please try again.',
        },
        error: null,
      },
    })
    runners.voice.mockImplementation(async (request: NextRequest) => {
      const body = await request.json()
      expect(body.generationId).toBe(JOB_ID)
      return NextResponse.json(
        { error: 'Voice generation failed. Please try again. Your credits have been refunded.', refunded: true },
        { status: 502 },
      )
    })

    const res = await call(
      postVoice,
      'http://localhost/api/v1/publishers/x/ai-voice',
      actorHeaders(),
      {
        text: 'Hello there',
        voice: { type: 'stock', model: 'ilmu', voiceId: 'en' },
        generationId: JOB_ID,
      },
    )

    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({
      generations: [{
        id: JOB_ID,
        kind: 'voice',
        status: 'failed',
        error_message: 'Voice generation failed. Please try again.',
      }],
    })
  })
})
