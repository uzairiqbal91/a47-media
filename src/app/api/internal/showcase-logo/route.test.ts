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
      body: JSON.stringify({ op: 'publish-auto', id: 'row-1' }),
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
})
