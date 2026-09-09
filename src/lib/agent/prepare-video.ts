/**
 * ENG-565 — shrink a video so it fits the one transport we have to Gemini.
 *
 * ── Why this exists ──
 * Video reaches Gemini through OpenRouter only as base64 in the request body, and Vertex caps that
 * body at 100,000,000 bytes (measured 2026-09-07; AI Studio at 20,000,000). A phone recording or a
 * 15-minute export is routinely larger. Gemini samples ONE frame per second and listens to mono
 * audio, so 480p at 2 fps with 48 kbps mono sound loses nothing the model would have used, and a
 * 15-minute clip lands near 25 MB.
 *
 * ── Node-only, reached by dynamic import ──
 * This module pulls in `ffmpeg-static`, `node:child_process` and `node:fs`. Nothing in
 * `tool-registrations.ts`'s static graph may import it — that graph is bundled for a runtime with
 * no Node, and the break shows up only in a Vercel build log. The executor reaches it with
 * `await import('@/lib/agent/prepare-video')`, the same port shape `clip-reel-port.ts` uses.
 *
 * ── Input over https ──
 * `ffmpeg-static`'s binary lists `https` among its input protocols (checked locally 2026-09-07;
 * the Linux build must be re-checked on a preview deployment — ENG-565's acceptance smoke), so a
 * signed storage URL streams straight into ffmpeg with no disk copy of the source. Only the small
 * output touches `/tmp`.
 */
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

import { FFMPEG_TIMEOUT_MS, ffmpegBinaryPath, probeMedia } from '@/lib/clip-reel/compose-seventy-thirty'
import { MAX_VIDEO_SECONDS, WatchVideoError } from './watch-video'

const execFileAsync = promisify(execFile)

/** Longest edge after shrinking. 854 is 480p's long side; portrait clips get 854 tall. */
export const PREPARED_MAX_EDGE = 854
/** Gemini samples 1 fps; 2 fps keeps a frame either side of each sampled second. */
export const PREPARED_FPS = 2
export const PREPARED_AUDIO_BITRATE = '48k'
/** CRF 30 at veryfast: legible on-screen text, small file. Quality above this buys nothing at 1 fps. */
export const PREPARED_CRF = '30'

export interface PrepareArgsParams {
  /** An https URL or a local path — ffmpeg reads both. */
  input: string
  outPath: string
  /** Hard trim, so a lying probe can never produce an hour-long output. */
  maxSeconds?: number
}

/**
 * Pure argv builder. Exported so the flags that are wrong SILENTLY — no `+faststart`, an odd frame
 * dimension libx264 refuses, stereo audio doubling the bytes — are pinned by a test that needs no
 * binary. Always an argv array, never a shell string.
 */
export function buildPrepareArgs({ input, outPath, maxSeconds = MAX_VIDEO_SECONDS }: PrepareArgsParams): string[] {
  const edge = PREPARED_MAX_EDGE
  return [
    '-hide_banner',
    '-nostdin',
    '-y',
    '-i', input,
    '-t', String(maxSeconds),
    // Cap fps, fit inside a square of `edge` keeping the aspect, then force even dimensions —
    // libx264 with yuv420p rejects odd widths/heights and the error is opaque.
    '-vf', `fps=${PREPARED_FPS},scale='min(iw,${edge})':'min(ih,${edge})':force_original_aspect_ratio=decrease,scale=trunc(iw/2)*2:trunc(ih/2)*2`,
    '-c:v', 'libx264',
    '-preset', 'veryfast',
    '-crf', PREPARED_CRF,
    '-pix_fmt', 'yuv420p',
    '-c:a', 'aac',
    '-ac', '1',
    '-b:a', PREPARED_AUDIO_BITRATE,
    '-movflags', '+faststart',
    '-f', 'mp4',
    outPath,
  ]
}

export interface PreparedVideo {
  bytes: Buffer
  /** From the source's container, when ffmpeg could read one. */
  durationSeconds: number | null
}

/**
 * Strip any URL out of a line of ffmpeg stderr before it becomes an operator-visible message.
 *
 * ffmpeg echoes its `-i` argument back on the failing line, and that argument can be a Supabase
 * SIGNED url — `...?token=<jwt>`. This error string does not stay in the log: it becomes a
 * `WatchVideoError` message, which the tool returns as its result, which reaches the model, the
 * chat transcript AND the durable effect ledger. A short-lived credential must not be written to
 * any of those. The rest of the line is the useful half ("Invalid data found...", "moov atom not
 * found") and is kept.
 */
export function redactUrls(line: string): string {
  return line.replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, '[url]')
}

/**
 * Refuse anything over the agreed length, reading the duration from the container.
 *
 * Split out of {@link prepareVideoForAnalysis} because the length limit must not depend on whether
 * a clip happens to be big enough to shrink. `decideVideoTransport` can only refuse `too_long` when
 * a duration is supplied, and an UPLOAD never carries one — the route knows the byte count and
 * nothing else. So a small-but-long file (an hour of low-bitrate screen recording is well under the
 * shrink threshold) went to the vendor whole, at several times the token budget the 15-minute limit
 * was chosen to buy, on a flat 3-credit price.
 *
 * A container with no readable duration is allowed through: an unreadable header is the vendor's
 * problem to report, and refusing on absence would reject valid files.
 */
export async function assertVideoWithinDuration(input: string): Promise<number | null> {
  const probed = await probeMedia(input)
  if (probed.durationSeconds != null && probed.durationSeconds > MAX_VIDEO_SECONDS) {
    throw new WatchVideoError(
      'too_long',
      `That video is ${Math.round(probed.durationSeconds / 60)} minutes long; the agent can watch up to ${MAX_VIDEO_SECONDS / 60} minutes.`,
    )
  }
  return probed.durationSeconds
}

/**
 * Probe, refuse anything over the agreed length BEFORE spending compute, then transcode to the
 * analysis shape. Throws {@link WatchVideoError} so the executor maps every failure to a refund
 * and a sentence the operator can act on.
 */
export async function prepareVideoForAnalysis(input: string): Promise<PreparedVideo> {
  const binary = ffmpegBinaryPath()
  if (!binary) throw new WatchVideoError('vendor_error', 'The video converter is not available on this server.')

  const durationSeconds = await assertVideoWithinDuration(input)
  const probed = { durationSeconds }

  const dir = await mkdtemp(join(tmpdir(), 'a47-watch-'))
  const outPath = join(dir, 'prepared.mp4')
  try {
    await execFileAsync(binary, buildPrepareArgs({ input, outPath }), {
      timeout: FFMPEG_TIMEOUT_MS,
      maxBuffer: 8 * 1024 * 1024,
    })
    const bytes = await readFile(outPath)
    if (bytes.length === 0) throw new WatchVideoError('vendor_error', 'The video converter produced an empty file.')
    return { bytes, durationSeconds: probed.durationSeconds }
  } catch (error) {
    if (error instanceof WatchVideoError) throw error
    const stderr = (error as { stderr?: string }).stderr ?? ''
    const killed = (error as { killed?: boolean }).killed === true
    throw new WatchVideoError(
      'vendor_error',
      killed
        ? 'Preparing the video took too long. Try a shorter clip.'
        : `The video could not be prepared${stderr ? ` (${redactUrls(stderr.trim().split('\n').pop() ?? '')})` : ''}.`,
    )
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {})
  }
}
