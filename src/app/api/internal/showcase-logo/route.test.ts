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
    const binary = showcaseWorkerFfmpegPath()
    expect(binary).toBe(join(process.cwd(), 'node_modules/showcase-ffmpeg/ffmpeg'))
    expect(binary).not.toBe('/usr/bin/ffmpeg')
    expect(existsSync(binary as string)).toBe(true)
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
