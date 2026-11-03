// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { SupabaseClient } from '@supabase/supabase-js'
import { creatorCropArgs, creatorCropDimensions, createCreatorVideoCrop, creatorVerticalPath } from '../creator-video-crop'
import { ffmpegBinaryPath, probeMedia } from '@/lib/clip-reel/compose-seventy-thirty'

const binary = ffmpegBinaryPath()
const run = promisify(execFile)
const temp: string[] = []
afterEach(async () => { vi.unstubAllEnvs(); await Promise.all(temp.splice(0).map(dir => rm(dir, { recursive: true, force: true }))) })
const source = { id: 'video-1', publisher_id: 'owner', status: 'completed', storage_provider: 'supabase', storage_path: 'owner/video-1.mp4' }
function storage() {
  const upload = vi.fn(async () => ({ error: null }))
  const signed = vi.fn(async (path: string) => ({ data: { signedUrl: `https://project.supabase.co/storage/v1/object/sign/ai_videos/${path}?token=test` }, error: null }))
  const info = vi.fn(async () => ({ data: null, error: { message: 'Object not found' } }))
  const client = { storage: { from: () => ({ upload, createSignedUrl: signed, info }) } } as unknown as SupabaseClient
  return { client, upload, signed, info }
}
describe('creator private vertical crop', () => {
  it('keeps exact 9:16 and avoids enlarging portrait, landscape or square sources', () => {
    for (const [width, height] of [[960, 536], [1080, 1920], [512, 512]]) {
      const result = creatorCropDimensions(width, height)
      expect(result.width * 16).toBe(result.height * 9)
      expect(result.width).toBeLessThanOrEqual(width); expect(result.height).toBeLessThanOrEqual(height)
      expect(result.width % 2).toBe(0); expect(result.height % 2).toBe(0)
    }
    for (const invalid of [0, NaN, Infinity, 20000]) expect(() => creatorCropDimensions(invalid, 1000)).toThrow()
  })
  it('refuses unfinished, workspace and foreign-owned media before processing', async () => {
    const { client, upload, signed } = storage()
    const crop = createCreatorVideoCrop({ binaryPath: () => 'ffmpeg' })
    await expect(crop(client, { ...source, status: 'processing' })).rejects.toThrow('completed personal')
    await expect(crop(client, { ...source, client_workspace_id: 'workspace' })).rejects.toThrow('completed personal')
    await expect(crop(client, { ...source, storage_path: 'other/video.mp4', video_url: null })).rejects.toThrow('not available')
    expect(signed).not.toHaveBeenCalled(); expect(upload).not.toHaveBeenCalled()
  })
  it('refuses a bounded downloader failure before probing or encoding', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://project.supabase.co')
    const { client, upload } = storage()
    const probe = vi.fn(); const encode = vi.fn()
    const crop = createCreatorVideoCrop({ binaryPath: () => 'ffmpeg', probe, run: encode,
      download: vi.fn(async () => ({ ok: false as const, reason: 'over cap' })) })
    await expect(crop(client, source)).rejects.toThrow('downloaded safely')
    expect(probe).not.toHaveBeenCalled(); expect(encode).not.toHaveBeenCalled(); expect(upload).not.toHaveBeenCalled()
  })
  it('does not pass remote protocols or metadata through the encoder', () => {
    const args = creatorCropArgs('/tmp/input.mp4', '/tmp/output.mp4', { width: 288, height: 512 })
    expect(args).toEqual(expect.arrayContaining(['file,pipe', '-map_metadata', '-1', '-xerror']))
    expect(args).toContain('0:a:0?')
  })
  it.skipIf(!binary).each(['landscape', 'phone-rotation'])('encodes actual %s video with audio to a private derivative and preserves its original', async orientation => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://project.supabase.co')
    const dir = await mkdtemp(join(tmpdir(), 'creator-crop-smoke-')); temp.push(dir)
    const original = join(dir, 'original.mp4')
    await run(binary!, ['-hide_banner', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=12', '-f', 'lavfi', '-i', 'sine=frequency=440', '-t', '1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', original])
    const input = orientation === 'phone-rotation' ? join(dir, 'rotated.mp4') : original
    if (orientation === 'phone-rotation') {
      // `-metadata rotate=` is ignored by ffmpeg 7 (the Linux ffmpeg-static build CI and production run);
      // `-display_rotation` writes the display matrix a real phone video carries, on 6 and 7 (ENG-1861).
      await run(binary!, ['-hide_banner', '-y', '-display_rotation:v:0', '90', '-i', original, '-c', 'copy', input])
      expect(Math.abs((await probeMedia(input, binary)).rotationDegrees!)).toBe(90)
    }
    const originalBytes = await readFile(input)
    const { client, upload, signed } = storage()
    upload.mockImplementation(async (_path?: unknown, bytes?: unknown) => {
      await writeFile(join(dir, 'actual.mp4'), bytes as Uint8Array); return { error: null }
    })
    const crop = createCreatorVideoCrop({ binaryPath: () => binary, download: async (_url, options) => {
      await writeFile(options.destPath, originalBytes)
      return { ok: true, path: options.destPath, bytes: originalBytes.length, contentType: 'video/mp4' }
    } })
    const result = await crop(client, source)
    const actual = await probeMedia(join(dir, 'actual.mp4'), binary)
    expect(actual.width! * 16).toBe(actual.height! * 9); expect(actual.hasAudio).toBe(true)
    expect(actual.durationSeconds).toBeCloseTo(1, 1)
    expect(result.vertical_path).toBe(creatorVerticalPath('owner', 'video-1'))
    expect(upload).toHaveBeenCalledWith(result.vertical_path, expect.any(Buffer), { contentType: 'video/mp4', upsert: false })
    expect(signed).toHaveBeenLastCalledWith(result.vertical_path, 3600)
    expect(await readFile(input)).toEqual(originalBytes)
  }, 20000)
})
