import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  createServiceClient: vi.fn(),
  burnShowcaseLogo: vi.fn(),
  extractShowcaseFrame: vi.fn(),
  showcaseVideoSize: vi.fn(),
  callOpenRouter: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({ createServiceClient: mocks.createServiceClient }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/ai/openrouter', () => ({ callOpenRouter: mocks.callOpenRouter }))
vi.mock('@/lib/dashboard/showcase-logo-exec', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/dashboard/showcase-logo-exec')>()),
  burnShowcaseLogo: mocks.burnShowcaseLogo,
  extractShowcaseFrame: mocks.extractShowcaseFrame,
  showcaseVideoSize: mocks.showcaseVideoSize,
}))

import { promoteInputFromJob, promoteShowcaseInline } from '../showcase-promote-publish'

const WORKER_FFMPEG = '/var/task/node_modules/showcase-ffmpeg/ffmpeg'

function serviceClient() {
  const inserted: Record<string, unknown>[] = []
  const uploads: string[] = []
  const client = {
    from(table: string) {
      return {
        select() { return this },
        eq() { return this },
        maybeSingle: async () => ({
          data: table === 'ai_video_generations'
            ? {
                id: 'gen-1',
                publisher_id: 'staff-1',
                model: 'topaz-proteus',
                prompt: 'A coffee cup on a wooden table',
                status: 'completed',
                video_url: 'https://cdn.example/coffee.mp4',
                duration_sec: 5,
                options: { ratio: '9:16' },
              }
            : null,
          error: null,
        }),
        insert: async (row: Record<string, unknown>) => { inserted.push(row); return { error: null } },
      }
    },
    storage: {
      from() {
        return {
          upload: async (path: string) => { uploads.push(path); return { error: null } },
          download: async () => ({ data: null, error: { message: 'not stored here' } }),
        }
      },
    },
  }
  return { client, inserted, uploads }
}

describe('showcase promote in the logo worker (ENG-1350)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubGlobal('fetch', vi.fn(async () => new Response(Buffer.from('source-video'))))
    mocks.showcaseVideoSize.mockResolvedValue({ width: 720, height: 1280, durationSeconds: 5.04 })
    mocks.burnShowcaseLogo.mockResolvedValue(Buffer.from('burned-video'))
    mocks.extractShowcaseFrame.mockResolvedValue(Buffer.from('poster'))
    mocks.callOpenRouter.mockResolvedValue('Morning Coffee')
  })

  it('refuses a caller who is not a showcase reviewer, even with the worker secret', async () => {
    await expect(promoteShowcaseInline({
      actorId: 'outsider',
      actorEmail: 'outsider@gmail.com',
      generationId: 'gen-1',
    }, WORKER_FFMPEG)).rejects.toThrow('Showcase reviewer authorization required')
    expect(mocks.createServiceClient).not.toHaveBeenCalled()
    expect(mocks.burnShowcaseLogo).not.toHaveBeenCalled()
  })

  it('burns the logo with the worker binary and publishes the library video', async () => {
    const { client, inserted, uploads } = serviceClient()
    mocks.createServiceClient.mockResolvedValue(client)

    const result = await promoteShowcaseInline({
      actorId: 'staff-1',
      actorEmail: 'ken@a47.ae',
      actorIsStaff: true,
      generationId: 'gen-1',
      durationSec: null,
    }, WORKER_FFMPEG)

    expect(result).toMatchObject({ success: true, title: 'Morning Coffee', modelKey: 'topaz-proteus' })
    expect(mocks.showcaseVideoSize).toHaveBeenCalledWith(expect.any(String), WORKER_FFMPEG)
    expect(mocks.burnShowcaseLogo).toHaveBeenCalledWith(expect.objectContaining({ ffmpegPath: WORKER_FFMPEG }))
    expect(mocks.extractShowcaseFrame).toHaveBeenCalledWith(Buffer.from('burned-video'), 0.5, WORKER_FFMPEG)
    expect(uploads).toEqual([`showcase/${result.id}.mp4`, `showcase/${result.id}-poster.jpg`])
    expect(inserted[0]).toMatchObject({
      id: result.id,
      status: 'published',
      reviewed_by: 'staff-1',
      settings: expect.objectContaining({ width: 720, height: 1280, duration: 5, aspectRatio: '9:16' }),
    })
  })

  it('rebuilds the JSON job input and drops values of the wrong type', () => {
    expect(promoteInputFromJob({
      actorId: 'staff-1',
      actorEmail: 'ken@a47.ae',
      actorIsStaff: true,
      generationId: 'gen-1',
      videoUrl: '',
      durationSec: 'six',
      generateAudio: false,
      referenceImageUrls: ['https://media.example/ref.png', 3],
      useCase: 'not-a-label',
    })).toEqual({
      actorId: 'staff-1',
      actorEmail: 'ken@a47.ae',
      actorIsStaff: true,
      generationId: 'gen-1',
      videoUrl: undefined,
      modelKey: undefined,
      title: undefined,
      prompt: undefined,
      durationSec: null,
      aspectRatio: null,
      resolution: null,
      generateAudio: false,
      referenceImageUrl: null,
      referenceImageUrls: ['https://media.example/ref.png'],
      sourceVideoUrl: null,
      useCase: null,
    })
  })

  it('carries a known use-case label through the job (ENG-1316)', () => {
    expect(promoteInputFromJob({ actorId: 'staff-1', useCase: 'product' }).useCase).toBe('product')
  })
})
