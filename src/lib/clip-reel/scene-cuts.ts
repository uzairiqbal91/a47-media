/**
 * ENG-1317 — where a video's picture changes to a new shot, found by ffmpeg's scene score (free, no
 * AI). Only the stretches around the edges being placed are read: a whole 8-minute 1080p video takes
 * ~30 s of decoding even on a fast laptop, a few seconds around each edge a fraction of that.
 *
 * Failing is harmless: no scene changes found means the edges are placed by the words alone.
 */
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

import { ffmpegBinaryPath } from './compose-seventy-thirty'

const execFileAsync = promisify(execFile)

/** ffmpeg's scene score over which a frame counts as a new shot (its documented default range). */
const SCENE_THRESHOLD = 0.3
/** How much of the video around each edge is read. */
export const SCENE_SEARCH_RADIUS_SECONDS = 2.5

/** The stretches to read: each time ± the radius, inside the video, overlapping ones merged. PURE. */
export function sceneSearchSpans(times: readonly number[], duration: number, radius = SCENE_SEARCH_RADIUS_SECONDS): Array<{ from: number; to: number }> {
  const spans = times
    .filter(Number.isFinite)
    .map((t) => ({ from: Math.max(0, t - radius), to: Math.min(duration, t + radius) }))
    .filter((s) => s.to - s.from > 0.2)
    .sort((a, b) => a.from - b.from)
  const merged: Array<{ from: number; to: number }> = []
  for (const span of spans) {
    const last = merged.at(-1)
    if (last && span.from <= last.to) last.to = Math.max(last.to, span.to)
    else merged.push({ ...span })
  }
  return merged
}

/** The scene changes ffmpeg printed, in seconds from the span's start. PURE. */
export function parseSceneTimes(stderr: string): number[] {
  return [...stderr.matchAll(/pts_time:(-?\d+(?:\.\d+)?)/g)].map((m) => Number(m[1])).filter((t) => Number.isFinite(t) && t > 0.04)
}

/** The scene changes near these times (seconds from the video's start), or [] when they cannot be read. */
export async function sceneCutsNear(videoPath: string, times: readonly number[], duration: number, budgetMs = 30_000): Promise<number[]> {
  const binary = ffmpegBinaryPath()
  if (!binary) return []
  const deadline = Date.now() + budgetMs
  const cuts: number[] = []
  for (const span of sceneSearchSpans(times, duration)) {
    const left = deadline - Date.now()
    if (left < 2_000) break
    try {
      const { stderr } = await execFileAsync(binary, [
        '-hide_banner', '-nostdin', '-ss', span.from.toFixed(3), '-t', (span.to - span.from).toFixed(3), '-i', videoPath,
        '-an', '-vf', `scale=160:-2,select='gt(scene,${SCENE_THRESHOLD})',showinfo`, '-f', 'null', '-',
      ], { timeout: Math.min(20_000, left), maxBuffer: 8 * 1024 * 1024 })
      cuts.push(...parseSceneTimes(stderr).map((t) => Math.round((span.from + t) * 100) / 100))
    } catch (error) {
      console.warn('[scene-cuts] not read', { from: span.from, error: (error as Error).message })
    }
  }
  return [...new Set(cuts)].sort((a, b) => a - b)
}
