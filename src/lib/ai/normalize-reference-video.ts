import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { ffmpegBinaryPath, hdrSource, probeMedia, toneMapSteps, withToneMapFallback } from '@/lib/clip-reel/compose-seventy-thirty'
import { createServiceClient } from '@/lib/supabase/server'
import { studioPublicObjectUrl } from '@/lib/storage/studio-signed-playback'
import {
  SEEDANCE_MIN_PIXELS,
  buildReferenceNormalizeArgs,
  normalizedSiblingPath,
  referenceVideoNeedsNormalize,
  seedanceTargetSize,
} from '@/lib/ai/seedance-reference-video'

const BUCKET = 'ai_videos'
const execFileAsync = promisify(execFile)

type StorageClient = {
  storage: {
    from: (bucket: string) => {
      list: (folder: string, options: { search: string; limit: number }) => Promise<{ data: Array<{ name: string }> | null }>
      download: (path: string) => Promise<{ data: Blob | null; error: { message: string } | null }>
      upload: (path: string, body: Buffer, options: { contentType: string; upsert: boolean }) => Promise<{ error: { message: string } | null }>
    }
  }
}

async function downloadTo(service: StorageClient, storagePath: string, dest: string): Promise<void> {
  const downloaded = await service.storage.from(BUCKET).download(storagePath)
  if (downloaded.error || !downloaded.data) throw new Error('Could not read this video')
  await writeFile(dest, Buffer.from(await downloaded.data.arrayBuffer()))
}

async function probeFile(path: string) {
  const probed = await probeMedia(path)
  if (!probed.width || !probed.height) return null
  return { width: probed.width, height: probed.height, videoCodec: probed.videoCodec, hdr: hdrSource(probed), durationSec: probed.durationSeconds }
}

export async function normalizeOwnedReferenceVideo(storagePath: string): Promise<{
  url: string
  width: number
  height: number
  /** Measured length of the stored clip. Null when ffmpeg could not read it. */
  durationSec: number | null
  normalized: boolean
}> {
  const service = await createServiceClient() as StorageClient
  const sibling = normalizedSiblingPath(storagePath)
  const dir = await mkdtemp(join(tmpdir(), 'seedance-ref-'))
  const sourcePath = join(dir, 'source.mp4')
  const outPath = join(dir, 'out.mp4')
  try {
    if (sibling !== storagePath) {
      const folder = sibling.slice(0, sibling.lastIndexOf('/'))
      const name = sibling.slice(sibling.lastIndexOf('/') + 1)
      const listed = await service.storage.from(BUCKET).list(folder, { search: name, limit: 20 })
      if (listed.data?.some(item => item.name === name)) {
        await downloadTo(service, sibling, sourcePath)
        const existing = await probeFile(sourcePath)
        if (existing) {
          return {
            url: studioPublicObjectUrl(BUCKET, sibling),
            width: existing.width,
            height: existing.height,
            durationSec: existing.durationSec,
            normalized: false,
          }
        }
      }
    }

    await downloadTo(service, storagePath, sourcePath)
    const probed = await probeFile(sourcePath)
    if (!probed) throw new Error('Could not read this video')
    if (!referenceVideoNeedsNormalize({ ...probed, hdr: probed.hdr !== null })) {
      return {
        url: studioPublicObjectUrl(BUCKET, storagePath),
        width: probed.width,
        height: probed.height,
        durationSec: probed.durationSec,
        normalized: false,
      }
    }

    const target = seedanceTargetSize(probed.width, probed.height)
    if (target.width * target.height < SEEDANCE_MIN_PIXELS) {
      throw new Error('This video is too small to resize to 720p')
    }

    const binary = ffmpegBinaryPath()
    if (!binary) throw new Error('Video tools are unavailable')
    // An iPhone HDR clip is tone-mapped, so Seedance copies its colours, not a washed-out copy (ENG-839).
    await withToneMapFallback(
      probed.hdr,
      (hdr) =>
        execFileAsync(binary, buildReferenceNormalizeArgs(sourcePath, outPath, target.width, target.height, toneMapSteps(hdr)), {
          timeout: 90_000,
          maxBuffer: 8 * 1024 * 1024,
        }),
      'seedance-reference',
    )
    const bytes = await readFile(outPath)
    const uploaded = await service.storage.from(BUCKET).upload(sibling, bytes, { contentType: 'video/mp4', upsert: false })
    if (uploaded.error) throw new Error('Could not store the resized video')
    return {
      url: studioPublicObjectUrl(BUCKET, sibling),
      width: target.width,
      height: target.height,
      durationSec: probed.durationSec,
      normalized: true,
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
