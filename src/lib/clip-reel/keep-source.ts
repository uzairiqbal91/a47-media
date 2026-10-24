/**
 * ENG-1230 — a clip too large for the video bucket is kept as a smaller copy, never lost.
 *
 * `keepSource` (prepare-reel.ts) keeps the downloaded clip so a later headline, trim or style change
 * re-renders without a second download. The `ai_videos` bucket refuses any file over 50 MB
 * (`file_size_limit`, staging and production), and a 285 s, 60 MB X clip was refused: a chat reel
 * failed with "the clip could not be kept", and a morning reel posted with nothing kept to edit.
 *
 * A file over `KEPT_SOURCE_SAFE_BYTES` is re-encoded before it is kept:
 *  - cut to the chosen window plus `KEPT_CUT_MARGIN_SECONDS` either side (room for a reviewer's
 *    trim), when the window is known; the whole file otherwise (a crop or montage, already short);
 *  - at a bitrate sized so the copy lands under the safe size, never above the source's own.
 *
 * A cut moves time 0: every time stored with the kept file (the window, the watch's moments,
 * sentence ends, clutter, a clean plan's trim) is moved onto the copy's timeline by `rebaseOntoCut`,
 * and the cut is recorded in the analysis (`kept_cut`), so the row and its file always agree — the
 * same rule a cropped clip follows (ENG-1173: the cropped file is the reel's own kept source).
 */
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

import { FFMPEG_TIMEOUT_MS, ffmpegBinaryPath } from './compose-seventy-thirty'
import { storedBreaksOf } from './clip-edges'
import type { ClutterItem, SubtitleBand } from './reel-watch'

const execFileAsync = promisify(execFile)

/** The bucket's limit is 50 MB; anything over this is shrunk first (headroom for the container). */
export const KEPT_SOURCE_SAFE_BYTES = 45 * 1024 * 1024
/** What a shrunk copy aims at: a single-pass bitrate can land a little over its target. */
const SHRINK_TARGET_BYTES = 38 * 1024 * 1024
/** Seconds kept either side of the chosen window, so a reviewer can still widen the trim. */
export const KEPT_CUT_MARGIN_SECONDS = 30
const AUDIO_KBPS = 128
/** Below this the picture is not worth keeping: the clip is reported too large instead. */
const MIN_VIDEO_KBPS = 250
/**
 * The least time a shrink is started with: 20 s, or 0.3 s per second of the span. Measured on the
 * 285 s, 60 MB clip of ENG-1230: a 90 s cut took 3.5 s on a laptop; a server is allowed ~8× that.
 */
export const SHRINK_MIN_MS = 20_000
/**
 * ENG-1463 — a server's pace for a full-HD copy, scaled by the frame's pixels when the caller knows
 * them: staging, 20 Oct, an 85.7 s 1920×1080 copy was still running after 168 s (and 120 s) when its
 * time ran out, so well over 2 s a second, not the laptop-based 0.3 s. A copy that cannot finish is
 * not started (it took the render's time with it).
 */
const SHRINK_MS_PER_FULL_HD_SECOND = 2_500
const FULL_HD_PIXELS = 1920 * 1080
/**
 * ENG-1600 — the longest estimate a copy is started with anywhere: what the 420 s long slot leaves
 * after its download and watch, with room to run past the estimate. Over it, a copy is never started
 * (an 85.7 s full-HD copy, ~214 s, is still refused at once); under it, one this slot cannot fit
 * waits for a slot with the room.
 */
export const SHRINK_MAX_MS = 200_000
/**
 * ENG-1600 (prod, 24 Oct) — ffmpeg's limit for a copy: twice its estimate, never under ffmpeg's usual
 * 2 minutes and never over the slot's room. The 85.7 s full-HD clip's 720p copy, estimated at 119 s,
 * took 77 s on staging and was killed at 120 s on production. An estimate far off (no pixels known)
 * still stops near 2 minutes, so one copy never holds the render slot for a whole long slot. PURE.
 */
export function shrinkLimitMs(needsMs: number, roomMs: number): number {
  return Math.min(roomMs, Math.max(FFMPEG_TIMEOUT_MS, needsMs * 2))
}
export function shrinkNeedsMs(plan: Pick<KeptCopyPlan, 'seconds'>, pixels?: number | null): number {
  if (pixels && pixels > 0) return Math.max(SHRINK_MIN_MS, Math.ceil((plan.seconds * SHRINK_MS_PER_FULL_HD_SECOND * pixels) / FULL_HD_PIXELS))
  return Math.max(SHRINK_MIN_MS, Math.ceil(plan.seconds * 300))
}

/** ENG-1468 — a smaller kept copy's shorter side, at most. */
export const SMALLER_COPY_SHORT_SIDE = 720
/**
 * ENG-1468 / ENG-1600 — the frame of a smaller kept copy: its shorter side at most 720 px, costed at a
 * quarter more than that frame (the frames are still decoded at full size). PURE.
 */
export function smallerCopyFrame(width: number, height: number): { pixels: number; shortSide?: number } {
  const scale = Math.min(1, SMALLER_COPY_SHORT_SIDE / Math.min(width, height))
  return { pixels: Math.round(width * scale * height * scale * 1.25), ...(scale < 1 ? { shortSide: SMALLER_COPY_SHORT_SIDE } : {}) }
}

/** ENG-1600 — the size ffmpeg gives that smaller copy (its longer side rounded to an even number). PURE. */
export function smallerCopySize(width: number, height: number): { width: number; height: number } {
  const short = Math.min(width, height)
  if (short <= SMALLER_COPY_SHORT_SIDE) return { width, height }
  const long = Math.round((Math.max(width, height) * SMALLER_COPY_SHORT_SIDE) / short / 2) * 2
  return width >= height ? { width: long, height: SMALLER_COPY_SHORT_SIDE } : { width: SMALLER_COPY_SHORT_SIDE, height: long }
}

export interface KeptSource {
  source_storage_path: string
  source_storage_provider: string
  source_video_url: string
}

/** Where the kept copy sits in the original clip: its time 0 is `fromSeconds` there. */
export interface KeptCut {
  fromSeconds: number
  seconds: number
  originalSeconds: number
  /** ENG-1600 — the copy's frame, when read (a smaller copy is 720 px on its shorter side). */
  width?: number
  height?: number
}

export type KeepResult =
  /** `path` is the local file that was kept (the smaller copy when `cut` is set). */
  | { kept: KeptSource; cut: KeptCut | null; path: string }
  /** ENG-1600 — `noTime`: refused only for want of time in this slot (a slot with more could keep it). */
  | { kept: null; why: 'too_large' | 'failed'; noTime?: true }

export interface KeptCopyPlan {
  fromSeconds: number
  seconds: number
  videoKbps: number
  /** ENG-1468 — the copy's shorter side, when it is scaled down (a cheaper copy kept after the reel is made). */
  shortSide?: number
}

/**
 * The smaller copy to keep: the window plus a margin (inside the clip), or the whole clip, at a
 * bitrate that fits. Null when no picture worth keeping would fit. PURE.
 */
export function planKeptCopy(
  file: { bytes: number; durationSeconds: number },
  window: { startSeconds: number; endSeconds: number } | null,
): KeptCopyPlan | null {
  const duration = file.durationSeconds
  if (!(duration > 0)) return null
  const from = window ? Math.max(0, window.startSeconds - KEPT_CUT_MARGIN_SECONDS) : 0
  const to = window ? Math.min(duration, window.endSeconds + KEPT_CUT_MARGIN_SECONDS) : duration
  const seconds = to - from
  if (!(seconds > 0)) return null
  const fitKbps = Math.floor((SHRINK_TARGET_BYTES * 8) / 1000 / seconds) - AUDIO_KBPS
  // Never more than the source itself carried: a re-encode cannot add detail, only size.
  const sourceKbps = Math.floor((file.bytes * 8) / 1000 / duration)
  const videoKbps = Math.min(fitKbps, sourceKbps)
  if (videoKbps < MIN_VIDEO_KBPS) return null
  return { fromSeconds: round(from), seconds: round(seconds), videoKbps }
}

/** The copy, encoded. Throws on an ffmpeg failure or timeout. */
export async function shrinkForKeeping(srcPath: string, destPath: string, plan: KeptCopyPlan, timeoutMs: number): Promise<void> {
  const binary = ffmpegBinaryPath()
  if (!binary) throw new Error('ffmpeg is not available')
  await execFileAsync(binary, [
    '-hide_banner', '-nostdin', '-y',
    // Seeking before the input with a re-encode is frame-accurate: the copy's 0 is `fromSeconds`.
    '-ss', plan.fromSeconds.toFixed(3), '-t', plan.seconds.toFixed(3),
    '-i', srcPath,
    '-map', '0:v:0', '-map', '0:a:0?',
    // ENG-1468 — scaled so its shorter side is `shortSide` (both sides even); its timeline is unchanged.
    ...(plan.shortSide ? ['-vf', `scale='if(gt(iw,ih),-2,${plan.shortSide})':'if(gt(iw,ih),${plan.shortSide},-2)'`] : []),
    '-c:v', 'libx264', '-preset', 'veryfast',
    '-b:v', `${plan.videoKbps}k`, '-maxrate', `${plan.videoKbps}k`, '-bufsize', `${plan.videoKbps * 2}k`,
    '-c:a', 'aac', '-b:a', `${AUDIO_KBPS}k`,
    '-movflags', '+faststart', destPath,
    // ENG-1600 — killed outright at its limit: on SIGTERM ffmpeg would still finish the file first.
  ], { timeout: timeoutMs, killSignal: 'SIGKILL', maxBuffer: 8 * 1024 * 1024 })
}

/** The analysis's moments: null when the cut left them out. */
const MOMENT_KEYS = ['payoff_seconds', 'main_action_seconds', 'outro_starts_seconds'] as const

/**
 * Every clip time stored with a kept file, moved onto a cut copy's timeline (time 0 = the cut's
 * start): the window, the watch's moments, sentence ends, clutter, a clean plan's trim. What the cut
 * left out is dropped (a moment becomes null). The cut is recorded as `kept_cut`. PURE.
 */
export function rebaseOntoCut<W extends { startSeconds: number; endSeconds: number }, A extends object | null>(
  window: W,
  analysis: A,
  cut: KeptCut,
): { window: W; analysis: A } {
  const shift = (t: number) => round(t - cut.fromSeconds)
  const inside = (t: number) => t >= 0 && t <= cut.seconds
  const movedWindow = { ...window, startSeconds: Math.max(0, shift(window.startSeconds)), endSeconds: Math.min(cut.seconds, shift(window.endSeconds)) }
  if (!analysis) return { window: movedWindow, analysis }
  const source = analysis as Record<string, unknown>
  const moved: Record<string, unknown> = { ...source }
  for (const key of MOMENT_KEYS) {
    const t = source[key]
    if (typeof t === 'number') moved[key] = inside(shift(t)) ? shift(t) : null
  }
  if (Array.isArray(source.sentence_end_seconds)) {
    moved.sentence_end_seconds = (source.sentence_end_seconds as unknown[])
      .filter((t): t is number => typeof t === 'number')
      .map(shift)
      .filter((t) => t > 0 && t <= cut.seconds)
  }
  // Null times mean "the whole video", which the copy still is.
  const moveBand = <T extends { from_seconds: number | null; to_seconds: number | null }>(item: T): T[] => {
    const from = item.from_seconds == null ? null : shift(item.from_seconds)
    const to = item.to_seconds == null ? null : shift(item.to_seconds)
    if ((to !== null && to < 0) || (from !== null && from > cut.seconds)) return []
    return [{ ...item, from_seconds: from === null ? null : Math.max(0, from), to_seconds: to === null ? null : Math.min(cut.seconds, to) }]
  }
  // ENG-1317 — the sentences and scene changes around the window, clipped to the copy.
  const breaks = storedBreaksOf(source)
  if (breaks) {
    const from = Math.max(0, shift(breaks.from))
    const to = Math.min(cut.seconds, shift(breaks.to))
    if (to > from) {
      moved.breaks = {
        from,
        to,
        // A sentence the cut runs through is kept as far as the copy holds it: not a silent stretch.
        sentences: breaks.sentences.map((s) => ({ start: Math.max(0, shift(s.start)), end: Math.min(cut.seconds, shift(s.end)) })).filter((s) => s.end > s.start),
        cuts: breaks.cuts.map(shift).filter(inside),
      }
    } else delete moved.breaks
  }
  if (Array.isArray(source.clutter)) moved.clutter = (source.clutter as ClutterItem[]).flatMap(moveBand)
  if (Array.isArray(source.subtitles)) moved.subtitles = (source.subtitles as SubtitleBand[]).flatMap(moveBand)
  // ENG-1338 — the clip's own headline cards and banners.
  if (Array.isArray(source.ownText)) moved.ownText = (source.ownText as SubtitleBand[]).flatMap(moveBand)
  const plan = source.clean_plan as { kind?: unknown; startSeconds?: unknown } | undefined
  if (plan?.kind === 'trim' && typeof plan.startSeconds === 'number') {
    moved.clean_plan = { ...plan, startSeconds: Math.max(0, shift(plan.startSeconds)) }
  }
  // ENG-1322 — blurred pieces move with the copy's clock too.
  const patches = (plan as { patches?: unknown } | undefined)?.patches
  if (Array.isArray(patches)) moved.clean_plan = { ...plan, patches: (patches as Array<{ from_seconds: number | null; to_seconds: number | null }>).flatMap(moveBand) }
  moved.kept_cut = { from_seconds: cut.fromSeconds, seconds: cut.seconds, original_seconds: cut.originalSeconds }
  return { window: movedWindow, analysis: moved as A }
}

const round = (value: number) => Math.round(value * 1000) / 1000
