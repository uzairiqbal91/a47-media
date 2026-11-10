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
import { readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'

import { execFfmpeg, FFMPEG_TIMEOUT_MS, ffmpegBinaryPath, hdrSource, probeMedia, redactUrls, toneMapSteps, withToneMapFallback, type HdrSource, type ProbedMedia } from '@/lib/clip-reel/compose-seventy-thirty'
import { MAX_VIDEO_SECONDS, WatchVideoError } from './watch-video'
import { makeWatchTempDir } from './watch-temp-dir'
import { MIN_STAGE_MS, watchTimedOut, type WatchDeadline } from './watch-deadline'

/** ENG-1927 — ffmpeg's banner probe: its own 30 s, or what is left of the watch's clock. */
const PROBE_TIMEOUT_MS = 30_000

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
  /** An iPhone HDR clip is tone-mapped, so Gemini sees its colours as they are, not washed out (ENG-839). */
  hdr?: HdrSource | null
}

/**
 * Pure argv builder. Exported so the flags that are wrong SILENTLY — no `+faststart`, an odd frame
 * dimension libx264 refuses, stereo audio doubling the bytes — are pinned by a test that needs no
 * binary. Always an argv array, never a shell string.
 */
export function buildPrepareArgs({ input, outPath, maxSeconds = MAX_VIDEO_SECONDS, hdr = null }: PrepareArgsParams): string[] {
  const edge = PREPARED_MAX_EDGE
  return [
    '-hide_banner',
    '-nostdin',
    '-y',
    '-i', input,
    '-t', String(maxSeconds),
    // Cap fps, fit inside a square of `edge` keeping the aspect, then force even dimensions —
    // libx264 with yuv420p rejects odd widths/heights and the error is opaque.
    '-vf', [
      `fps=${PREPARED_FPS},scale='min(iw,${edge})':'min(ih,${edge})':force_original_aspect_ratio=decrease,scale=trunc(iw/2)*2:trunc(ih/2)*2`,
      ...toneMapSteps(hdr),
    ].join(','),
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
  /** ENG-1931 — the source has a picture and no audio stream at all (see {@link hasNoAudioTrack}). */
  noAudioTrack?: boolean
  /**
   * ENG-1926 — true when the source's length could not be read and the `-t` trim cut the output at
   * the 15-minute limit. The probe could not refuse it as too long, so the model sees only the
   * opening and every reader must be told.
   */
  cutAtLimit: boolean
}

/**
 * ENG-1931 — true only when the probe READ the file (it found a video stream) and found no audio
 * stream in it. An unreadable banner also has no audio line, so it must answer false: a probe that
 * learnt nothing changes nothing.
 */
export function hasNoAudioTrack(probed: ProbedMedia): boolean {
  return probed.videoCodec !== null && !probed.hasAudio
}

/**
 * ENG-1926 — whether the hard `-t` trim cut the video. Only a source with NO readable length can
 * reach the trim (a readable one over the limit was refused first), so the output's own length is
 * the only evidence: an output that runs to the limit was cut there. An unreadable output says
 * nothing, and a false "only the first 15 minutes" on a short clip would be its own lie. PURE.
 */
export function wasCutAtLimit(sourceSeconds: number | null, outputSeconds: number | null, maxSeconds = MAX_VIDEO_SECONDS): boolean {
  if (sourceSeconds != null || outputSeconds == null) return false
  return outputSeconds >= maxSeconds - 1
}

export { redactUrls }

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
 *
 * It also says whether the clip is HDR: a clip small enough to go to Gemini as it is still goes
 * through {@link prepareVideoForAnalysis} when it is, or its colours reach the model washed out.
 */
export async function probeForWatch(input: string, deadline?: WatchDeadline): Promise<{ durationSeconds: number | null; hdr: HdrSource | null; noAudioTrack: boolean }> {
  const probed = await probeWithinDuration(input, deadline)
  return { durationSeconds: probed.durationSeconds, hdr: hdrSource(probed), noAudioTrack: hasNoAudioTrack(probed) }
}

/**
 * Whether a clip is HDR, for a path that never probed before (a small social clip). It fails open:
 * a probe that cannot run answers "no", so the clip keeps its old route and nothing new can refuse
 * it (ENG-839).
 */
export async function isHdrVideo(input: string, deadline?: WatchDeadline): Promise<boolean> {
  try {
    return hdrSource(await probeMedia(input, undefined, deadline ? deadline.stageMs(PROBE_TIMEOUT_MS) : PROBE_TIMEOUT_MS)) !== null
  } catch (error) {
    if (error instanceof WatchVideoError) throw error
    return false
  }
}

/**
 * {@link isHdrVideo} plus whether the clip has no audio track (ENG-1931), from the same single probe.
 * It fails open the same way: a probe that cannot run answers "not HDR, has audio", so the watch
 * runs exactly as it did before.
 */
export async function probeSmallClipForWatch(input: string, deadline?: WatchDeadline): Promise<{ hdr: boolean; noAudioTrack: boolean }> {
  try {
    const timeout = deadline ? deadline.stageMs(PROBE_TIMEOUT_MS) : PROBE_TIMEOUT_MS
    const probed = await probeMedia(input, undefined, timeout)
    return { hdr: hdrSource(probed) !== null, noAudioTrack: hasNoAudioTrack(probed) }
  } catch (error) {
    if (error instanceof WatchVideoError) throw error
    return { hdr: false, noAudioTrack: false }
  }
}

/** The probe behind {@link probeForWatch}, kept whole for the transcode that follows it. */
async function probeWithinDuration(input: string, deadline?: WatchDeadline): Promise<ProbedMedia> {
  const probed = await probeMedia(input, undefined, deadline ? deadline.stageMs(PROBE_TIMEOUT_MS) : PROBE_TIMEOUT_MS)
  if (probed.durationSeconds != null && probed.durationSeconds > MAX_VIDEO_SECONDS) {
    throw new WatchVideoError(
      'too_long',
      `That video is ${Math.round(probed.durationSeconds / 60)} minutes long; the agent can watch up to ${MAX_VIDEO_SECONDS / 60} minutes.`,
    )
  }
  return probed
}

/**
 * Probe, refuse anything over the agreed length BEFORE spending compute, then transcode to the
 * analysis shape. Throws {@link WatchVideoError} so the executor maps every failure to a refund
 * and a sentence the operator can act on.
 *
 * ENG-1929 — `options.signal` stops ffmpeg the moment the watch is cancelled, instead of letting it
 * run on to its own two-minute limit; a cancelled watch rethrows the signal's reason. An options
 * object, not a bare argument, so later options (a time limit) sit beside it.
 */
export async function prepareVideoForAnalysis(
  input: string,
  known?: { hdr: HdrSource | null },
  options: { signal?: AbortSignal; deadline?: WatchDeadline } = {},
): Promise<PreparedVideo> {
  const { signal, deadline } = options
  const binary = ffmpegBinaryPath()
  if (!binary) throw new WatchVideoError('vendor_error', 'The video converter is not available on this server.')

  const probed = await probeWithinDuration(input, deadline)
  // A clip routed here because it is HDR keeps that answer: a second read that came back empty
  // must not shrink it without its tone map.
  const hdr = known ? known.hdr : hdrSource(probed)

  const dir = await makeWatchTempDir()
  const outPath = join(dir, 'prepared.mp4')
  try {
    await withToneMapFallback(
      hdr,
      // ENG-1927 — each attempt (the tone-mapped one and its plain fallback) gets what is left of
      // the watch's clock, never more than its own 120 s; with too little left it is not started.
      // ENG-1929 — `signal` stops ffmpeg the moment the watch is cancelled.
      (toneMap) => execFfmpeg(binary, buildPrepareArgs({ input, outPath, hdr: toneMap }), {
        timeout: deadline ? deadline.stageMs(FFMPEG_TIMEOUT_MS) : FFMPEG_TIMEOUT_MS,
        maxBuffer: 8 * 1024 * 1024,
        signal,
      }),
      'watch-video',
    )
    const bytes = await readFile(outPath)
    if (bytes.length === 0) throw new WatchVideoError('vendor_error', 'The video converter produced an empty file.')
    // A throw from the output-length probe must not fail a transcode that already worked.
    let outputSeconds: number | null = null
    if (probed.durationSeconds == null) {
      const timeout = deadline ? deadline.stageMs(PROBE_TIMEOUT_MS) : PROBE_TIMEOUT_MS
      const output = await probeMedia(outPath, undefined, timeout).catch(() => null)
      outputSeconds = output?.durationSeconds ?? null
    }
    return {
      bytes,
      durationSeconds: probed.durationSeconds,
      noAudioTrack: hasNoAudioTrack(probed),
      cutAtLimit: wasCutAtLimit(probed.durationSeconds, outputSeconds),
    }
  } catch (error) {
    if (error instanceof WatchVideoError) throw error
    if (signal?.aborted) throw signal.reason ?? error
    const stderr = (error as { stderr?: string }).stderr ?? ''
    const killed = (error as { killed?: boolean }).killed === true
    if (killed && deadline && !deadline.allows(MIN_STAGE_MS)) throw watchTimedOut()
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
