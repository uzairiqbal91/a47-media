/**
 * ENG-1853 — where the main subject is through a clip, for a template that crops landscape footage
 * to follow it. Power Studio Reframe's look (`trackSubject`: the biggest face, else the main subject,
 * one cheap vision call over frames about a second apart) and its smoothing (`smoothPath`), on the
 * clip's own window.
 *
 * Never throws: a clip that cannot be tracked is null, and the reel keeps its still crop.
 */
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

import { trackSubject, type SampledFrame } from '@/lib/video-reframe/reframe-look'
import { smoothPath } from '@/lib/video-reframe/reframe-shape'

import { ffmpegBinaryPath } from './compose-seventy-thirty'

const execFileAsync = promisify(execFile)

/** At most this many frames are looked at: a long clip is sampled more sparsely. */
const MAX_FRAMES = 16
/** Frames grabbed at once. */
const GRAB_AT_ONCE = 4
/** The whole look (frames and the model) gives up after this: the reel keeps its still crop. */
export const TRACK_DEADLINE_MS = 60_000

/** The seconds (this file's clock) to look at: about one a second, at most `MAX_FRAMES`. PURE. */
export function trackTimes(start: number, end: number): number[] {
  const length = Math.max(0, end - start)
  const step = Math.max(1, length / (MAX_FRAMES - 1))
  const times: number[] = []
  for (let t = start; t < end - 0.05; t += step) times.push(Math.round(t * 100) / 100)
  times.push(Math.round(Math.max(start, end - 0.1) * 100) / 100)
  return [...new Set(times)]
}

export async function trackClipSubject(
  clip: { path: string; startSeconds: number; endSeconds: number },
  options: { publisherId?: string; look?: typeof trackSubject; deadlineMs?: number } = {},
): Promise<Array<{ t: number; x: number; y: number }> | null> {
  const ffmpeg = ffmpegBinaryPath()
  if (!ffmpeg) return null
  const dir = await mkdtemp(join(tmpdir(), 'clip-track-'))
  let timer: NodeJS.Timeout | undefined
  const deadline = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), options.deadlineMs ?? TRACK_DEADLINE_MS) })
  try {
    return await Promise.race([deadline, (async () => {
      const times = trackTimes(clip.startSeconds, clip.endSeconds)
      const frames: Array<SampledFrame | null> = new Array(times.length).fill(null)
      for (let from = 0; from < times.length; from += GRAB_AT_ONCE) {
        await Promise.all(times.slice(from, from + GRAB_AT_ONCE).map(async (t, k) => {
          const i = from + k
          const out = join(dir, `f${i}.jpg`)
          try {
            await execFileAsync(ffmpeg, ['-hide_banner', '-nostdin', '-y', '-ss', t.toFixed(2), '-i', clip.path, '-frames:v', '1', '-vf', 'scale=480:-2', '-q:v', '4', out], { timeout: 20_000 })
            frames[i] = { t, jpeg: await readFile(out) }
          } catch {
            // A frame that cannot be read is a gap; the smoothing fills it.
          }
        }))
      }
      const read = frames.filter((f): f is SampledFrame => Boolean(f))
      if (read.length < 2) return null
      const seen = await (options.look ?? trackSubject)(read, null, { publisherId: options.publisherId })
      if (!seen || !seen.some((p) => p.x !== null)) return null
      return smoothPath(seen).map((p) => ({ t: p.t, x: p.x, y: p.y }))
    })()])
  } catch {
    return null
  } finally {
    clearTimeout(timer)
    await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
}
