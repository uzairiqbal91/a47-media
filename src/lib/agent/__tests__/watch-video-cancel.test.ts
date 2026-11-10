/**
 * ENG-1929 — the real caller cancels ffmpeg. `watchVideoTarget` is what research's video reader runs:
 * given a signal, it must hand it to the shrink, so aborting it kills the running ffmpeg, removes the
 * watch's temp folder and never sends the clip. Acquisition and the model call are mocked; the shrink
 * is the real `prepareVideoForAnalysis` on a real clip.
 */
import { execFile } from 'node:child_process'
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { beforeEach, describe, it, expect, vi } from 'vitest'

vi.hoisted(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://projectref.supabase.co'
})

const acquireMock = vi.fn()
vi.mock('@/lib/ingest/social-post-media', async (orig) => {
  const actual = await orig<typeof import('@/lib/ingest/social-post-media')>()
  return { ...actual, acquireSocialVideo: (...a: unknown[]) => acquireMock(...a) }
})
const bytesMock = vi.fn()
vi.mock('@/lib/agent/watch-video', async (orig) => {
  const actual = await orig<typeof import('@/lib/agent/watch-video')>()
  return { ...actual, analyzeVideoBytes: (...a: unknown[]) => bytesMock(...a) }
})

import { ffmpegBinaryPath } from '@/lib/clip-reel/compose-seventy-thirty'
import { SHRINK_ABOVE_BYTES } from '@/lib/agent/watch-video'
import { watchVideoTarget } from '@/lib/agent/watch-video-run'
import { classifyWatchUrl } from '@/lib/ingest/social-post-media'
import type { SupabaseClient } from '@supabase/supabase-js'

const execFileAsync = promisify(execFile)
const TIKTOK = 'https://www.tiktok.com/@tiktok/video/7680721699171601694'

beforeEach(() => vi.clearAllMocks())

describe('ENG-1929 — watchVideoTarget passes its signal to ffmpeg', () => {
  const ffmpeg = ffmpegBinaryPath()
  it.skipIf(!ffmpeg)('aborting the signal kills the shrink, removes the temp folder and sends nothing', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'eng-1929-run-cancel-'))
    try {
      // Long enough at 1080p that the shrink cannot finish before the cancel lands.
      const clip = join(dir, 'long.mp4')
      await execFileAsync(ffmpeg!, ['-hide_banner', '-nostdin', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=1920x1080:rate=30:duration=60', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '40', clip])
      // Reported over the shrink line, so the real shrink path runs on the real file.
      acquireMock.mockImplementationOnce(async (_t: unknown, opts: { destDir: string }) => ({
        ok: true, platform: 'tiktok', path: clip, bytes: SHRINK_ABOVE_BYTES + 1, sourceUrl: TIKTOK, durationSeconds: 60, destDir: opts.destDir,
      }))
      const target = classifyWatchUrl(TIKTOK)
      if (!target.ok) throw new Error('fixture url not watchable')
      const controller = new AbortController()
      const reason = new Error('research deadline')
      const started = Date.now()
      const watch = watchVideoTarget(target, {
        serviceClient: {} as SupabaseClient,
        workspaceId: '11111111-1111-1111-1111-111111111111',
        actorUserId: 'user-1',
        signal: controller.signal,
      })
      watch.catch(() => undefined)
      let shrinkDir: string | null = null
      while (!shrinkDir && Date.now() - started < 10_000) {
        const { stdout } = await execFileAsync('ps', ['-eo', 'args='])
        const line = stdout.split('\n').find((l) => l.includes(clip) && l.includes('prepared.mp4'))
        shrinkDir = line ? dirname(line.trim().split(' ').pop()!) : null
        if (!shrinkDir) await new Promise((r) => setTimeout(r, 50))
      }
      expect(shrinkDir).toMatch(/a47-watch-/)
      // The acquisition got the same signal (it cancels Instagram's sound join).
      expect((acquireMock.mock.calls[0][1] as { signal?: AbortSignal }).signal).toBe(controller.signal)
      const watchDir = (acquireMock.mock.calls[0][1] as { destDir: string }).destDir
      controller.abort(reason)
      await expect(watch).rejects.toBe(reason)
      expect(Date.now() - started).toBeLessThan(20_000)
      const { stdout } = await execFileAsync('ps', ['-eo', 'stat=,args='])
      expect(stdout.split('\n').filter((l) => l.includes(clip) && !l.trim().startsWith('Z'))).toEqual([])
      await expect(stat(shrinkDir!)).rejects.toThrow()
      await expect(stat(watchDir)).rejects.toThrow()
      expect(bytesMock).not.toHaveBeenCalled()
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }, 60_000)

  it('a watch cancelled while waiting for its turn never loads its clip', async () => {
    acquireMock.mockResolvedValueOnce({ ok: true, platform: 'tiktok', path: '/nonexistent/clip.mp4', bytes: 1024, sourceUrl: TIKTOK, durationSeconds: 10 })
    const target = classifyWatchUrl(TIKTOK)
    if (!target.ok) throw new Error('fixture url not watchable')
    const controller = new AbortController()
    const reason = new Error('research deadline')
    const watch = watchVideoTarget(target, {
      serviceClient: {} as SupabaseClient,
      workspaceId: '11111111-1111-1111-1111-111111111111',
      actorUserId: 'user-1',
      signal: controller.signal,
      // The gate opens only after the cancel.
      holdingBytes: async (run) => { controller.abort(reason); return run() },
    })
    await expect(watch).rejects.toBe(reason)
    expect(bytesMock).not.toHaveBeenCalled()
  })
})
