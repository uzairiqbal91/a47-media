/**
 * ENG-1035 / ENG-1036 / ENG-1037 — compose one branded reel: the chosen WINDOW of the clip (a start
 * offset and a length, never just "the first N seconds"), placed by its {@link ReelLayout}, under the
 * branded overlay. Replaces the 70/30 compositor for the morning reel; carousels never come here.
 *
 *  - FULL screen (portrait clip): scale to cover 1080×1920, centre-crop, overlay.
 *  - BOX (landscape / square): a brand-coloured page, the clip scaled into its box, overlay.
 *
 * The safe-zone check runs BEFORE ffmpeg: a layout that breaks it is refused with the names of what
 * fell outside, and nothing is composed or stored (ENG-1037: refuse rather than ship it hidden).
 *
 * The result is MEASURED from the written file — size, length, dimensions — never assumed.
 * A window longer than {@link LONG_WINDOW_SECONDS} is encoded at a lower bitrate ceiling so a
 * 60-second reel stays under the 45 MB storage ceiling.
 */
import { execFile } from 'node:child_process'
import { stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'

import { checkReelLayout, clipShapeOf, type ReelLayout } from './brand-reel-layout'
import {
  ComposeError,
  FFMPEG_TIMEOUT_MS,
  OUTPUT_FPS,
  ffmpegBinaryPath,
  hdrSource,
  probeMedia,
  toneMapSteps,
  withToneMapFallback,
  type HdrSource,
} from './compose-seventy-thirty'
import { REEL_MAX_OUTPUT_BYTES } from './reel-geometry'
import { REEL_FRAME } from './reel-safe-zone'

const execFileAsync = promisify(execFile)

/** A reel is 15–60 s (ENG-1035); a whole short source of 8–15 s is allowed. */
export const REEL_MAX_SECONDS = 60
export const REEL_MIN_WINDOW_SECONDS = 8
export const LONG_WINDOW_SECONDS = 40
/** 8 Mbit/s keeps 30 s near 30 MB; 5 Mbit/s keeps 60 s under 45 MB. */
export const BITRATE_CEILING = { normal: { max: '8M', buf: '16M' }, long: { max: '5M', buf: '10M' } } as const
/** The sound fades out over the last quarter second, so a cut never ends on a click. */
const AUDIO_FADE_SECONDS = 0.25

export interface BrandReelArgsParams {
  clipPath: string
  overlayPath: string
  outPath: string
  startSeconds: number
  durationSeconds: number
  layout: ReelLayout
  groundHex: string
  hdr?: HdrSource | null
  /**
   * ENG-1175 — a learned style that shows its headline only at the start: from this many seconds the
   * second overlay (the same layer without the headline) takes over.
   */
  afterOverlay?: { path: string; fromSeconds: number } | null
  /** ENG-1175 — a closing card (a full 1080×1920 PNG) held for this long, silent, after the clip. */
  endCard?: { path: string; seconds: number } | null
  /** ENG-1180 — the subtitles' track (an ffconcat list of band-sized PNGs) and the band's top. */
  subtitles?: { listPath: string; y: number } | null
}

/** The full argv. PURE — no filesystem, no process, no clock. */
export function buildBrandReelArgs(params: BrandReelArgsParams): string[] {
  const { layout } = params
  const start = Math.max(0, params.startSeconds)
  const duration = params.durationSeconds
  const toneMap = toneMapSteps(params.hdr ?? null)
  const W = REEL_FRAME.width
  const H = REEL_FRAME.height

  const inputs = [
    // Input seeking: fast, and frame-accurate because the video is re-encoded.
    '-ss', start.toFixed(3), '-t', duration.toFixed(3), '-i', params.clipPath,
    '-i', params.overlayPath,
  ]
  const steps: string[] = []
  if (layout.mode === 'full') {
    steps.push(`[0:v]fps=${OUTPUT_FPS},scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H}${toneMap.length ? `,${toneMap.join(',')}` : ''},setsar=1[base]`)
  } else {
    const v = layout.video
    // ENG-1322 (Andre, 15 Oct) — the clip whole, on a blurred, zoomed, slightly dimmed copy of itself
    // filling the frame (was the brand's flat ground colour). Blurred small, then scaled up: cheap.
    const smallW = Math.round(W / 16) * 2
    const smallH = Math.round(H / 16) * 2
    // Split first, and tone-map each copy after it is scaled down (review of #1727: an HDR 4K clip
    // tone-mapped at full size took 99 s for 10 s of reel).
    const tone = toneMap.length ? `,${toneMap.join(',')}` : ''
    steps.push(
      `[0:v]fps=${OUTPUT_FPS},split[src][gsrc]`,
      `[gsrc]scale=${smallW}:${smallH}:force_original_aspect_ratio=increase,crop=${smallW}:${smallH}${tone},gblur=sigma=6,eq=brightness=-0.06,scale=${W}:${H},setsar=1[ground]`,
      `[src]scale=${v.width}:${v.height}${tone},setsar=1[clip]`,
      // yuv444 for this overlay: in yuv420 ffmpeg rounds an odd x/y down, leaving a 1 px seam inside
      // template 3's frame and pushing a full-width clip a pixel past the safe edge.
      `[ground][clip]overlay=${v.x}:${v.y}:shortest=1:format=yuv444[base]`,
    )
  }
  let nextInput = 2
  const subs = params.subtitles ?? null
  const layered = subs ? 'branded' : 'v'
  const after = params.afterOverlay && params.afterOverlay.fromSeconds > 0 && params.afterOverlay.fromSeconds < duration ? params.afterOverlay : null
  if (after) {
    // ENG-1175 — the headline's layer until `fromSeconds`, then the same layer without it.
    const at = after.fromSeconds.toFixed(3)
    inputs.push('-i', after.path)
    steps.push(
      `[base][1:v]overlay=0:0:eof_action=repeat:format=auto:enable='lt(t,${at})'[withHeadline]`,
      `[withHeadline][${nextInput}:v]overlay=0:0:eof_action=repeat:format=auto:enable='gte(t,${at})'[${layered}]`,
    )
    nextInput += 1
  } else {
    steps.push(`[base][1:v]overlay=0:0:eof_action=repeat:format=auto[${layered}]`)
  }
  if (subs) {
    // ENG-1180 — the subtitles, one track of timed images, over everything the brand drew.
    inputs.push('-f', 'concat', '-safe', '0', '-i', subs.listPath)
    steps.push(
      `[${nextInput}:v]format=rgba,setpts=PTS-STARTPTS[subs]`,
      `[${layered}][subs]overlay=0:${Math.round(subs.y)}:eof_action=pass:format=auto[v]`,
    )
    nextInput += 1
  }

  const ceiling = duration > LONG_WINDOW_SECONDS ? BITRATE_CEILING.long : BITRATE_CEILING.normal
  const fadeAt = Math.max(0, duration - AUDIO_FADE_SECONDS)
  const fade = `afade=t=out:st=${fadeAt.toFixed(3)}:d=${AUDIO_FADE_SECONDS}`
  let maps: string[]
  let total = duration
  const card = params.endCard && params.endCard.seconds > 0 ? params.endCard : null
  if (card) {
    // ENG-1175 — the closing card: a still held for its seconds, silent, joined after the clip.
    const seconds = card.seconds.toFixed(3)
    inputs.push('-loop', '1', '-t', seconds, '-i', card.path, '-f', 'lavfi', '-t', seconds, '-i', 'anullsrc=r=44100:cl=stereo')
    const cardIn = nextInput
    const silenceIn = nextInput + 1
    steps.push(
      `[v]format=yuv420p,setsar=1[mainv]`,
      `[0:a]${fade},aformat=sample_rates=44100:channel_layouts=stereo[maina]`,
      `[${cardIn}:v]fps=${OUTPUT_FPS},scale=${W}:${H},format=yuv420p,setsar=1[cardv]`,
      `[${silenceIn}:a]aformat=sample_rates=44100:channel_layouts=stereo[carda]`,
      `[mainv][maina][cardv][carda]concat=n=2:v=1:a=1[outv][outa]`,
    )
    maps = ['-map', '[outv]', '-map', '[outa]']
    total = duration + card.seconds
  } else {
    maps = ['-map', '[v]', '-map', '0:a?', '-af', fade]
  }
  const filter = steps.join(';')
  return [
    '-hide_banner', '-nostdin', '-y',
    ...inputs,
    '-filter_complex', filter,
    ...maps,
    '-t', total.toFixed(3),
    '-r', String(OUTPUT_FPS),
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21',
    '-maxrate', ceiling.max, '-bufsize', ceiling.buf,
    '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '128k', '-ar', '44100',
    // Instagram fetches the file over HTTP; without a front-loaded moov atom the fetch stalls.
    '-movflags', '+faststart',
    params.outPath,
  ]
}

export interface ComposeBrandReelParams {
  clipPath: string
  outPath: string
  workDir: string
  startSeconds: number
  durationSeconds: number
  layout: ReelLayout
  overlayPng: Buffer
  groundHex: string
  maxOutputBytes?: number
  /** ENG-1154 — ffmpeg's limit for this render; the caller sizes it to the slot it has left. */
  timeoutMs?: number
  /** ENG-1175 — the layer without the headline, from this second (a "first seconds" headline). */
  afterOverlay?: { png: Buffer; fromSeconds: number } | null
  /** ENG-1175 — a closing card PNG and how long it holds. */
  endCard?: { png: Buffer; seconds: number } | null
  /** ENG-1180 — the subtitles' track (written by `buildSubtitleTrack`) and its band's top. */
  subtitles?: { listPath: string; y: number } | null
}

export interface ComposeBrandReelResult {
  path: string
  durationSeconds: number
  fileSizeBytes: number
  hasAudio: boolean
}

export async function composeBrandReel(params: ComposeBrandReelParams): Promise<ComposeBrandReelResult> {
  const violations = checkReelLayout(params.layout)
  if (violations.length > 0) {
    throw new ComposeError(`The reel layout breaks Instagram's safe zone: ${violations.join(', ')}.`)
  }
  if (!(params.durationSeconds >= REEL_MIN_WINDOW_SECONDS) || params.durationSeconds > REEL_MAX_SECONDS + 0.5) {
    throw new ComposeError(`A reel must be ${REEL_MIN_WINDOW_SECONDS}–${REEL_MAX_SECONDS} s; this window is ${params.durationSeconds.toFixed(1)} s.`)
  }
  const binary = ffmpegBinaryPath()
  if (!binary) throw new ComposeError('Video composition is unavailable on this server (no ffmpeg binary).')

  const overlayPath = join(params.workDir, 'reel-overlay.png')
  await writeFile(overlayPath, params.overlayPng)
  const afterPath = params.afterOverlay ? join(params.workDir, 'reel-overlay-after.png') : null
  if (afterPath && params.afterOverlay) await writeFile(afterPath, params.afterOverlay.png)
  const cardPath = params.endCard ? join(params.workDir, 'reel-end-card.png') : null
  if (cardPath && params.endCard) await writeFile(cardPath, params.endCard.png)

  const source = await probeMedia(params.clipPath)
  if (source.durationSeconds == null || source.width == null || source.height == null) {
    throw new ComposeError('Could not read the clip — it may not be a video file.')
  }
  // Andre, 5 Oct: a clip with no sound is skipped. The picker should never send one; this is the
  // last gate before money is spent on an encode.
  if (!source.hasAudio) throw new ComposeError('That clip has no sound, so it is not used.')
  // The window must lie inside the clip — a window past the end makes a short or empty reel.
  if (params.startSeconds < 0 || params.startSeconds + params.durationSeconds > source.durationSeconds + 0.1) {
    throw new ComposeError(
      `The chosen window (${params.startSeconds.toFixed(1)}–${(params.startSeconds + params.durationSeconds).toFixed(1)} s) runs past the end of the ${source.durationSeconds.toFixed(1)} s clip.`,
    )
  }
  // The layout was planned from the clip's size; a rotated phone video read the wrong way round
  // would be stretched. The shape must match what ffmpeg sees.
  if (clipShapeOf(source.width, source.height) !== params.layout.shape) {
    throw new ComposeError(`The clip is ${source.width}×${source.height}, which does not match the planned ${params.layout.shape} layout.`)
  }

  const argsFor = (hdr: HdrSource | null) => buildBrandReelArgs({
    clipPath: params.clipPath,
    overlayPath,
    outPath: params.outPath,
    startSeconds: params.startSeconds,
    durationSeconds: params.durationSeconds,
    layout: params.layout,
    groundHex: params.groundHex,
    hdr,
    ...(afterPath && params.afterOverlay ? { afterOverlay: { path: afterPath, fromSeconds: params.afterOverlay.fromSeconds } } : {}),
    ...(cardPath && params.endCard ? { endCard: { path: cardPath, seconds: params.endCard.seconds } } : {}),
    ...(params.subtitles ? { subtitles: params.subtitles } : {}),
  })
  try {
    await withToneMapFallback(
      hdrSource(source),
      // SIGKILL: a timed-out render stops at its limit. On SIGTERM ffmpeg finished its frames first and
      // ran ~60 s past a 120 s limit on production (10 Oct), so its retry outlived the slot.
      (hdr) => execFileAsync(binary, argsFor(hdr), { timeout: params.timeoutMs ?? FFMPEG_TIMEOUT_MS, killSignal: 'SIGKILL', maxBuffer: 16 * 1024 * 1024 }),
      'brand-reel',
    )
  } catch (error) {
    if ((error as { killed?: boolean }).killed) throw new ComposeError('Video composition timed out.')
    const stderr = (error as { stderr?: string }).stderr ?? ''
    throw new ComposeError(`Video composition failed: ${stderr.trim().split('\n').slice(-3).join(' ') || 'unknown error'}`)
  }

  const written = await probeMedia(params.outPath)
  if (written.width !== REEL_FRAME.width || written.height !== REEL_FRAME.height) {
    throw new ComposeError(`Composition produced ${written.width}x${written.height}, not ${REEL_FRAME.width}x${REEL_FRAME.height}.`)
  }
  const expected = params.durationSeconds + (params.endCard?.seconds ?? 0)
  if (written.durationSeconds != null && written.durationSeconds < expected - 0.3) {
    throw new ComposeError(`The finished reel is ${written.durationSeconds.toFixed(1)} s, shorter than the ${expected.toFixed(1)} s it should be.`)
  }
  const info = await stat(params.outPath)
  const ceiling = params.maxOutputBytes ?? REEL_MAX_OUTPUT_BYTES
  if (info.size > ceiling) {
    throw new ComposeError(`The finished reel is ${Math.round(info.size / 1e6)} MB, over the ${Math.round(ceiling / 1e6)} MB limit.`)
  }
  return {
    path: params.outPath,
    durationSeconds: written.durationSeconds ?? params.durationSeconds,
    fileSizeBytes: info.size,
    hasAudio: written.hasAudio,
  }
}
