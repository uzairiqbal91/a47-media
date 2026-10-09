/**
 * ENG-1040 (from ENG-576) — a sharp cover frame, picked by measurement, not blind.
 *
 * The old reel grabbed the frame at exactly 2 s, which often lands on a cut, a motion blur or a
 * mid-blink face — and with a smart trim, 2 s of the SOURCE may not even be in the reel. The cover is
 * what followers see in the feed and on the profile grid.
 *
 * So: sample frames across the FINISHED reel (which is the trimmed window, already branded, so the
 * headline is on the cover inside the crop-safe box), score each on sharpness (variance of the
 * Laplacian) and reject a frame that is mostly one colour (a fade, a black transition), and keep the
 * sharpest. No model is needed. The chosen time goes to the publisher as the reel's cover.
 */
import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import sharp from 'sharp'

import { ffmpegBinaryPath } from './compose-seventy-thirty'

const execFileAsync = promisify(execFile)

export const COVER_SAMPLES = 8
/** Greyscale standard deviation under this is a fade or a flat frame, never a cover. */
export const FLAT_FRAME_STDEV = 12
const EDGE_SECONDS = 0.5

export interface CoverPick {
  seconds: number
  /** The full-size frame, for the stored poster and the card preview. */
  png: Buffer
  sharpness: number
}

/** Evenly spaced sample times strictly inside [0.5 s, duration − 0.5 s]. PURE. */
export function coverSampleTimes(durationSeconds: number, samples = COVER_SAMPLES): number[] {
  const lo = Math.min(EDGE_SECONDS, durationSeconds / 2)
  const hi = Math.max(lo, durationSeconds - EDGE_SECONDS)
  if (samples <= 1 || hi <= lo) return [Math.round(((lo + hi) / 2) * 100) / 100]
  const step = (hi - lo) / (samples - 1)
  return Array.from({ length: samples }, (_, i) => Math.round((lo + i * step) * 100) / 100)
}

/**
 * ENG-1177 — sample times around the moment the watch named as the main action (inside the reel),
 * so the cover shows who or what the story is about; sharpness picks among them. PURE.
 */
export function coverTimesNear(preferSeconds: number, durationSeconds: number): number[] {
  const lo = Math.min(EDGE_SECONDS, durationSeconds / 2)
  const hi = Math.max(lo, durationSeconds - EDGE_SECONDS)
  const times = [-1, -0.5, 0, 0.5, 1].map((d) => Math.round(Math.min(hi, Math.max(lo, preferSeconds + d)) * 100) / 100)
  return [...new Set(times)]
}

/** Sharpness and flatness of one frame. Exported for tests. */
export async function scoreFrame(png: Buffer): Promise<{ sharpness: number; flat: boolean }> {
  const grey = sharp(png).greyscale()
  const [{ channels: [lap] }, { channels: [g] }] = await Promise.all([
    grey.clone().convolve({ width: 3, height: 3, kernel: [0, 1, 0, 1, -4, 1, 0, 1, 0], offset: 128 }).stats(),
    grey.clone().stats(),
  ])
  return { sharpness: lap.stdev ** 2, flat: g.stdev < FLAT_FRAME_STDEV }
}

/** The sharpest non-flat frame of the reel; the middle frame if every sample is flat. */
export async function pickCoverFrame(reelPath: string, durationSeconds: number, workDir: string, preferSeconds?: number | null, avoid: ReadonlyArray<{ from: number; to: number }> = []): Promise<CoverPick | null> {
  const binary = ffmpegBinaryPath()
  if (!binary) return null
  const grab = async (seconds: number, out: string, small: boolean) => {
    await execFileAsync(binary, [
      '-hide_banner', '-nostdin', '-y', '-ss', seconds.toFixed(2), '-i', reelPath, '-frames:v', '1',
      ...(small ? ['-vf', 'scale=270:480'] : []), out,
    ], { timeout: 30_000, maxBuffer: 8 * 1024 * 1024 })
    return readFile(out)
  }

  let best: { seconds: number; sharpness: number } | null = null
  let fallback: number | null = null
  // ENG-1177 — the main action first; the whole reel only when none of those frames will do.
  const near = typeof preferSeconds === 'number' && preferSeconds >= 0 && preferSeconds <= durationSeconds ? coverTimesNear(preferSeconds, durationSeconds) : []
  // ENG-1180 — never a frame with a subtitle on it, unless every sample has one.
  const clear = (t: number) => !avoid.some((span) => t >= span.from - 0.05 && t <= span.to + 0.05)
  const nearClear = near.filter(clear)
  const samples = coverSampleTimes(durationSeconds)
  const samplesClear = samples.filter(clear)
  const times = nearClear.length + samplesClear.length > 0 ? [...nearClear, ...samplesClear] : [...near, ...samples]
  const nearCount = nearClear.length + samplesClear.length > 0 ? nearClear.length : near.length
  for (const [i, seconds] of times.entries()) {
    if (best && i >= nearCount && nearCount > 0) break
    try {
      const frame = await grab(seconds, join(workDir, `cover-sample-${i}.png`), true)
      const score = await scoreFrame(frame)
      if (fallback === null) fallback = seconds
      if (score.flat) continue
      if (!best || score.sharpness > best.sharpness) best = { seconds, sharpness: score.sharpness }
    } catch {
      // A frame that will not decode is skipped, not fatal: the reel itself is fine.
    }
  }
  // Every frame flat: the middle one — or, with subtitles to avoid, the first clear frame read.
  const chosen = best ?? (fallback !== null ? { seconds: avoid.length > 0 ? fallback : coverSampleTimes(durationSeconds, 1)[0], sharpness: 0 } : null)
  if (!chosen) return null
  try {
    const png = await grab(chosen.seconds, join(workDir, 'cover.png'), false)
    return { seconds: chosen.seconds, png, sharpness: chosen.sharpness }
  } catch {
    return null
  }
}
