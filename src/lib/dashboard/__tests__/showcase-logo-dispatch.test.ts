import { afterEach, describe, expect, it } from 'vitest'
import { postShowcaseLogoJob, showcaseLogoWorkerUrl } from '../showcase-logo-dispatch'

describe('showcase logo dispatch', () => {
  const keys = ['CRON_SECRET', 'PUBLIC_BASE_URL', 'NEXT_PUBLIC_APP_URL', 'VERCEL_URL', 'REEL_PREP_BASE_URL'] as const
  const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]))

  afterEach(() => {
    for (const key of keys) {
      if (previous[key] === undefined) delete process.env[key]
      else process.env[key] = previous[key]
    }
  })

  it('posts the job to the logo route with the cron secret', async () => {
    process.env.CRON_SECRET = 'cron-secret'
    process.env.PUBLIC_BASE_URL = 'https://stg.a47media.com'
    const calls: Array<{ url: string; init: RequestInit | undefined }> = []
    const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init })
      return new Response(JSON.stringify({ success: true, id: 'row-1' }), { status: 200 })
    }) as typeof fetch
    const payload = await postShowcaseLogoJob({ op: 'publish-held', id: 'row-1', actorId: 'staff-1' }, fetchImpl)
    expect(showcaseLogoWorkerUrl()).toBe('https://stg.a47media.com/api/internal/showcase-logo')
    expect(payload).toEqual({ success: true, id: 'row-1' })
    expect(calls[0]?.url).toBe('https://stg.a47media.com/api/internal/showcase-logo')
    expect(new Headers(calls[0]?.init?.headers).get('authorization')).toBe('Bearer cron-secret')
    expect(calls[0]?.init?.body).toBe(JSON.stringify({ op: 'publish-held', id: 'row-1', actorId: 'staff-1' }))
  })

  it('uses the public staging host when PUBLIC_BASE_URL is empty', () => {
    delete process.env.PUBLIC_BASE_URL
    delete process.env.NEXT_PUBLIC_APP_URL
    process.env.VERCEL_URL = 'a47-preview.vercel.app'
    process.env.REEL_PREP_BASE_URL = 'https://stg.a47media.com/'
    expect(showcaseLogoWorkerUrl()).toBe('https://stg.a47media.com/api/internal/showcase-logo')
  })

  it('uses NEXT_PUBLIC_APP_URL before the reel host', () => {
    delete process.env.PUBLIC_BASE_URL
    process.env.NEXT_PUBLIC_APP_URL = 'https://stg.a47media.com'
    process.env.REEL_PREP_BASE_URL = 'https://other.example'
    expect(showcaseLogoWorkerUrl()).toBe('https://stg.a47media.com/api/internal/showcase-logo')
  })

  it('surfaces the worker error', async () => {
    process.env.CRON_SECRET = 'cron-secret'
    process.env.PUBLIC_BASE_URL = 'https://stg.a47media.com'
    const fetchImpl = (async () => new Response(JSON.stringify({ error: 'ffmpeg is not available for the showcase logo' }), { status: 500 })) as typeof fetch
    await expect(postShowcaseLogoJob({ op: 'publish-held', id: 'row-1', actorId: 'staff-1' }, fetchImpl)).rejects.toThrow('ffmpeg is not available for the showcase logo')
  })
})
