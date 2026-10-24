// @vitest-environment node
/**
 * ENG-1230 — `keepSource` against a bucket that refuses files over 50 MB (as `ai_videos` does on
 * staging and production): an under-limit clip is kept as it is; an over-limit one is kept as a
 * smaller copy cut to its window, or reported too large — never a failed upload.
 */
import { mkdtemp, rm, truncate, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const BUCKET_LIMIT = 52_428_800
const m = vi.hoisted(() => ({
  upload: vi.fn(),
  shrink: vi.fn(),
  copyBytes: 20 * 1024 * 1024,
}))
vi.mock('@/lib/storage/upload-video', () => ({ uploadVideoToStorage: m.upload, deleteVideoFromStorage: vi.fn() }))
vi.mock('../keep-source', async (orig) => ({ ...(await orig<typeof import('../keep-source')>()), shrinkForKeeping: m.shrink }))
vi.mock('../compose-seventy-thirty', async (orig) => ({ ...(await orig<typeof import('../compose-seventy-thirty')>()), probeMedia: async () => ({ durationSeconds: 90, width: 960, height: 720, hasAudio: true }) }))

import { keepSource } from '../prepare-reel'
import { shrinkLimitMs, shrinkNeedsMs, smallerCopyFrame } from '../keep-source'

let dir = ''
const service = {} as never

beforeEach(async () => {
  vi.clearAllMocks()
  dir = await mkdtemp(join(tmpdir(), 'keep-upload-'))
  m.copyBytes = 20 * 1024 * 1024
  // The bucket: anything over its limit is refused, as Supabase refuses it.
  m.upload.mockImplementation(async (buffer: Buffer, owner: string, rowId: string) => {
    if (buffer.length > BUCKET_LIMIT) throw new Error('The object exceeded the maximum allowed size')
    return { storagePath: `${owner}/${rowId}.mp4`, videoUrl: `https://cdn/${rowId}.mp4`, storageProvider: 'supabase' }
  })
  m.shrink.mockImplementation(async (_src: string, dest: string) => {
    await writeFile(dest, '')
    await truncate(dest, m.copyBytes)
  })
})
afterEach(async () => { if (dir) await rm(dir, { recursive: true, force: true }) })

/** A file of `bytes` (sparse: nothing is really written). */
async function file(name: string, bytes: number): Promise<string> {
  const path = join(dir, name)
  await writeFile(path, '')
  await truncate(path, bytes)
  return path
}
const fit = (extra: Record<string, unknown> = {}) => ({ durationSeconds: 285, window: { startSeconds: 200, endSeconds: 230 }, budgetMs: () => 200_000, ...extra })

describe('keepSource (ENG-1230)', () => {
  it('an under-limit clip is kept exactly as it is: no copy, no cut', async () => {
    const path = await file('small.mp4', 1024)
    const out = await keepSource(service, 'owner-1', 'reel-src-1', path, fit())
    expect(out).toEqual({ kept: { source_storage_path: 'owner-1/reel-src-1.mp4', source_storage_provider: 'supabase', source_video_url: 'https://cdn/reel-src-1.mp4' }, cut: null, path })
    expect(m.shrink).not.toHaveBeenCalled()
    expect((m.upload.mock.calls[0][0] as Buffer).length).toBe(1024)
  })

  it('the 60 MB clip is kept as a smaller copy cut to its window: under the limit, its offset returned', async () => {
    const path = await file('src.mp4', 62_893_481)
    const onCompute = vi.fn(async () => undefined)
    const out = await keepSource(service, 'owner-1', 'chat-reel-src-1', path, fit({ onCompute }))
    // ENG-1600 — with the copy's own frame (as read), for the makers' crops.
    expect(out).toMatchObject({ kept: { source_storage_path: 'owner-1/chat-reel-src-1.mp4' }, cut: { fromSeconds: 170, seconds: 90, originalSeconds: 285, width: 960, height: 720 }, path: `${path}.kept.mp4` })
    expect(m.shrink).toHaveBeenCalledWith(path, `${path}.kept.mp4`, expect.objectContaining({ fromSeconds: 170, seconds: 90 }), expect.any(Number))
    // What reached the bucket is the copy, under its limit.
    expect(m.upload).toHaveBeenCalledTimes(1)
    expect((m.upload.mock.calls[0][0] as Buffer).length).toBe(20 * 1024 * 1024)
    // The copy's compute is recorded like a render's.
    expect(onCompute).toHaveBeenCalledTimes(1)
  })

  it('an over-limit clip whose window is not known yet is not uploaded: too large, to be kept after the watch', async () => {
    const path = await file('src.mp4', 62_893_481)
    expect(await keepSource(service, 'owner-1', 'vet-src-1', path)).toEqual({ kept: null, why: 'too_large' })
    expect(m.upload).not.toHaveBeenCalled()
    expect(m.shrink).not.toHaveBeenCalled()
  })

  it('a copy still over the safe size is not uploaded: too large', async () => {
    m.copyBytes = 46 * 1024 * 1024
    const path = await file('src.mp4', 62_893_481)
    expect(await keepSource(service, 'owner-1', 'r', path, fit())).toEqual({ kept: null, why: 'too_large' })
    expect(m.upload).not.toHaveBeenCalled()
  })

  it('no time left for the copy: too large, and nothing is started', async () => {
    const path = await file('src.mp4', 62_893_481)
    // ENG-1600 — said to be for want of time: a longer slot may keep it.
    expect(await keepSource(service, 'owner-1', 'r', path, fit({ budgetMs: () => 5_000 }))).toEqual({ kept: null, why: 'too_large', noTime: true })
    expect(m.shrink).not.toHaveBeenCalled()
  })

  it('a copy that ffmpeg cannot make: too large (the plain reason), never a crash', async () => {
    m.shrink.mockRejectedValueOnce(new Error('ffmpeg exited 1'))
    const path = await file('src.mp4', 62_893_481)
    expect(await keepSource(service, 'owner-1', 'r', path, fit())).toEqual({ kept: null, why: 'too_large' })
  })

  it('ENG-1600 — a copy stopped at its slot\'s room is for want of time; one stopped at its own limit, or failed, is not', async () => {
    const path = await file('src.mp4', 62_893_481)
    const killed = () => Object.assign(new Error('Command failed: ffmpeg'), { killed: true, signal: 'SIGKILL' })
    // Prod, 24 Oct: the 85.7 s full-HD clip's 720p copy (~119 s estimated) killed in a slot with 167 s left.
    const prod = fit({ durationSeconds: 85.73, window: { startSeconds: 0, endSeconds: 85.73 }, ...smallerCopyFrame(1920, 1080) })
    m.shrink.mockRejectedValueOnce(killed())
    expect(await keepSource(service, 'owner-1', 'r', path, { ...prod, budgetMs: () => 167_000 })).toEqual({ kept: null, why: 'too_large', noTime: true })
    expect(m.shrink.mock.calls[0][3]).toBe(167_000)
    // A long slot gives it twice its estimate, past ffmpeg's usual 2 minutes; stopped there, it is not put off again.
    m.shrink.mockRejectedValueOnce(killed())
    expect(await keepSource(service, 'owner-1', 'r', path, { ...prod, budgetMs: () => 330_000 })).toEqual({ kept: null, why: 'too_large' })
    expect(m.shrink.mock.calls[1][3]).toBe(shrinkLimitMs(shrinkNeedsMs({ seconds: 85.73 }, smallerCopyFrame(1920, 1080).pixels), 330_000))
    expect(m.shrink.mock.calls[1][3]).toBeGreaterThan(120_000)
    m.shrink.mockRejectedValueOnce(new Error('ffmpeg exited 1'))
    expect(await keepSource(service, 'owner-1', 'r', path, { ...prod, budgetMs: () => 167_000 })).toEqual({ kept: null, why: 'too_large' })
  })

  it('ENG-1600 — a copy with no frame known still stops near ffmpeg\'s usual 2 minutes, however long the slot', async () => {
    const path = await file('src.mp4', 62_893_481)
    await keepSource(service, 'owner-1', 'r', path, fit({ budgetMs: () => 400_000 }))
    expect(m.shrink.mock.calls[0][3]).toBe(120_000)
  })

  it('an upload that fails for another reason is a plain failure', async () => {
    m.upload.mockRejectedValueOnce(new Error('network'))
    const path = await file('small.mp4', 1024)
    expect(await keepSource(service, 'owner-1', 'r', path)).toEqual({ kept: null, why: 'failed' })
  })
})
