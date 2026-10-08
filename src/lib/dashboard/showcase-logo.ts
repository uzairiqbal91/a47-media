import { existsSync } from 'node:fs'
import ffmpegStatic from 'ffmpeg-static'
import {
  burnShowcaseLogo as burnWithResolvedBinary,
  extractShowcaseFrame as extractWithResolvedBinary,
  showcaseFfmpegPath as explicitOrSystemFfmpeg,
} from '@/lib/dashboard/showcase-logo-exec'

export {
  SHOWCASE_LOGO_CORNERS,
  resolveShowcaseLogoPath,
  showcaseLogoChoice,
  showcaseLogoOverlay,
  showcaseLogoPixelWidth,
  showcaseLogoReady,
} from '@/lib/dashboard/showcase-logo-exec'
export type { ShowcaseLogoCorner } from '@/lib/dashboard/showcase-logo-exec'

/** ffmpeg-static when it is installed, then an explicit path, then a system binary. */
export function showcaseFfmpegPath(explicit?: string | null): string | null {
  if (explicit && existsSync(explicit)) return explicitOrSystemFfmpeg(explicit)
  const bundled = typeof ffmpegStatic === 'string' && existsSync(ffmpegStatic) ? ffmpegStatic : null
  if (bundled) return bundled
  return explicitOrSystemFfmpeg(null)
}

export async function burnShowcaseLogo(
  input: Parameters<typeof burnWithResolvedBinary>[0],
): Promise<Buffer> {
  return burnWithResolvedBinary({ ...input, ffmpegPath: input.ffmpegPath ?? showcaseFfmpegPath() })
}

export async function extractShowcaseFrame(
  video: Buffer,
  timeSeconds = 0.5,
  ffmpegPath?: string | null,
): Promise<Buffer> {
  return extractWithResolvedBinary(video, timeSeconds, ffmpegPath ?? showcaseFfmpegPath())
}
