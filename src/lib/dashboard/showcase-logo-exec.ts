import { execFile } from 'node:child_process'
import { chmodSync, existsSync, writeFileSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { SHOWCASE_LOGO_BYTES } from '@/lib/dashboard/showcase-logo-bytes'

const execFileAsync = promisify(execFile)

export const SHOWCASE_LOGO_CORNERS = ['bottom-right', 'bottom-left', 'top-right', 'top-left'] as const
export type ShowcaseLogoCorner = (typeof SHOWCASE_LOGO_CORNERS)[number]

const WIDTH_MIN = 0.08
const WIDTH_MAX = 0.5
const MARGIN_MIN = 8
const MARGIN_MAX = 128

function materializeLogo(name: keyof typeof SHOWCASE_LOGO_BYTES): string {
  const file = join(tmpdir(), name)
  if (!existsSync(file)) writeFileSync(file, Buffer.from(SHOWCASE_LOGO_BYTES[name], 'base64'))
  return file
}

const SEEDANCE_LOGO = () => materializeLogo('a47-logo-seedance.png')
const DEFAULT_LOGO = () => materializeLogo('a47-logo.png')

export function resolveShowcaseLogoPath(modelKey?: string | null): string {
  if (modelKey && modelKey.toLowerCase().includes('seedance-2-5')) return SEEDANCE_LOGO()
  return DEFAULT_LOGO()
}

export function showcaseLogoReady(row: {
  logo_corner?: unknown
  logo_width_ratio?: unknown
  logo_margin_px?: unknown
}): { corner: ShowcaseLogoCorner; widthRatio: number; marginPx: number } | null {
  const corner = row.logo_corner
  const width = typeof row.logo_width_ratio === 'number' ? row.logo_width_ratio : Number(row.logo_width_ratio)
  const margin = typeof row.logo_margin_px === 'number' ? row.logo_margin_px : Number(row.logo_margin_px)
  if (typeof corner !== 'string' || !(SHOWCASE_LOGO_CORNERS as readonly string[]).includes(corner)) return null
  if (!Number.isFinite(width) || width < WIDTH_MIN || width > WIDTH_MAX) return null
  if (!Number.isInteger(margin) || margin < MARGIN_MIN || margin > MARGIN_MAX) return null
  return { corner: corner as ShowcaseLogoCorner, widthRatio: width, marginPx: margin }
}

/** Confirmed placement for both logos (the Seedance 2.5 lockup and the general wordmark). Taller frames use 30% width, wider frames use 18% width. 48px gap. Top right. */
export function showcaseLogoChoice(settings?: {
  width?: number | null
  height?: number | null
  aspectRatio?: string | null
}): { logo_corner: 'top-right'; logo_width_ratio: 0.3 | 0.18; logo_margin_px: 48 } {
  const width = settings?.width
  const height = settings?.height
  const vertical = typeof width === 'number' && typeof height === 'number' && width > 0 && height > 0
    ? height > width
    : settings?.aspectRatio === '9:16' || settings?.aspectRatio === '3:4'
  return {
    logo_corner: 'top-right',
    logo_width_ratio: vertical ? 0.3 : 0.18,
    logo_margin_px: 48,
  }
}

/** Pixel width of the lockup. The share is of the video, never of the logo file. */
export function showcaseLogoPixelWidth(videoWidth: number, widthRatio: number): number {
  return Math.trunc(videoWidth * widthRatio / 2) * 2
}

/** Overlay expression. The logo is scaled to a pixel width taken from the video. */
export function showcaseLogoOverlay(corner: ShowcaseLogoCorner, widthRatio: number, marginPx: number, videoWidth: number): string {
  const x = corner.endsWith('right') ? `W-w-${marginPx}` : String(marginPx)
  const y = corner.startsWith('bottom') ? `H-h-${marginPx}` : String(marginPx)
  const width = showcaseLogoPixelWidth(videoWidth, widthRatio)
  return `[1:v]scale=w=${width}:h=-2[logo];[0:v][logo]overlay=${x}:${y}:format=auto[v]`
}

export async function showcaseVideoSize(
  videoPath: string,
  binary: string,
): Promise<{ width: number; height: number; durationSeconds: number | null }> {
  let stderr = ''
  try {
    const result = await execFileAsync(binary, ['-hide_banner', '-nostdin', '-i', videoPath], { timeout: 30_000 })
    stderr = result.stderr ?? ''
  } catch (error) {
    stderr = (error as { stderr?: string }).stderr ?? ''
  }
  const line = stderr.split('\n').find((row) => /Stream #\d+:\d+.*: Video:/.test(row) && !/\(attached pic\)/.test(row)) ?? ''
  const size = /, (\d+)x(\d+)/.exec(line)
  if (!size) throw new Error('Could not read the showcase video width')
  const duration = /Duration: (\d+):(\d+):(\d+(?:\.\d+)?)/.exec(stderr)
  const durationSeconds = duration
    ? Number(duration[1]) * 3600 + Number(duration[2]) * 60 + Number(duration[3])
    : null
  return { width: Number(size[1]), height: Number(size[2]), durationSeconds }
}

async function videoWidth(videoPath: string, binary: string): Promise<number> {
  return (await showcaseVideoSize(videoPath, binary)).width
}

export function showcaseFfmpegPath(explicit?: string | null): string | null {
  if (explicit && existsSync(explicit)) {
    try {
      chmodSync(explicit, 0o755)
    } catch {
      // A read-only mount keeps the mode the trace shipped with.
    }
    return explicit
  }
  return existsSync('/usr/bin/ffmpeg') ? '/usr/bin/ffmpeg' : null
}

/**
 * A 30s 1080p burn takes about 50s on one vCPU at `veryfast` (ENG-1455). The logo route's
 * maxDuration is 300s, which also has to cover the download and the upload.
 */
const BURN_TIMEOUT_MS = 240_000

/** A short reason for `generation_error`: the end of ffmpeg's stderr, not the command line. */
export function describeFfmpegFailure(error: unknown, elapsedMs: number): string {
  const failure = (error ?? {}) as { killed?: boolean; signal?: string | null; code?: unknown; stderr?: unknown }
  const seconds = Math.round(elapsedMs / 1000)
  if (failure.killed) return `ffmpeg timed out after ${seconds}s`
  if (failure.signal) return `ffmpeg was stopped by ${failure.signal} after ${seconds}s`
  if (typeof failure.code === 'string') return `ffmpeg could not start (${failure.code})`
  const stderr = typeof failure.stderr === 'string' ? failure.stderr.replace(/\s+/g, ' ').trim() : ''
  const reason = stderr.length > 140 ? `…${stderr.slice(-140)}` : stderr
  return `ffmpeg failed (exit ${String(failure.code ?? '?')}) after ${seconds}s${reason ? `: ${reason}` : ''}`
}

export async function burnShowcaseLogo(input: {
  video: Buffer
  corner: ShowcaseLogoCorner
  widthRatio: number
  marginPx: number
  logoFile?: string
  modelKey?: string | null
  ffmpegPath?: string | null
}): Promise<Buffer> {
  const binary = showcaseFfmpegPath(input.ffmpegPath)
  if (!binary) throw new Error('ffmpeg is not available for the showcase logo')
  const resolvedLogo = input.logoFile ?? resolveShowcaseLogoPath(input.modelKey)
  if (!existsSync(resolvedLogo)) throw new Error(`Showcase logo file is missing: ${resolvedLogo}`)
  const logo = await readFile(resolvedLogo)
  const dir = await mkdtemp(join(tmpdir(), 'showcase-logo-'))
  try {
    const videoPath = join(dir, 'in.mp4')
    const logoPath = join(dir, 'logo.png')
    const outPath = join(dir, 'out.mp4')
    await writeFile(videoPath, input.video)
    await writeFile(logoPath, logo)
    const width = await videoWidth(videoPath, binary)
    const startedAt = Date.now()
    try {
      await execFileAsync(binary, [
        '-y',
        '-hide_banner',
        '-loglevel', 'error',
        '-i', videoPath,
        '-i', logoPath,
        '-filter_complex', showcaseLogoOverlay(input.corner, input.widthRatio, input.marginPx, width),
        '-map', '[v]',
        '-map', '0:a?',
        '-c:v', 'libx264',
        '-preset', 'veryfast',
        '-crf', '20',
        '-pix_fmt', 'yuv420p',
        '-c:a', 'copy',
        '-movflags', '+faststart',
        outPath,
      ], { timeout: BURN_TIMEOUT_MS })
    } catch (error) {
      throw new Error(describeFfmpegFailure(error, Date.now() - startedAt))
    }
    return await readFile(outPath)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/** ENG-1316: Home card preview. 480 on the short side, the first 4 seconds, silent, under 800 KB. */
export const SHOWCASE_CARD_SECONDS = 4
const SHOWCASE_CARD_SCALE = "scale='if(gt(iw,ih),-2,480)':'if(gt(iw,ih),480,-2)'"

export function showcaseCardVideoArgs(input: string, output: string): string[] {
  return [
    '-y', '-hide_banner', '-loglevel', 'error',
    '-i', input,
    '-t', String(SHOWCASE_CARD_SECONDS),
    '-an',
    '-vf', `${SHOWCASE_CARD_SCALE},fps=24`,
    '-c:v', 'libx264',
    '-preset', 'veryfast',
    '-crf', '32',
    '-maxrate', '1200k',
    '-bufsize', '2400k',
    '-profile:v', 'main',
    '-pix_fmt', 'yuv420p',
    '-map_metadata', '-1',
    '-movflags', '+faststart',
    output,
  ]
}

/** The card's still: the first frame, so it matches where the preview starts. */
export function showcaseCardPosterArgs(input: string, output: string, format: 'webp' | 'jpg'): string[] {
  return [
    '-y', '-hide_banner', '-loglevel', 'error',
    '-i', input,
    '-frames:v', '1',
    '-vf', SHOWCASE_CARD_SCALE,
    ...(format === 'webp' ? ['-c:v', 'libwebp', '-quality', '70'] : ['-q:v', '5']),
    output,
  ]
}

export type ShowcaseCardFiles = {
  video: Buffer
  poster: Buffer
  posterType: 'image/webp' | 'image/jpeg'
  width: number
  height: number
}

/**
 * The light files Home plays (ENG-1316 Part B): a 480p, 4 s, silent MP4 and a WebP still (JPEG when
 * the binary has no WebP encoder). `width` and `height` are the source's, so the card keeps its ratio.
 */
export async function makeShowcaseCardFiles(video: Buffer, ffmpegPath?: string | null): Promise<ShowcaseCardFiles> {
  const binary = showcaseFfmpegPath(ffmpegPath)
  if (!binary) throw new Error('ffmpeg is not available for the showcase card')
  const dir = await mkdtemp(join(tmpdir(), 'showcase-card-'))
  try {
    const inPath = join(dir, 'in.mp4')
    const cardPath = join(dir, 'card.mp4')
    await writeFile(inPath, video)
    const size = await showcaseVideoSize(inPath, binary)
    await execFileAsync(binary, showcaseCardVideoArgs(inPath, cardPath), { timeout: 120_000 })
    let poster: Buffer
    let posterType: ShowcaseCardFiles['posterType'] = 'image/webp'
    try {
      const webpPath = join(dir, 'poster.webp')
      await execFileAsync(binary, showcaseCardPosterArgs(cardPath, webpPath, 'webp'), { timeout: 30_000 })
      poster = await readFile(webpPath)
    } catch {
      const jpgPath = join(dir, 'poster.jpg')
      await execFileAsync(binary, showcaseCardPosterArgs(cardPath, jpgPath, 'jpg'), { timeout: 30_000 })
      poster = await readFile(jpgPath)
      posterType = 'image/jpeg'
    }
    return { video: await readFile(cardPath), poster, posterType, width: size.width, height: size.height }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

export async function extractShowcaseFrame(video: Buffer, timeSeconds = 0.5, ffmpegPath?: string | null): Promise<Buffer> {
  const binary = showcaseFfmpegPath(ffmpegPath)
  if (!binary) throw new Error('ffmpeg is not available for frame extraction')
  const dir = await mkdtemp(join(tmpdir(), 'showcase-frame-'))
  try {
    const videoPath = join(dir, 'in.mp4')
    const outPath = join(dir, 'frame.jpg')
    await writeFile(videoPath, video)
    await execFileAsync(binary, [
      '-y',
      '-ss', String(timeSeconds),
      '-i', videoPath,
      '-vframes', '1',
      '-q:v', '2',
      outPath,
    ], { timeout: 30_000 })
    return await readFile(outPath)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
