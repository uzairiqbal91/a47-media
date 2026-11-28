import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

describe('showcase logo worker', () => {
  const original = process.env.CRON_SECRET

  afterEach(() => {
    if (original === undefined) delete process.env.CRON_SECRET
    else process.env.CRON_SECRET = original
    vi.resetModules()
  })

  it('rejects a caller without the cron secret', async () => {
    process.env.CRON_SECRET = 'cron-secret'
    const { POST } = await import('./route')
    const response = await POST(new Request('http://localhost/api/internal/showcase-logo', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ op: 'publish-held', id: 'row-1', actorId: 'staff-1' }),
    }))
    expect(response.status).toBe(401)
  })

  it('resolves the staged binary instead of a system ffmpeg', async () => {
    const { showcaseWorkerFfmpegPath } = await import('./route')
    const staged = join(process.cwd(), 'node_modules/showcase-ffmpeg/ffmpeg')
    // `npm run build` stages the binary (scripts/stage-showcase-ffmpeg.mjs). A test run without a
    // build has none, and the route must then report null rather than fall back to a system ffmpeg.
    const wasStaged = existsSync(staged)
    const binary = showcaseWorkerFfmpegPath()
    expect(binary).not.toBe('/usr/bin/ffmpeg')
    if (wasStaged) expect(binary).toBe(staged)
    else expect(binary).toBeNull()
  })

  it('holds a logo claim longer than the route may run (ENG-1520)', async () => {
    const { maxDuration } = await import('./route')
    const { SHOWCASE_LOGO_CLAIM_MS } = await import('@/lib/dashboard/showcase-logo-publish')
    expect(SHOWCASE_LOGO_CLAIM_MS).toBeGreaterThan(maxDuration * 1000)
  })

  it('rejects a job the worker does not understand', async () => {
    process.env.CRON_SECRET = 'cron-secret'
    const { POST } = await import('./route')
    const response = await POST(new Request('http://localhost/api/internal/showcase-logo', {
      method: 'POST',
      headers: { authorization: 'Bearer cron-secret', 'content-type': 'application/json' },
      body: JSON.stringify({ op: 'nope' }),
    }))
    expect(response.status).toBe(400)
  })

  describe('scheduled run (ENG-1520)', () => {
    const nextShowcaseLogoPost = vi.fn()
    const publishStoredShowcaseLogo = vi.fn()
    const backfillOneShowcaseCard = vi.fn()
    const service = { tag: 'service' }

    async function scheduledWorker() {
      process.env.CRON_SECRET = 'cron-secret'
      const stagedFs = async (importOriginal: () => Promise<typeof import('node:fs')>) => {
        const actual = await importOriginal()
        const fs = { ...actual, existsSync: () => true, chmodSync: () => undefined }
        return { ...fs, default: fs }
      }
      vi.doMock('node:fs', stagedFs)
      vi.doMock('fs', stagedFs)
      vi.doMock('@/lib/supabase/server', () => ({ createServiceClient: vi.fn(async () => service) }))
      vi.doMock('@/lib/dashboard/showcase-logo-publish', async (importOriginal) => ({
        ...(await importOriginal<typeof import('@/lib/dashboard/showcase-logo-publish')>()),
        nextShowcaseLogoPost,
        publishStoredShowcaseLogo,
      }))
      vi.doMock('@/lib/dashboard/showcase-card-media', () => ({ backfillOneShowcaseCard }))
      return import('./route')
    }

    function cronRequest(headers: Record<string, string> = { authorization: 'Bearer cron-secret' }) {
      return new Request('http://localhost/api/internal/showcase-logo', { method: 'GET', headers })
    }

    afterEach(() => {
      nextShowcaseLogoPost.mockReset()
      publishStoredShowcaseLogo.mockReset()
      backfillOneShowcaseCard.mockReset()
      vi.doUnmock('@/lib/dashboard/showcase-card-media')
      vi.doUnmock('node:fs')
      vi.doUnmock('fs')
      vi.doUnmock('@/lib/supabase/server')
      vi.doUnmock('@/lib/dashboard/showcase-logo-publish')
    })

    it('publishes the next held post that is ready for its logo', async () => {
      const row = { id: 'row-1', final_video_url: 'https://v3b.fal.media/files/final.mp4', logo_corner: 'top-right' }
      nextShowcaseLogoPost.mockResolvedValue(row)
      publishStoredShowcaseLogo.mockResolvedValue('published')
      const { GET } = await scheduledWorker()

      const response = await GET(cronRequest())

      expect(response.status).toBe(200)
      expect(await response.json()).toEqual({ idle: false, id: 'row-1', outcome: 'published' })
      expect(nextShowcaseLogoPost).toHaveBeenCalledWith(service)
      expect(publishStoredShowcaseLogo).toHaveBeenCalledWith(service, row, join(process.cwd(), 'node_modules/showcase-ffmpeg/ffmpeg'))
    })

    it('returns idle when nothing is waiting', async () => {
      nextShowcaseLogoPost.mockResolvedValue(null)
      backfillOneShowcaseCard.mockResolvedValue(null)
      const { GET } = await scheduledWorker()

      const response = await GET(cronRequest())

      expect(response.status).toBe(200)
      expect(await response.json()).toEqual({ idle: true })
      expect(nextShowcaseLogoPost).toHaveBeenCalledTimes(1)
      expect(publishStoredShowcaseLogo).not.toHaveBeenCalled()
    })

    it('makes card files for one older post when no logo is waiting (ENG-1316)', async () => {
      nextShowcaseLogoPost.mockResolvedValue(null)
      backfillOneShowcaseCard.mockResolvedValue({ id: 'old-1', outcome: 'made' })
      const { GET } = await scheduledWorker()

      const response = await GET(cronRequest())

      expect(await response.json()).toEqual({ idle: false, card: { id: 'old-1', outcome: 'made' } })
      expect(backfillOneShowcaseCard).toHaveBeenCalledWith(service, join(process.cwd(), 'node_modules/showcase-ffmpeg/ffmpeg'))
      expect(publishStoredShowcaseLogo).not.toHaveBeenCalled()
    })

    it('refuses a scheduled call without the cron secret', async () => {
      const { GET } = await scheduledWorker()

      const missing = await GET(cronRequest({}))
      const wrong = await GET(cronRequest({ authorization: 'Bearer nope' }))

      expect(missing.status).toBe(401)
      expect(wrong.status).toBe(401)
      expect(nextShowcaseLogoPost).not.toHaveBeenCalled()
      expect(publishStoredShowcaseLogo).not.toHaveBeenCalled()
    })
  })

  describe('promote (ENG-1350)', () => {
    const promoteShowcaseInline = vi.fn()

    function promoteRequest(input: Record<string, unknown>) {
      return new Request('http://localhost/api/internal/showcase-logo', {
        method: 'POST',
        headers: { authorization: 'Bearer cron-secret', 'content-type': 'application/json' },
        body: JSON.stringify({ op: 'promote', input }),
      })
    }

    async function workerWithFfmpeg() {
      process.env.CRON_SECRET = 'cron-secret'
      const stagedFs = async (importOriginal: () => Promise<typeof import('node:fs')>) => {
        const actual = await importOriginal()
        const fs = { ...actual, existsSync: () => true, chmodSync: () => undefined }
        return { ...fs, default: fs }
      }
      vi.doMock('node:fs', stagedFs)
      vi.doMock('fs', stagedFs)
      vi.doMock('@/lib/supabase/server', () => ({ createServiceClient: vi.fn(async () => ({})) }))
      vi.doMock('@/lib/dashboard/showcase-promote-publish', async (importOriginal) => ({
        ...(await importOriginal<typeof import('@/lib/dashboard/showcase-promote-publish')>()),
        promoteShowcaseInline,
      }))
      return import('./route')
    }

    afterEach(() => {
      promoteShowcaseInline.mockReset()
      vi.doUnmock('node:fs')
      vi.doUnmock('fs')
      vi.doUnmock('@/lib/supabase/server')
      vi.doUnmock('@/lib/dashboard/showcase-promote-publish')
    })

    it('burns and publishes the promote with the staged binary instead of refusing it', async () => {
      promoteShowcaseInline.mockResolvedValue({ success: true, id: 'showcase-1', title: 'Coffee Cup', modelKey: 'topaz-proteus' })
      const { POST } = await workerWithFfmpeg()

      const response = await POST(promoteRequest({
        actorId: 'staff-1',
        actorEmail: 'ken@a47.ae',
        actorIsStaff: true,
        generationId: 'gen-1',
        modelKey: 'topaz-proteus',
        durationSec: null,
        referenceImageUrls: ['https://media.example/ref.png', 7],
      }))

      expect(response.status).toBe(200)
      expect(await response.json()).toEqual({ success: true, id: 'showcase-1', title: 'Coffee Cup', modelKey: 'topaz-proteus' })
      expect(promoteShowcaseInline).toHaveBeenCalledTimes(1)
      const [input, binary] = promoteShowcaseInline.mock.calls[0]
      expect(binary).toBe(join(process.cwd(), 'node_modules/showcase-ffmpeg/ffmpeg'))
      expect(input).toMatchObject({
        actorId: 'staff-1',
        actorEmail: 'ken@a47.ae',
        actorIsStaff: true,
        generationId: 'gen-1',
        modelKey: 'topaz-proteus',
        durationSec: null,
        referenceImageUrls: ['https://media.example/ref.png'],
      })
    })

    it('returns the promote failure as a readable error for the dispatcher', async () => {
      promoteShowcaseInline.mockRejectedValue(new Error('Showcase reviewer authorization required'))
      const { POST } = await workerWithFfmpeg()

      const response = await POST(promoteRequest({ actorId: 'outsider', actorEmail: 'outsider@gmail.com' }))

      expect(response.status).toBe(500)
      expect(await response.json()).toEqual({ error: 'Showcase reviewer authorization required' })
    })

    it('still refuses a promote without the cron secret', async () => {
      const { POST } = await workerWithFfmpeg()
      const response = await POST(new Request('http://localhost/api/internal/showcase-logo', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ op: 'promote', input: { actorId: 'staff-1' } }),
      }))
      expect(response.status).toBe(401)
      expect(promoteShowcaseInline).not.toHaveBeenCalled()
    })
  })
})
