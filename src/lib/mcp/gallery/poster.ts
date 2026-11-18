import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { promisify } from 'node:util'
import ffmpegStatic from 'ffmpeg-static'
import sharp from 'sharp'
import { isAllowedClientVideoDownloadUrl } from '@/lib/ai/ai-video-providers'
import { GALLERY_THUMB_EDGE } from '@/lib/mcp/gallery/constants'
import { isAllowedMediaPreviewUrl } from '@/lib/mcp/preview-fetch'

const execFileAsync = promisify(execFile)

function ffmpegBinaryPath(): string | null {
  const candidate = (ffmpegStatic as unknown as string | null) ?? null
  if (!candidate) return null
  return existsSync(/* turbopackIgnore: true */ candidate) ? candidate : null
}

export function galleryFrameAllowed(url: string): boolean {
  return isAllowedMediaPreviewUrl(url) || isAllowedClientVideoDownloadUrl(url)
}

/**
 * ENG-2124: the only protocols ffmpeg may open for this URL. The URL is already allowlisted, but
 * this also stops a file it reads from pointing ffmpeg at a local file or another protocol.
 * Plain http is only ever a local Supabase in development.
 */
export function frameProtocols(url: string): string {
  return url.startsWith('http://') ? 'http,tcp' : 'https,tls,tcp'
}

/** One square WebP from the first frame. Null when ffmpeg or the file is unavailable. */
export async function videoFrameWebp(url: string): Promise<Buffer | null> {
  if (!galleryFrameAllowed(url)) return null
  const binary = ffmpegBinaryPath()
  if (!binary) return null
  try {
    const { stdout } = await execFileAsync(binary, [
      '-hide_banner',
      '-loglevel', 'error',
      '-nostdin',
      '-ss', '0',
      '-protocol_whitelist', frameProtocols(url),
      '-i', url,
      '-frames:v', '1',
      '-f', 'image2pipe',
      '-vcodec', 'mjpeg',
      'pipe:1',
    ], { timeout: 20_000, maxBuffer: 8 * 1024 * 1024, encoding: 'buffer' })
    const bytes = Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout)
    if (bytes.length === 0) return null
    return sharp(bytes)
      .rotate()
      .resize({
        width: GALLERY_THUMB_EDGE,
        height: GALLERY_THUMB_EDGE,
        fit: 'cover',
        position: 'centre',
      })
      .webp({ quality: 60 })
      .toBuffer()
  } catch {
    return null
  }
}
