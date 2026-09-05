/**
 * ENG-535 U4v — composite the licensed clip and the top-band still into one 1080×1920 MP4.
 *
 * ─── The 70/30 split, as ffmpeg sees it ───
 *
 * The still (`render-reel-still.ts`) is a full-frame RGBA PNG that is OPAQUE for the top 62–70% and
 * transparent below. So the composite is: place the scaled clip in the bottom band of an otherwise
 * charcoal 1080×1920 frame, then alpha-overlay the still on top. Nothing has to be masked — the
 * still's own alpha is the mask, and the top band's dimmed press photo covers whatever the clip's
 * upper region would have been.
 *
 * Clip fitting follows the playbook's rule, which is not "cover, always":
 *   - a landscape or square clip is COVER-fitted and centre-cropped into the band (no bars);
 *   - a PORTRAIT clip is fitted by HEIGHT and pillarboxed on charcoal, because cover-cropping a
 *     9:16 source into a 1.6:1 band keeps ~35% of the subject and reliably decapitates whoever is
 *     talking. Bars on a portrait source are the lesser defect, and the playbook says so.
 *
 * ─── Why `buildFfmpegArgs` is pure and exported ───
 *
 * Band geometry, the trim, `+faststart` and the pixel format are the things that are wrong silently:
 * an off-by-one band leaves a hairline of clip above the still, a missing `+faststart` makes
 * Instagram's fetch stall on the moov atom, and `yuv420p` is the difference between a video that
 * plays on a phone and one that does not. All of it is decided in a pure function so a unit test can
 * read the decision without a binary, and `composeSeventyThirty` only executes what it returns.
 *
 * ─── Execution posture ───
 *
 * `child_process.execFile` with an argv array — never a shell string, never an interpolated path.
 * Hard 120s timeout (a Vercel Node function has 300s; one compose must fit inside it with the
 * download and the upload). `ffmpeg-static` ships the binary inside the package, which is why
 * `next.config.js` lists it in `serverExternalPackages` and traces its binary into the functions
 * that call this module — a bundled copy of `index.js` would resolve `__dirname` into `.next/` and
 * point at a file that is not there.
 */
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { readFile, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import ffmpegStatic from 'ffmpeg-static'
import {
  REEL_WIDTH,
  REEL_HEIGHT,
  DEFAULT_TOP_BAND_RATIO,
  clampTopBandRatio,
} from './render-reel-still'

const execFileAsync = promisify(execFile)

/** A 70/30 reel is 10–30s (playbook §2.7 item 11). */
export const DEFAULT_DURATION_CAP_SECONDS = 30
export const DEFAULT_MIN_SECONDS = 10

/** One compose must finish well inside a Vercel Node function's 300s, alongside I/O. */
export const FFMPEG_TIMEOUT_MS = 120_000

/** Charcoal #242424 — the pillarbox ground for a portrait clip. Never red, never pure black. */
export const PILLARBOX_COLOR = '0x242424'

export const OUTPUT_FPS = 30

/** Resolved path to the bundled binary, or null on an unsupported platform / a failed postinstall. */
export function ffmpegBinaryPath(): string | null {
  return (ffmpegStatic as unknown as string | null) ?? null
}

export interface FfmpegArgsParams {
  clipPath: string
  stillPath: string
  outPath: string
  /** Trim length in seconds; the output is capped here even if the clip is longer. */
  durationSeconds: number
  topBandRatio?: number
  /** Source clip aspect (width / height). `< 1` selects the portrait fit-height path. Null → cover. */
  clipAspect?: number | null
}

/** The band geometry a set of args encodes — returned alongside them so callers record what shipped. */
export interface ReelBandGeometry {
  bandHeight: number
  clipBandHeight: number
  portrait: boolean
}

export function reelBandGeometry(topBandRatio: number | undefined, clipAspect: number | null | undefined): ReelBandGeometry {
  const ratio = clampTopBandRatio(topBandRatio ?? DEFAULT_TOP_BAND_RATIO)
  const bandHeight = Math.round(REEL_HEIGHT * ratio)
  return {
    bandHeight,
    clipBandHeight: REEL_HEIGHT - bandHeight,
    portrait: typeof clipAspect === 'number' && Number.isFinite(clipAspect) && clipAspect > 0 && clipAspect < 1,
  }
}

/**
 * The full argv for one compose. PURE — no filesystem, no process, no clock.
 *
 * Read the filter graph as: fit the clip into the bottom band → pad it out to the full frame with
 * the clip sitting at y = bandHeight → alpha-overlay the still. `eof_action=repeat` holds the
 * single-frame still for the whole clip; `setsar=1` stops a non-square-pixel source from
 * re-stretching after the crop; `fps=30` is applied before the pad so the pad inherits it.
 */
export function buildFfmpegArgs(params: FfmpegArgsParams): { args: string[]; geometry: ReelBandGeometry } {
  const geometry = reelBandGeometry(params.topBandRatio, params.clipAspect)
  const { bandHeight, clipBandHeight, portrait } = geometry

  const fit = portrait
    // Fit by height, then pillarbox to the band width on charcoal.
    ? `scale=-2:${clipBandHeight},pad=${REEL_WIDTH}:${clipBandHeight}:(ow-iw)/2:0:color=${PILLARBOX_COLOR}`
    // Cover: upscale until both axes are covered, then centre-crop to the band exactly.
    : `scale=${REEL_WIDTH}:${clipBandHeight}:force_original_aspect_ratio=increase,crop=${REEL_WIDTH}:${clipBandHeight}`

  const filter = [
    `[0:v]${fit},setsar=1,fps=${OUTPUT_FPS},`
      + `pad=${REEL_WIDTH}:${REEL_HEIGHT}:0:${bandHeight}:color=${PILLARBOX_COLOR}[bg]`,
    `[bg][1:v]overlay=0:0:eof_action=repeat:format=auto[v]`,
  ].join(';')

  const args = [
    '-hide_banner',
    '-nostdin',
    '-y',
    '-i', params.clipPath,
    '-i', params.stillPath,
    '-filter_complex', filter,
    '-map', '[v]',
    // `?` = optional: a silent source clip has no audio stream and must not fail the whole compose.
    '-map', '0:a?',
    '-t', String(params.durationSeconds),
    '-r', String(OUTPUT_FPS),
    '-c:v', 'libx264',
    '-preset', 'veryfast',
    '-crf', '21',
    '-pix_fmt', 'yuv420p',
    '-c:a', 'aac',
    '-b:a', '128k',
    '-ar', '44100',
    // Instagram fetches the file over HTTP; without a front-loaded moov atom the fetch stalls.
    '-movflags', '+faststart',
    params.outPath,
  ]

  return { args, geometry }
}

export interface ProbedMedia {
  durationSeconds: number | null
  width: number | null
  height: number | null
  hasAudio: boolean
}

/**
 * Read a file's duration and video dimensions.
 *
 * `ffmpeg-static` ships ffmpeg ONLY — there is no ffprobe in the package — so this parses the
 * banner ffmpeg writes to stderr when asked to open an input with no output. That invocation exits
 * NON-ZERO by design ("At least one output file must be specified"), so a throw here is the normal
 * path and the stderr it carries is the payload.
 */
export async function probeMedia(path: string): Promise<ProbedMedia> {
  const binary = ffmpegBinaryPath()
  if (!binary) throw new Error('ffmpeg binary is unavailable')
  let stderr = ''
  try {
    const result = await execFileAsync(binary, ['-hide_banner', '-nostdin', '-i', path], {
      timeout: 30_000,
      maxBuffer: 8 * 1024 * 1024,
    })
    stderr = result.stderr
  } catch (error) {
    stderr = (error as { stderr?: string }).stderr ?? ''
  }
  return parseProbeOutput(stderr)
}

/** Pure parser for ffmpeg's `-i` banner. Exported so the shapes it tolerates are testable. */
export function parseProbeOutput(stderr: string): ProbedMedia {
  const duration = /Duration:\s*(\d+):(\d{2}):(\d{2}(?:\.\d+)?)/.exec(stderr)
  const durationSeconds = duration
    ? Number(duration[1]) * 3600 + Number(duration[2]) * 60 + Number(duration[3])
    : null
  // The video stream line carries `, <w>x<h>` before any DAR/fps fields.
  const size = /Stream #\d+:\d+[^\n]*: Video:[^\n]*?,\s*(\d{2,5})x(\d{2,5})/.exec(stderr)
  return {
    durationSeconds: durationSeconds != null && Number.isFinite(durationSeconds) ? durationSeconds : null,
    width: size ? Number(size[1]) : null,
    height: size ? Number(size[2]) : null,
    hasAudio: /Stream #\d+:\d+[^\n]*: Audio:/.test(stderr),
  }
}

/**
 * Lift one frame out of the clip as a PNG, for use as the top band's background when no press
 * still exists (the playbook allows "the best frame of the clip, or a press photo of the subject").
 *
 * "Best" is not a judgement this makes: it seeks to `atSeconds` (2s by default — past the fade-in
 * most reels open with, before the first cut in most) and takes the frame there. A clip shorter
 * than that yields no frame and the caller falls back to the charcoal ground; that is a legitimate
 * outcome, not a failure, so this returns null rather than throwing.
 */
export async function extractClipFrame(
  clipPath: string,
  outPath: string,
  atSeconds = 2,
): Promise<Buffer | null> {
  const binary = ffmpegBinaryPath()
  if (!binary) return null
  try {
    await execFileAsync(
      binary,
      ['-hide_banner', '-nostdin', '-y', '-ss', String(atSeconds), '-i', clipPath, '-frames:v', '1', '-q:v', '2', outPath],
      { timeout: 30_000, maxBuffer: 8 * 1024 * 1024 },
    )
    const bytes = await readFile(outPath)
    return bytes.byteLength > 0 ? bytes : null
  } catch {
    return null
  }
}

export interface ComposeParams {
  /** The source clip, as bytes or a path already on disk. */
  clip: Buffer | string
  /** The top-band still PNG, as bytes or a path. */
  still: Buffer | string
  outPath: string
  durationCapSeconds?: number
  minSeconds?: number
  topBandRatio?: number
  /** Where to write buffers handed in by value. Defaults to `outPath`'s directory. */
  workDir?: string
}

export interface ComposeResult {
  path: string
  durationSeconds: number
  width: 1080
  height: 1920
  geometry: ReelBandGeometry
  fileSizeBytes: number
  /** True when the source clip carried an audio track that was kept. */
  hasAudio: boolean
}

/** Thrown for every refusal that is the caller's to explain to a client in plain language. */
export class ComposeError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ComposeError'
  }
}

async function materialise(value: Buffer | string, workDir: string, name: string): Promise<string> {
  if (typeof value === 'string') return value
  const path = join(workDir, name)
  await writeFile(path, value)
  return path
}

/**
 * Compose the reel. Returns the written file's measured facts — never the intended ones: the
 * duration and dimensions come from probing the OUTPUT, so a filter graph that silently produced
 * something else cannot be reported as a success.
 */
export async function composeSeventyThirty(params: ComposeParams): Promise<ComposeResult> {
  const binary = ffmpegBinaryPath()
  if (!binary) {
    throw new ComposeError('Video composition is unavailable on this platform (no ffmpeg binary).')
  }

  const workDir = params.workDir ?? dirname(params.outPath)
  const clipPath = await materialise(params.clip, workDir, 'clip-source.mp4')
  const stillPath = await materialise(params.still, workDir, 'reel-still.png')

  const durationCap = Math.max(1, params.durationCapSeconds ?? DEFAULT_DURATION_CAP_SECONDS)
  const minSeconds = Math.max(0, params.minSeconds ?? DEFAULT_MIN_SECONDS)

  const source = await probeMedia(clipPath)
  if (source.durationSeconds != null && source.durationSeconds < minSeconds) {
    throw new ComposeError(
      `That clip is ${source.durationSeconds.toFixed(1)}s — a reel needs at least ${minSeconds}s of footage.`,
    )
  }
  const durationSeconds = source.durationSeconds != null
    ? Math.min(source.durationSeconds, durationCap)
    : durationCap

  const clipAspect = source.width && source.height ? source.width / source.height : null
  const { args, geometry } = buildFfmpegArgs({
    clipPath,
    stillPath,
    outPath: params.outPath,
    durationSeconds,
    topBandRatio: params.topBandRatio,
    clipAspect,
  })

  try {
    await execFileAsync(binary, args, { timeout: FFMPEG_TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024 })
  } catch (error) {
    const killed = (error as { killed?: boolean }).killed
    if (killed) throw new ComposeError('Video composition timed out.')
    const stderr = (error as { stderr?: string }).stderr ?? ''
    throw new ComposeError(`Video composition failed: ${stderr.trim().split('\n').slice(-3).join(' ') || 'unknown error'}`)
  }

  const written = await probeMedia(params.outPath)
  if (written.width !== REEL_WIDTH || written.height !== REEL_HEIGHT) {
    throw new ComposeError(
      `Composition produced ${written.width}x${written.height}, not ${REEL_WIDTH}x${REEL_HEIGHT}.`,
    )
  }
  const info = await stat(params.outPath)

  return {
    path: params.outPath,
    durationSeconds: written.durationSeconds ?? durationSeconds,
    width: REEL_WIDTH,
    height: REEL_HEIGHT,
    geometry,
    fileSizeBytes: info.size,
    hasAudio: written.hasAudio,
  }
}
