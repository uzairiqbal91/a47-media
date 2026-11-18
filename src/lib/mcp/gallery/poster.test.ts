import { describe, expect, it, vi } from 'vitest'

const { calls } = vi.hoisted(() => ({ calls: [] as string[][] }))

vi.mock('node:child_process', () => ({
  execFile: (_bin: string, args: string[], _opts: unknown, done: (error: Error | null, out: unknown) => void) => {
    calls.push(args)
    done(null, { stdout: Buffer.alloc(0), stderr: '' })
  },
}))
vi.mock('node:fs', async (importOriginal) => ({ ...(await importOriginal<typeof import('node:fs')>()), existsSync: () => true }))
vi.mock('ffmpeg-static', () => ({ default: '/usr/bin/ffmpeg' }))
vi.mock('@/lib/ai/ai-video-providers', () => ({ isAllowedClientVideoDownloadUrl: () => false }))
vi.mock('@/lib/mcp/preview-fetch', () => ({ isAllowedMediaPreviewUrl: (url: string) => url.includes('.supabase.co') }))

import { frameProtocols, videoFrameWebp } from './poster'

describe('poster ffmpeg protocols (ENG-2124)', () => {
  it('lets ffmpeg open only https for an https clip, and only http for a local one', () => {
    expect(frameProtocols('https://x.supabase.co/a.mp4')).toBe('https,tls,tcp')
    expect(frameProtocols('http://127.0.0.1:54321/a.mp4')).toBe('http,tcp')
  })

  it('passes the protocol list to ffmpeg before the input', async () => {
    await videoFrameWebp('https://x.supabase.co/a.mp4')
    const args = calls.at(-1) ?? []
    const flag = args.indexOf('-protocol_whitelist')
    expect(flag).toBeGreaterThan(-1)
    expect(args[flag + 1]).toBe('https,tls,tcp')
    expect(flag).toBeLessThan(args.indexOf('-i'))
  })

  it('never starts ffmpeg for a link off the allowlist', async () => {
    const before = calls.length
    await expect(videoFrameWebp('https://evil.example/a.mp4')).resolves.toBeNull()
    expect(calls.length).toBe(before)
  })
})
