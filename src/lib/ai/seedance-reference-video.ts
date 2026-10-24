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

/**
 * ENG-1334: copies the clip's video packets to nowhere, so ffmpeg reads the whole track and reports
 * where it really ends. A container header can claim any length; the packets cannot.
 */
export function buildStreamWalkArgs(inputPath: string): string[] {
  return ['-hide_banner', '-nostdin', '-i', inputPath, '-map', '0:v:0', '-c', 'copy', '-f', 'null', '-']
}

/** The last `time=` ffmpeg printed while walking the track, in seconds. Null when it printed none. */
export function parseStreamEndSeconds(stderr: string): number | null {
  const times = [...stderr.matchAll(/time=\s*(\d+):(\d{2}):(\d{2}(?:\.\d+)?)/g)]
  const last = times.at(-1)
  if (!last) return null
  const seconds = Number(last[1]) * 3600 + Number(last[2]) * 60 + Number(last[3])
  return Number.isFinite(seconds) && seconds > 0 ? seconds : null
}

/** Header and packet lengths may differ by a frame or two; more than this and neither is trusted. */
export const CLIP_LENGTH_TOLERANCE_SEC = 0.5

/**
 * The clip length the hold may use: the longer of header and track when they agree, otherwise null
 * (the clip keeps the cap hold). A track that could not be walked is never trusted.
 */
export function trustedClipSeconds(headerSec: number | null, trackSec: number | null): number | null {
  if (trackSec == null) return null
  if (headerSec == null) return trackSec
  if (Math.abs(headerSec - trackSec) > CLIP_LENGTH_TOLERANCE_SEC) return null
  return Math.max(headerSec, trackSec)
}
