import 'server-only'
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { SupabaseClient } from '@supabase/supabase-js'
import { ffmpegBinaryPath, hdrSource, probeMedia, toneMapSteps, withToneMapFallback, type ProbedMedia } from '@/lib/clip-reel/compose-seventy-thirty'
import { downloadBoundedVideo } from '@/lib/net/download-bounded-video'
import { videoObjectPathForSign, VIDEO_SIGNED_TTL_SECONDS } from '@/lib/storage/studio-signed-playback'

const BUCKET = 'ai_videos'
export const MAX_CROP_SOURCE_BYTES = 100 * 1024 * 1024
export const MAX_CROP_OUTPUT_BYTES = 50 * 1024 * 1024
export const MAX_CROP_SECONDS = 180
const execute = promisify(execFile)
export class CreatorVideoCropError extends Error {
  constructor(message: string, readonly status = 400) { super(message); this.name = 'CreatorVideoCropError' }
}
export interface CropSource {
  id: string; publisher_id: string; status: string; client_workspace_id?: string | null
  storage_path?: string | null; storage_provider?: string | null; video_url?: string | null
}
export function creatorVerticalPath(publisherId: string, generationId: string): string {
  return `${publisherId}/${generationId}-social-vertical.mp4`
}

function cropBinaryPath(): string | null {
  // Match the existing showcase worker's traced-binary posture. A literal cwd join makes Next
  // trace the whole checkout. The route's explicit include ships only this separately staged file.
  const cwd = (Function(Buffer.from('cmV0dXJuIHByb2Nlc3MuY3dkKCk=', 'base64').toString()) as () => string)()
  const relative = Buffer.from('bm9kZV9tb2R1bGVzL3Nob3djYXNlLWZmbXBlZy9mZm1wZWc=', 'base64').toString()
  const staged = `${cwd}/${relative}`
  if (existsSync(staged)) return staged
  return process.env.NODE_ENV !== 'production' ? ffmpegBinaryPath() : null
}

/** Exact 9:16 without enlarging the source. Multiples of 32 yield even H.264 sides. */
export function creatorCropDimensions(width: number, height: number): { width: number; height: number } {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 90 || height < 160 || width > 8192 || height > 8192 || width * height > 3840 * 2160) {
    throw new CreatorVideoCropError('This video is too small or has unsupported dimensions.')
  }
  const targetHeight = Math.floor(Math.min(height, width * 16 / 9, 1280) / 32) * 32
  if (targetHeight < 160) throw new CreatorVideoCropError('This video is too small to make vertical.')
  return { width: targetHeight * 9 / 16, height: targetHeight }
}
export function creatorCropArgs(inputPath: string, outputPath: string, dimensions: { width: number; height: number }, toneMap: readonly string[] = []): string[] {
  return ['-hide_banner', '-nostdin', '-y', '-xerror', '-protocol_whitelist', 'file,pipe', '-i', inputPath,
    '-map', '0:v:0', '-map', '0:a:0?', '-sn', '-dn', '-map_metadata', '-1',
    '-vf', [`scale=${dimensions.width}:${dimensions.height}:force_original_aspect_ratio=increase`, `crop=${dimensions.width}:${dimensions.height}`, ...toneMap, 'setsar=1'].join(','),
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', '-pix_fmt', 'yuv420p', '-threads', '2',
    '-maxrate', '4M', '-bufsize', '8M', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart',
    '-fs', String(MAX_CROP_OUTPUT_BYTES + 1), outputPath]
}
function validateProbe(probed: ProbedMedia): { width: number; height: number } {
  if (!probed.videoCodec || !probed.width || !probed.height || !Number.isFinite(probed.durationSeconds) || !probed.durationSeconds || probed.durationSeconds < 0 || probed.durationSeconds > MAX_CROP_SECONDS) {
    throw new CreatorVideoCropError('Use a completed video up to 3 minutes long.')
  }
  return creatorCropDimensions(probed.width, probed.height)
}
async function sourceUrl(service: SupabaseClient, source: CropSource): Promise<{ url: string; hostname: string }> {
  let url: string
  if (source.storage_provider === 'tos') {
    throw new CreatorVideoCropError('This video must finish saving to private storage before it can be made vertical.', 409)
  }
  const path = videoObjectPathForSign(source)
  if (!path || !path.startsWith(`${source.publisher_id}/`) || path.split('/').some(part => !part || part === '.' || part === '..') || /[\\?#%\x00-\x1f]/.test(path)) throw new CreatorVideoCropError('The original video is not available yet. Refresh and try again.', 409)
  const { data, error } = await service.storage.from(BUCKET).createSignedUrl(path, VIDEO_SIGNED_TTL_SECONDS)
  if (error || !data?.signedUrl) throw new CreatorVideoCropError('The original video could not be read.', 503)
  url = data.signedUrl
  const expected = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? '').hostname
  if (new URL(url).hostname !== expected) throw new CreatorVideoCropError('Video storage returned an invalid link.', 503)
  return { url, hostname: expected }
}

interface CropDependencies {
  binaryPath: () => string | null
  probe: (path: string, binary: string) => Promise<ProbedMedia>
  download: typeof downloadBoundedVideo
  run: (binary: string, args: string[], signal: AbortSignal) => Promise<unknown>
}
export function createCreatorVideoCrop(dependencies: Partial<CropDependencies> = {}) {
  const deps: CropDependencies = {
    binaryPath: cropBinaryPath, probe: probeMedia, download: downloadBoundedVideo,
    run: (binary, args, signal) => execute(binary, args, { signal, timeout: 120_000, maxBuffer: 256 * 1024, killSignal: 'SIGKILL', shell: false }),
    ...dependencies,
  }
  return async function crop(service: SupabaseClient, source: CropSource): Promise<{ vertical_path: string; mediaUrl: string; width: number; height: number; durationSeconds: number }> {
    if (source.status !== 'completed' || source.client_workspace_id) throw new CreatorVideoCropError('Only your completed personal videos can be made vertical.', 409)
    const binary = deps.binaryPath()
    if (!binary) throw new CreatorVideoCropError('Video tools are unavailable. Please try again later.', 503)
    const signal = AbortSignal.timeout(240_000)
    const path = creatorVerticalPath(source.publisher_id, source.id)
    const dir = await mkdtemp(join(tmpdir(), 'creator-social-crop-'))
    const input = join(dir, 'source.mp4')
    const output = join(dir, 'vertical.mp4')
    try {
      // A cached derivative must still exist and be a bounded real video.
      const { data: cached, error: cachedError } = await service.storage.from(BUCKET).info(path)
      if (cachedError && !/not found|does not exist/i.test(cachedError.message)) throw new CreatorVideoCropError('The vertical video could not be checked. Please try again.', 503)
      if (cached && typeof cached.size === 'number' && cached.size > 0 && cached.size <= MAX_CROP_OUTPUT_BYTES && cached.contentType?.startsWith('video/')) {
        const { data: signed } = await service.storage.from(BUCKET).createSignedUrl(path, VIDEO_SIGNED_TTL_SECONDS)
        if (signed?.signedUrl) {
          const hostname = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? '').hostname
          const downloaded = await deps.download(signed.signedUrl, { destPath: output, maxBytes: MAX_CROP_OUTPUT_BYTES, allowHostSuffixes: [hostname], timeoutMs: 30_000 })
          if (downloaded.ok) {
            const probe = await deps.probe(output, binary)
            validateProbe(probe)
            if (probe.width! * 16 === probe.height! * 9) return { vertical_path: path, mediaUrl: signed.signedUrl, width: probe.width!, height: probe.height!, durationSeconds: probe.durationSeconds! }
          }
        }
      }
      if (cached) throw new CreatorVideoCropError('The saved vertical video could not be verified. Please contact support.', 422)
      signal.throwIfAborted()
      const original = await sourceUrl(service, source)
      const downloaded = await deps.download(original.url, { destPath: input, maxBytes: MAX_CROP_SOURCE_BYTES, allowHostSuffixes: [original.hostname], timeoutMs: 45_000 })
      if (!downloaded.ok) throw new CreatorVideoCropError('The original video could not be downloaded safely. Please try again.', 503)
      signal.throwIfAborted()
      const probed = await deps.probe(input, binary)
      const dimensions = validateProbe(probed)
      signal.throwIfAborted()
      await withToneMapFallback(hdrSource(probed), hdr => deps.run(binary, creatorCropArgs(input, output, dimensions, toneMapSteps(hdr)), signal), 'creator-social-crop')
      const size = (await stat(output)).size
      if (!size || size > MAX_CROP_OUTPUT_BYTES) throw new CreatorVideoCropError('The vertical video is too large. Use a shorter video.')
      const finalProbe = await deps.probe(output, binary)
      validateProbe(finalProbe)
      if (finalProbe.width !== dimensions.width || finalProbe.height !== dimensions.height
        || Math.abs(finalProbe.durationSeconds! - probed.durationSeconds!) > 0.5
        || (probed.hasAudio && !finalProbe.hasAudio)) throw new CreatorVideoCropError('The vertical video could not be finished correctly. Please try again.', 503)
      signal.throwIfAborted()
      const { error: uploadError } = await service.storage.from(BUCKET).upload(path, await readFile(output), { contentType: 'video/mp4', upsert: false })
      // Two requests can make the same immutable derivative; one writer wins, the other uses it.
      if (uploadError && !/already exists|duplicate/i.test(uploadError.message)) throw new CreatorVideoCropError('The vertical video could not be saved.', 503)
      const { data: signed, error: signError } = await service.storage.from(BUCKET).createSignedUrl(path, VIDEO_SIGNED_TTL_SECONDS)
      if (signError || !signed?.signedUrl) throw new CreatorVideoCropError('The vertical video could not be opened.', 503)
      return { vertical_path: path, mediaUrl: signed.signedUrl, ...dimensions, durationSeconds: finalProbe.durationSeconds! }
    } finally { await rm(dir, { recursive: true, force: true }) }
  }
}
export const cropCreatorVideo = createCreatorVideoCrop()
