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

/**
 * ENG-2379 — full-size frames of each proof shot: its first frame and its last. The motion sheets
 * are 270×480 tiles; a cup on a palm is a close-up detail that needs the whole frame. Capped at 1080
 * wide. Same model call, no extra request. Failing to make them never fails the check.
 */
export interface ProofFrame {
  shot: number
  which: 'first' | 'last'
  atSec: number
  base64: string
  mimeType: 'image/jpeg'
}

const PROOF_FRAME_MAX_WIDTH = 1080
/** The last frame is taken this far before the shot's end, so it is still the same shot. */
const PROOF_FRAME_END_MARGIN_SEC = 0.15

/** When each proof shot's first and last frames are taken, inside the video. Pure. */
export function proofFrameTimes(
  shots: ReadonlyArray<{ shot: number; startSec: number; endSec: number }>,
  durationSeconds: number,
): Array<{ shot: number; which: 'first' | 'last'; atSec: number }> {
  const lastFrame = Math.max(0, durationSeconds - 0.05)
  return shots.flatMap((s) => {
    const first = Math.min(Math.max(0, s.startSec), lastFrame)
    const last = Math.min(Math.max(first, s.endSec - PROOF_FRAME_END_MARGIN_SEC), lastFrame)
    return [
      { shot: s.shot, which: 'first' as const, atSec: Math.round(first * 100) / 100 },
      { shot: s.shot, which: 'last' as const, atSec: Math.round(last * 100) / 100 },
    ]
  })
}

/** Pure argv: one full-size frame at `atSec`. */
export function proofFrameArgs(input: string, out: string, atSec: number): string[] {
  return [
    '-hide_banner', '-loglevel', 'error', '-y', '-ss', atSec.toFixed(2), '-i', input, '-an', '-frames:v', '1',
    '-vf', `scale='min(${PROOF_FRAME_MAX_WIDTH},iw)':-2`, '-q:v', '3', out,
  ]
}

/** The line sent before each proof frame, so the model can name the shot and second. */
export function proofFrameLabel(frame: Pick<ProofFrame, 'shot' | 'which' | 'atSec'>): string {
  return `PROOF FRAME: shot ${frame.shot}, ${frame.which} frame, at ${secs(frame.atSec)}, full size.`
}

/** Makes the frames. Empty when there are no proof shots, or ffmpeg is missing or fails. */
export async function makeProofFrames(
  videoPath: string,
  shots: ReadonlyArray<{ shot: number; startSec: number; endSec: number }>,
  durationSeconds: number,
  options: { ffmpegPath?: string | null } = {},
): Promise<ProofFrame[]> {
  if (shots.length === 0) return []
  const binary = options.ffmpegPath !== undefined ? options.ffmpegPath : ffmpegBinaryPath()
  if (!binary) return []
  const dir = await mkdtemp(join(tmpdir(), 'ad-proof-'))
  try {
    const frames: ProofFrame[] = []
    for (const [i, t] of proofFrameTimes(shots, durationSeconds).entries()) {
      const out = join(dir, `proof_${i}.jpg`)
      await execFfmpeg(binary, proofFrameArgs(videoPath, out, t.atSec), { timeout: MOTION_TIMEOUT_MS, maxBuffer: 4 * 1024 * 1024 })
      frames.push({ ...t, base64: (await readFile(out)).toString('base64'), mimeType: 'image/jpeg' })
    }
    return frames
  } catch (error) {
    console.warn('[ad-review] proof frames skipped:', error instanceof Error ? error.message.slice(0, 200) : error)
    return []
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
