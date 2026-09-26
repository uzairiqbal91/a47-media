/**
 * Seedance reference-clip normalize decisions.
 * 720p here is the existing studio ceiling: longest edge 1280 and at most 927,408 pixels
 * (about 1280×720). A literal 720px long edge drops 16:9 under the 409,600 pixel floor.
 */

export const SEEDANCE_720P_LONG_EDGE = 1280
export const SEEDANCE_720P_MAX_PIXELS = 927_408
export const SEEDANCE_MIN_PIXELS = 409_600

export function seedanceTargetSize(width: number, height: number): { width: number; height: number } {
  const long = Math.max(width, height)
  let scale = long > SEEDANCE_720P_LONG_EDGE ? SEEDANCE_720P_LONG_EDGE / long : 1
  if (width * height * scale * scale > SEEDANCE_720P_MAX_PIXELS) {
    scale = Math.sqrt(SEEDANCE_720P_MAX_PIXELS / (width * height))
  }
  const even = (value: number) => Math.max(2, Math.floor(value / 2) * 2)
  return { width: even(width * scale), height: even(height * scale) }
}

export function referenceVideoNeedsNormalize(input: {
  width: number
  height: number
  videoCodec: string | null
  /** An HDR clip (iPhone HLG, PQ) is converted even when it is H.264 at 720p: sent as it is, Seedance copies washed-out colours (ENG-839). */
  hdr?: boolean
}): boolean {
  const h264 = input.videoCodec === 'h264'
  const even = input.width % 2 === 0 && input.height % 2 === 0
  const pixels = input.width * input.height
  const long = Math.max(input.width, input.height)
  return !h264 || !even || long > SEEDANCE_720P_LONG_EDGE || pixels > SEEDANCE_720P_MAX_PIXELS || input.hdr === true
}

/** Sibling under the same `{uid}/uploads/` folder. Already-normalized names stay put. */
export function normalizedSiblingPath(sourcePath: string): string {
  if (sourcePath.endsWith('-720p.mp4')) return sourcePath
  const slash = sourcePath.lastIndexOf('/')
  const dir = slash >= 0 ? sourcePath.slice(0, slash) : ''
  const file = slash >= 0 ? sourcePath.slice(slash + 1) : sourcePath
  const stem = file.replace(/\.[^.]+$/, '')
  return `${dir}/${stem}-720p.mp4`
}

/**
 * Clip-reel family: libx264 CRF 21, veryfast, 8M, yuv420p, AAC, faststart. No fps override.
 * `toneMap` is the caller's HDR steps (ENG-839), passed in so this file stays free of ffmpeg imports.
 */
export function buildReferenceNormalizeArgs(inputPath: string, outPath: string, width: number, height: number, toneMap: readonly string[] = []): string[] {
  return [
    '-hide_banner', '-nostdin', '-y',
    '-i', inputPath,
    '-vf', [`scale=${width}:${height}`, ...toneMap].join(','),
    '-c:v', 'libx264',
    '-preset', 'veryfast',
    '-crf', '21',
    '-maxrate', '8M',
    '-bufsize', '16M',
    '-pix_fmt', 'yuv420p',
    '-c:a', 'aac',
    '-movflags', '+faststart',
    outPath,
  ]
}
