import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { ffmpegBinaryPath, probeMedia } from '@/lib/clip-reel/compose-seventy-thirty'

const execFileAsync = promisify(execFile)

export const SHOWCASE_LOGO_CORNERS = ['bottom-right', 'bottom-left', 'top-right', 'top-left'] as const
export type ShowcaseLogoCorner = (typeof SHOWCASE_LOGO_CORNERS)[number]

const WIDTH_MIN = 0.08
const WIDTH_MAX = 0.5
const MARGIN_MIN = 8
const MARGIN_MAX = 128

export function resolveShowcaseLogoPath(modelKey?: string | null): string {
  if (modelKey && modelKey.toLowerCase().includes('seedance-2-5')) {
    const seedancePath = join(process.cwd(), 'public/a47-logo-seedance.png')
    if (existsSync(seedancePath)) return seedancePath
  }
  if (modelKey) {
    const candidate = join(process.cwd(), `public/a47-logo-${modelKey.toLowerCase()}.png`)
    if (existsSync(candidate)) return candidate
  }
  const defaultPath = join(process.cwd(), 'public/a47-logo.png')
  if (existsSync(defaultPath)) return defaultPath
  return join(process.cwd(), 'public/a47-logo-seedance.png')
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

export function showcaseFfmpegPath(): string | null {
  return ffmpegBinaryPath() ?? (existsSync('/usr/bin/ffmpeg') ? '/usr/bin/ffmpeg' : null)
}

export async function burnShowcaseLogo(input: {
  video: Buffer
  corner: ShowcaseLogoCorner
  widthRatio: number
  marginPx: number
  logoFile?: string
  modelKey?: string | null
}): Promise<Buffer> {
  const binary = showcaseFfmpegPath()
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
    const probed = await probeMedia(videoPath)
    if (!probed.width) throw new Error('Could not read the showcase video width')
    await execFileAsync(binary, [
      '-y',
      '-i', videoPath,
      '-i', logoPath,
      '-filter_complex', showcaseLogoOverlay(input.corner, input.widthRatio, input.marginPx, probed.width),
      '-map', '[v]',
      '-map', '0:a?',
      '-c:v', 'libx264',
      '-pix_fmt', 'yuv420p',
      '-c:a', 'copy',
      '-movflags', '+faststart',
      outPath,
    ], { timeout: 120_000 })
    return await readFile(outPath)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

export async function extractShowcaseFrame(video: Buffer, timeSeconds = 0.5): Promise<Buffer> {
  const binary = showcaseFfmpegPath()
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
