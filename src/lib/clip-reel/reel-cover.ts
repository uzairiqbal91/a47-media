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
 * sharpest. The chosen time goes to the publisher as the reel's cover.
 *
 * ENG-1177 — the cover shows the main action: the frame at the moment the watch named comes first
 * (sharpness only breaks a tie), and when that moment is not in the reel a look picks the frame that
 * shows it; sharpness alone decides only when there is no look.
 *
 * ENG-1231 — the look always gets frames to choose among: when subtitles cover all but one of the
 * evenly spaced samples (reel 7ec20986, 10 Oct: the one clear sample, a soft helmet close-up, won
 * without a look while the shot itself sat 5 s away), the samples go into the gaps between the
 * subtitles instead.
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

/** A subtitle span is avoided this far either side (a cue's edge is not frame-exact). */
const SUBTITLE_MARGIN_SECONDS = 0.05
/** A gap between subtitles narrower than about a frame is no gap. */
const MIN_GAP_SECONDS = 0.04

/**
 * ENG-1231 — sample times in the gaps the subtitles leave: one in each gap, spread across the reel
 * when there are more gaps than samples, and the rest shared among the widest gaps. Empty when
 * there is no gap. PURE.
 */
export function coverTimesBetween(durationSeconds: number, avoid: ReadonlyArray<{ from: number; to: number }>, samples = COVER_SAMPLES): number[] {
  const lo = Math.min(EDGE_SECONDS, durationSeconds / 2)
  const hi = Math.max(lo, durationSeconds - EDGE_SECONDS)
  const spans = avoid.map((span) => ({ from: span.from - SUBTITLE_MARGIN_SECONDS, to: span.to + SUBTITLE_MARGIN_SECONDS })).sort((a, b) => a.from - b.from)
  const gaps: Array<{ from: number; to: number; count: number }> = []
  let at = lo
  for (const span of spans) {
    if (span.from > at) gaps.push({ from: at, to: Math.min(span.from, hi), count: 1 })
    at = Math.max(at, span.to)
  }
  if (at < hi) gaps.push({ from: at, to: hi, count: 1 })
  const open = gaps.filter((gap) => gap.to - gap.from >= MIN_GAP_SECONDS)
  if (open.length === 0 || samples < 1) return []
  const chosen = open.length > samples
    ? [...new Set(Array.from({ length: samples }, (_, i) => Math.round((samples === 1 ? 0.5 : i / (samples - 1)) * (open.length - 1))))].map((i) => open[i])
    : open
  for (let extra = samples - chosen.length; extra > 0; extra -= 1) {
    const widest = chosen.reduce((best, gap) => ((gap.to - gap.from) / (gap.count + 1) > (best.to - best.from) / (best.count + 1) ? gap : best))
    widest.count += 1
  }
  const times = chosen.flatMap((gap) => Array.from({ length: gap.count }, (_, j) => gap.from + ((j + 1) * (gap.to - gap.from)) / (gap.count + 1)))
  return [...new Set(times.map((t) => Math.round(t * 100) / 100))]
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

/** A sampled frame of the reel, scored. */
export interface ScoredFrame { seconds: number; sharpness: number; flat: boolean; png: Buffer }

/**
 * Near the main action, a frame this much less sharp than the sharpest near frame is a motion blur:
 * the next-closest one is taken instead.
 */
export const NEAR_SHARPNESS_SHARE = 0.4

/**
 * ENG-1177 — the frame AT the main action: the closest non-flat frame to it; sharpness only breaks a
 * tie in distance, or skips a frame blurred far below its neighbours. PURE.
 */
export function nearestActionFrame<T extends Omit<ScoredFrame, 'png'>>(frames: readonly T[], preferSeconds: number): T | null {
  const lit = frames.filter((frame) => !frame.flat)
  if (lit.length === 0) return null
  const sharpest = Math.max(...lit.map((frame) => frame.sharpness))
  const usable = lit.filter((frame) => frame.sharpness >= NEAR_SHARPNESS_SHARE * sharpest)
  const distance = (frame: T) => Math.round(Math.abs(frame.seconds - preferSeconds) * 100)
  return [...usable].sort((a, b) => distance(a) - distance(b) || b.sharpness - a.sharpness)[0] ?? null
}

/** Picks, among frames of the reel, the one (0-based) showing the main action; null for none. */
export type ChooseActionFrame = (frames: readonly Buffer[]) => Promise<number | null>

/**
 * ENG-1177 — among frames across the reel: the one a look says shows the main action, else the
 * sharpest. Never throws. Exported for tests.
 */
export async function actionFrameAmong<T extends Omit<ScoredFrame, 'png'> & { png: Buffer }>(frames: readonly T[], choose?: ChooseActionFrame): Promise<T | null> {
  const lit = frames.filter((frame) => !frame.flat)
  if (lit.length === 0) return null
  const sharpest = lit.reduce((best, frame) => (frame.sharpness > best.sharpness ? frame : best))
  if (choose && lit.length >= 2) {
    const index = await choose(lit.map((frame) => frame.png)).catch(() => null)
    // The look's frame, unless it is a motion blur far below the reel's sharpest.
    if (index !== null && index >= 0 && index < lit.length && lit[index].sharpness >= NEAR_SHARPNESS_SHARE * sharpest.sharpness) return lit[index]
  }
  return sharpest
}

/**
 * The cover frame of the reel (ENG-1040, ENG-1177): at the main action the watch named, when that
 * moment is in the reel; otherwise the frame a look picks as showing the main action (`choose`), and
 * the sharpest when there is no look. The middle frame if every sample is flat.
 */
export async function pickCoverFrame(
  reelPath: string,
  durationSeconds: number,
  workDir: string,
  preferSeconds?: number | null,
  avoid: ReadonlyArray<{ from: number; to: number }> = [],
  choose?: ChooseActionFrame,
): Promise<CoverPick | null> {
  const binary = ffmpegBinaryPath()
  if (!binary) return null
  const grab = async (seconds: number, out: string, small: boolean) => {
    await execFileAsync(binary, [
      '-hide_banner', '-nostdin', '-y', '-ss', seconds.toFixed(2), '-i', reelPath, '-frames:v', '1',
      ...(small ? ['-vf', 'scale=270:480'] : []), out,
    ], { timeout: 30_000, maxBuffer: 8 * 1024 * 1024 })
    return readFile(out)
  }

  // ENG-1177 — the main action first; the whole reel only when none of those frames will do.
  const near = typeof preferSeconds === 'number' && preferSeconds >= 0 && preferSeconds <= durationSeconds ? coverTimesNear(preferSeconds, durationSeconds) : []
  // ENG-1180 — never a frame with a subtitle on it, unless every sample has one.
  const clear = (t: number) => !avoid.some((span) => t >= span.from - SUBTITLE_MARGIN_SECONDS && t <= span.to + SUBTITLE_MARGIN_SECONDS)
  const nearClear = near.filter(clear)
  const samples = coverSampleTimes(durationSeconds)
  const evenClear = samples.filter(clear)
  // ENG-1231 — fewer than two clear samples leaves the look nothing to choose: sample the gaps.
  const between = evenClear.length < 2 && avoid.length > 0 ? coverTimesBetween(durationSeconds, avoid).filter(clear) : []
  const samplesClear = between.length > evenClear.length ? between : evenClear
  const anyClear = nearClear.length + samplesClear.length > 0
  let fallback: number | null = null
  let index = 0
  const score = async (times: readonly number[]): Promise<ScoredFrame[]> => {
    const scored: ScoredFrame[] = []
    for (const seconds of times) {
      try {
        const png = await grab(seconds, join(workDir, `cover-sample-${index++}.png`), true)
        if (fallback === null) fallback = seconds
        scored.push({ seconds, png, ...(await scoreFrame(png)) })
      } catch {
        // A frame that will not decode is skipped, not fatal: the reel itself is fine.
      }
    }
    return scored
  }

  let best: { seconds: number; sharpness: number } | null = null
  const nearTimes = anyClear ? nearClear : near
  if (nearTimes.length > 0 && typeof preferSeconds === 'number') best = nearestActionFrame(await score(nearTimes), preferSeconds)
  if (!best) best = await actionFrameAmong(await score(anyClear ? samplesClear : samples), choose)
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
