/**
 * ENG-2015 — close-together frames for the visual quality check.
 *
 * The whole video file goes to Gemini, but Gemini looks at about ONE frame per second. A hand that
 * passes through a bottle between two of those frames is never seen. So the check also sends
 * "motion sheets": pictures of frames taken several times a second, 8 to a sheet (4 across, 2 down),
 * each with a line saying which seconds it covers. Same model call, no extra request.
 *
 * Node-only (ffmpeg). Failing to make the sheets never fails the check: it runs on the video alone.
 */
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { execFfmpeg, ffmpegBinaryPath } from '@/lib/clip-reel/compose-seventy-thirty'

/** Frames per second on the sheets, for a video up to `MOTION_FULL_RATE_SECONDS` long. */
export const MOTION_FPS = 4
export const MOTION_COLS = 4
export const MOTION_ROWS = 2
export const MOTION_FRAMES_PER_SHEET = MOTION_COLS * MOTION_ROWS
/** Most sheets per video. A longer video gets fewer frames per second, never more sheets. */
export const MOTION_MAX_SHEETS = 12
const TILE_W = 270
const TILE_H = 480
const MOTION_TIMEOUT_MS = 60_000

export interface MotionSheet {
  /** The second the first frame on this sheet was taken. */
  startSec: number
  /** The second the last frame on this sheet was taken. */
  endSec: number
  base64: string
  mimeType: 'image/jpeg'
}

export interface MotionSheets {
  fps: number
  sheets: MotionSheet[]
}

/** The frame rate for a video this long, so it fits in `MOTION_MAX_SHEETS` sheets. */
export function motionFps(durationSeconds: number): number {
  const fitting = (MOTION_MAX_SHEETS * MOTION_FRAMES_PER_SHEET) / Math.max(durationSeconds, 0.1)
  return Math.min(MOTION_FPS, Math.max(1, Math.floor(fitting * 2) / 2))
}

/** Pure argv: frames at `fps`, letterboxed into 270×480 tiles, 8 to a JPEG sheet. */
export function motionSheetArgs(input: string, outPattern: string, fps: number): string[] {
  const vf = [
    `fps=${fps}`,
    `scale=${TILE_W}:${TILE_H}:force_original_aspect_ratio=decrease`,
    `pad=${TILE_W}:${TILE_H}:(ow-iw)/2:(oh-ih)/2`,
    `tile=${MOTION_COLS}x${MOTION_ROWS}`,
  ].join(',')
  return ['-hide_banner', '-loglevel', 'error', '-y', '-i', input, '-an', '-vf', vf, '-q:v', '5', outPattern]
}

const secs = (n: number) => `${(Math.round(n * 100) / 100).toFixed(2)}s`

/** The line sent before each sheet, so the model can name the second. */
export function motionSheetLabel(sheet: MotionSheet, fps: number): string {
  return `MOTION SHEET ${secs(sheet.startSec)}–${secs(sheet.endSec)}: 8 frames ${secs(1 / fps)} apart, read left to right, top row then bottom row. Black tiles are past the end of the video.`
}

/**
 * Makes the sheets. Null when ffmpeg is missing or fails; the caller then checks the video alone.
 */
export async function makeMotionSheets(
  videoPath: string,
  durationSeconds: number,
  options: { ffmpegPath?: string | null } = {},
): Promise<MotionSheets | null> {
  const binary = options.ffmpegPath !== undefined ? options.ffmpegPath : ffmpegBinaryPath()
  if (!binary) {
    console.warn('[ad-review] motion sheets skipped: no ffmpeg binary')
    return null
  }
  const fps = motionFps(durationSeconds)
  const dir = await mkdtemp(join(tmpdir(), 'ad-motion-'))
  try {
    await execFfmpeg(binary, motionSheetArgs(videoPath, join(dir, 'sheet_%03d.jpg'), fps), {
      timeout: MOTION_TIMEOUT_MS,
      maxBuffer: 4 * 1024 * 1024,
    })
    const files = (await readdir(dir)).filter((f) => f.endsWith('.jpg')).sort().slice(0, MOTION_MAX_SHEETS)
    const step = 1 / fps
    const sheets: MotionSheet[] = []
    for (const [i, file] of files.entries()) {
      const startSec = i * MOTION_FRAMES_PER_SHEET * step
      const endSec = Math.min(startSec + (MOTION_FRAMES_PER_SHEET - 1) * step, durationSeconds)
      sheets.push({ startSec, endSec, base64: (await readFile(join(dir, file))).toString('base64'), mimeType: 'image/jpeg' })
    }
    return sheets.length ? { fps, sheets } : null
  } catch (error) {
    console.warn('[ad-review] motion sheets skipped:', error instanceof Error ? error.message.slice(0, 200) : error)
    return null
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
