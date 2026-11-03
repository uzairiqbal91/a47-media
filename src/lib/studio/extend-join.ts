/**
 * ENG-844 — a Seedance 2.5 Extend gives back one video: the original, then the new part.
 *
 * Seedance's `video-extend` returns ONLY the new seconds (measured on production 2026-09-26: a 4 s
 * source extended by 4 s came back as a 4 s file whose first frame is the source's last). Andre's
 * decision: join them. The joined file is the job's result; the new-part-only file is kept beside it.
 * The join is our own work, so the job's price stays the Extend price.
 *
 * This module is the pure half: whether to join, and the ffmpeg arguments. The file work lives in
 * `saveJoinedExtension` (storage.ts), next to Studio's other transcoders.
 */

import { toneMapSteps, type HdrSource } from '@/lib/clip-reel/compose-seventy-thirty'
import { CLIP_MAX_SECONDS } from './clips'

/** The joined file's name inside the job's folder. Written and read only through the two helpers below. */
const JOINED_NAME = 'joined'

/** `generated/{userId}/{jobId}/joined` — the joined video's path without its extension. */
export function joinedVideoBase(userId: string, jobId: string): string {
  return `generated/${userId}/${jobId}/${JOINED_NAME}`
}

/** Whether a stored output is the joined video of an extension (the gallery shows it first). */
export function isJoinedVideoPath(storagePath: string): boolean {
  return storagePath.endsWith(`/${JOINED_NAME}.mp4`)
}

/** What the join needs to know about each side, measured by `probeMedia`. */
export interface JoinSide {
  durationSeconds: number | null
  width: number | null
  height: number | null
  hasAudio: boolean
  frameRate: number | null
  videoCodec: string | null
}

export type JoinPlan =
  | {
      join: true
      /** The new part's size (even), which the original is fitted into. */
      width: number
      height: number
      /** The new part's frame rate, which the original is converted to. */
      fps: number
      sourceSeconds: number
      partSeconds: number
      sourceAudio: boolean
      partAudio: boolean
    }
  | { join: false; reason: string }

/** Seedance's own frame rate, for a new part whose banner names none. */
const FALLBACK_FPS = 24
/** A new part this much longer than the extension asked for already holds the original. */
const ALREADY_JOINED_SLACK_SECONDS = 1.5

const even = (n: number) => n - (n % 2)

/**
 * Whether to join, and on what terms. The new part decides the size and frame rate (it is the
 * paid render; the original is fitted to it, letterboxed when its shape differs). `requestedSeconds`
 * is the length the extension asked for: a new part that already runs the original's length plus
 * that is taken to hold the original, and is kept as it is rather than showing the start twice.
 */
export function planExtendJoin(source: JoinSide, part: JoinSide, requestedSeconds: number | null): JoinPlan {
  if (!part.videoCodec || !part.width || !part.height || even(part.width) < 2 || even(part.height) < 2) {
    return { join: false, reason: 'the new part could not be read' }
  }
  if (!source.videoCodec) return { join: false, reason: 'the original video could not be read' }
  if (!part.durationSeconds || part.durationSeconds <= 0) return { join: false, reason: 'the new part’s length could not be measured' }
  if (!source.durationSeconds || source.durationSeconds <= 0) return { join: false, reason: 'the original video’s length could not be measured' }
  if (source.durationSeconds > CLIP_MAX_SECONDS + 0.5) {
    return { join: false, reason: `the original video is over ${CLIP_MAX_SECONDS} s` }
  }
  if (
    requestedSeconds &&
    part.durationSeconds > requestedSeconds + ALREADY_JOINED_SLACK_SECONDS &&
    part.durationSeconds >= source.durationSeconds + requestedSeconds - ALREADY_JOINED_SLACK_SECONDS
  ) {
    return { join: false, reason: 'Seedance already sent back the original with the new part' }
  }
  return {
    join: true,
    width: even(part.width),
    height: even(part.height),
    fps: Math.round((part.frameRate ?? source.frameRate ?? FALLBACK_FPS) * 1000) / 1000,
    sourceSeconds: source.durationSeconds,
    partSeconds: part.durationSeconds,
    sourceAudio: source.hasAudio,
    partAudio: part.hasAudio,
  }
}

type JoiningPlan = Extract<JoinPlan, { join: true }>

const seconds = (n: number) => n.toFixed(3)

/**
 * One side's picture: fitted inside the new part's size (even, so the tone map can run), tone-mapped
 * when it is HDR, letterboxed to the exact size, at the new part's frame rate, cut to its length.
 */
function videoChain(input: number, plan: JoiningPlan, duration: number, toneMap: HdrSource | null): string {
  return [
    `[${input}:v:0]scale=${plan.width}:${plan.height}:force_original_aspect_ratio=decrease:force_divisible_by=2`,
    ...toneMapSteps(toneMap),
    `pad=${plan.width}:${plan.height}:(ow-iw)/2:(oh-ih)/2:color=black`,
    'setsar=1',
    `fps=${plan.fps}`,
    'format=yuv420p',
    `trim=duration=${seconds(duration)}`,
    `setpts=PTS-STARTPTS[v${input}]`,
  ].join(',')
}

/**
 * One side's sound, exactly as long as its side: its own track padded or cut to length, or silence
 * when it has none, so the sound runs unbroken and never drifts against the picture.
 */
function audioChain(input: number, hasAudio: boolean, duration: number): string {
  const head = hasAudio
    ? `[${input}:a:0]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,apad`
    : 'anullsrc=channel_layout=stereo:sample_rate=48000'
  return `${head},atrim=duration=${seconds(duration)},asetpts=PTS-STARTPTS[a${input}]`
}

/**
 * The ffmpeg arguments that play the original, then the new part, as one H.264/AAC MP4. The source
 * alone may be tone-mapped (an uploaded clip already is; the new part is Seedance's own SDR). With
 * no sound on either side the file has none.
 */
export function buildJoinArgs(
  plan: JoiningPlan,
  paths: { sourcePath: string; partPath: string; outPath: string },
  toneMap: HdrSource | null = null,
): string[] {
  const withAudio = plan.sourceAudio || plan.partAudio
  const graph = [
    videoChain(0, plan, plan.sourceSeconds, toneMap),
    videoChain(1, plan, plan.partSeconds, null),
    ...(withAudio
      ? [
          audioChain(0, plan.sourceAudio, plan.sourceSeconds),
          audioChain(1, plan.partAudio, plan.partSeconds),
          '[v0][a0][v1][a1]concat=n=2:v=1:a=1[v][a]',
        ]
      : ['[v0][v1]concat=n=2:v=1:a=0[v]']),
  ].join(';')
  return [
    '-hide_banner', '-nostdin', '-y',
    '-protocol_whitelist', 'file',
    '-i', paths.sourcePath,
    '-i', paths.partPath,
    '-filter_complex', graph,
    '-map', '[v]',
    ...(withAudio ? ['-map', '[a]', '-c:a', 'aac', '-b:a', '160k', '-ar', '48000'] : ['-an']),
    // Said out loud: the concat filter drops the frame rate on ffmpeg 7 (Linux ffmpeg-static, i.e. production), which then encodes at its 25 fps default (ENG-1861).
    '-r', String(plan.fps),
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p',
    '-movflags', '+faststart', '-f', 'mp4', paths.outPath,
  ]
}

/** Thrown when the plan declines the join: a reason for the person, not a failure of ours. */
export class ExtendJoinSkipped extends Error {
  constructor(reason: string) {
    super(reason)
    this.name = 'ExtendJoinSkipped'
  }
}

/** The note a ready extension carries when it is the new part only, with why. */
export function joinFailureNote(err: unknown): string {
  const timedOut = !!err && typeof err === 'object' && ((err as { killed?: boolean }).killed || !!(err as { signal?: string | null }).signal)
  const why = err instanceof ExtendJoinSkipped ? err.message : timedOut ? 'joining took too long' : 'joining the videos failed'
  return `Studio could not join the new part onto the original video (${why}), so this is the new part only.`
}
