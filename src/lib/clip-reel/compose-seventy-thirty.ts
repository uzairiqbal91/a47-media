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
 * The band height is not recomputed here. It is passed in from the still that was actually painted,
 * so the two cannot disagree: a compositor that re-derives `round(1920 * ratio)` from the same ratio
 * is one rounding change away from a one-pixel seam nobody can find. The shared derivation, and the
 * reason it forces an EVEN number, live in `reel-geometry.ts`.
 *
 * Clip fitting follows the playbook's rule, which is not "cover, always":
 *   - a landscape or square clip is COVER-fitted and centre-cropped into the band (no bars);
 *   - a PORTRAIT clip is fitted by HEIGHT and pillarboxed on charcoal, because cover-cropping a
 *     9:16 source into a 1.6:1 band keeps ~35% of the subject and reliably decapitates whoever is
 *     talking. Bars on a portrait source are the lesser defect, and the playbook says so.
 *
 * ─── Rotation side-data is the difference between those two branches ───
 *
 * A phone shoots portrait by recording a LANDSCAPE frame plus a Display Matrix that says "rotate
 * 90°". `Stream #0:0 … 1920x1080` is the stored size; the decoder hands the filter graph 1080×1920.
 * Reading the stored size and skipping the rotation classifies every iPhone/Android clip as
 * landscape, cover-crops it, and decapitates the subject — while the output silently comes out
 * upright, so the bug looks like bad framing rather than a parsing miss. {@link parseProbeOutput}
 * reads `rotation of ±90/270 degrees` and swaps the axes before anyone computes an aspect.
 *
 * ─── Why `buildFfmpegArgs` is pure and exported ───
 *
 * Band geometry, the trim, the bitrate ceiling, `+faststart` and the pixel format are the things
 * that are wrong silently: a missing `+faststart` makes Instagram's fetch stall on the moov atom,
 * `yuv420p` is the difference between a video that plays on a phone and one that does not, and no
 * `-maxrate` is how a 30 s high-motion reel sails past the storage bucket's 50 MB limit. All of it
 * is decided in a pure function a unit test can read without a binary.
 *
 * ─── Execution posture ───
 *
 * `child_process.execFile` with an argv array — never a shell string, never an interpolated path.
 * Hard 120s timeout (a Vercel Node function has 300s; one compose must fit inside it with the
 * download and the upload). `ffmpeg-static` ships the binary inside the package, which is why
 * `next.config.js` lists it in `serverExternalPackages` and traces its binary into the functions
 * that call this module.
 */
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readFile, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import ffmpegStatic from 'ffmpeg-static'
import {
  BRAND_CHARCOAL_HEX,
  REEL_HEIGHT,
  REEL_MAX_OUTPUT_BYTES,
  REEL_WIDTH,
  reelBandGeometry,
  reelBandHeight,
  type ReelBandGeometry,
} from './reel-geometry'

const execFileAsync = promisify(execFile)

/** A 70/30 reel is 10–30s (playbook §2.7 item 11). */
export const DEFAULT_DURATION_CAP_SECONDS = 30
export const DEFAULT_MIN_SECONDS = 10

/** One compose must finish well inside a Vercel Node function's 300s, alongside I/O. */
export const FFMPEG_TIMEOUT_MS = 120_000

/** ffmpeg wants `0xRRGGBB`; the palette is spelled once, in the geometry module. */
export const PILLARBOX_COLOR = `0x${BRAND_CHARCOAL_HEX.replace('#', '')}`

export const OUTPUT_FPS = 30

/**
 * Bitrate ceiling. At `-crf 21 -preset veryfast`, 30 s of high-motion 1080×1920 can run past the
 * `ai_videos` bucket's 50 MB server-side limit, where it fails as a vendor error rather than a
 * sentence anyone can act on. 8 Mbit/s puts a full-length reel near 30 MB; CRF still governs the
 * quiet passages, so a talking-head clip is not padded up to the ceiling.
 */
export const OUTPUT_MAX_BITRATE = '8M'
export const OUTPUT_BUFSIZE = '16M'

/** Pick a finite number or the default. `??` alone lets `NaN` straight through to ffmpeg. */
function finiteOr(value: number | undefined | null, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

/**
 * Resolved path to the bundled binary, or null when it is not actually on disk.
 *
 * `ffmpeg-static`'s own `index.js` only computes a path from `__dirname` and the platform table —
 * it never checks that the file exists — so a postinstall that was skipped (`--ignore-scripts`, a
 * cached `node_modules`, a blocked GitHub release download) yields a plausible string pointing at
 * nothing, and the first symptom is an `ENOENT` from `execFile` deep inside a compose. The
 * `existsSync` is what turns that into an honest "unavailable" at the top.
 */
export function ffmpegBinaryPath(): string | null {
  const candidate = (ffmpegStatic as unknown as string | null) ?? null
  if (!candidate) return null
  return existsSync(candidate) ? candidate : null
}

export interface FfmpegArgsParams {
  clipPath: string
  stillPath: string
  outPath: string
  /** Trim length in seconds; the output is capped here even if the clip is longer. */
  durationSeconds: number
  /** The band the STILL was painted with. Never re-derived here — see the module docblock. */
  bandHeight: number
  /** Source clip aspect (width / height), AFTER rotation. `< 1` selects the portrait path. */
  clipAspect?: number | null
  /** Ground for the pillarbox and the frame behind the clip. Defaults to house charcoal. */
  groundColor?: string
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
  const bandHeight = params.bandHeight
  const clipBandHeight = REEL_HEIGHT - bandHeight
  const portrait =
    typeof params.clipAspect === 'number' && Number.isFinite(params.clipAspect)
      && params.clipAspect > 0 && params.clipAspect < 1
  const geometry: ReelBandGeometry = { bandHeight, clipBandHeight, portrait }
  const ground = params.groundColor
    ? `0x${params.groundColor.replace('#', '')}`
    : PILLARBOX_COLOR

  const fit = portrait
    // Fit by height, then pillarbox to the band width on the ground colour.
    ? `scale=-2:${clipBandHeight},pad=${REEL_WIDTH}:${clipBandHeight}:(ow-iw)/2:0:color=${ground}`
    // Cover: upscale until both axes are covered, then centre-crop to the band exactly.
    : `scale=${REEL_WIDTH}:${clipBandHeight}:force_original_aspect_ratio=increase,crop=${REEL_WIDTH}:${clipBandHeight}`

  const filter = [
    `[0:v]${fit},setsar=1,fps=${OUTPUT_FPS},`
      + `pad=${REEL_WIDTH}:${REEL_HEIGHT}:0:${bandHeight}:color=${ground}[bg]`,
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
    // The ceiling that keeps a high-motion reel under the storage bucket's limit.
    '-maxrate', OUTPUT_MAX_BITRATE,
    '-bufsize', OUTPUT_BUFSIZE,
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
  /** DISPLAY width — the stored width and height are swapped for ±90/270 rotation side-data. */
  width: number | null
  height: number | null
  hasAudio: boolean
  /** The rotation the container asked for, in degrees, when it carries any. */
  rotationDegrees: number | null
  /** Codec token from `Video: h264` / `Video: hevc`. Null when the banner has no video stream. */
  videoCodec: string | null
  /**
   * The video's transfer from `yuv420p10le(tv, bt2020nc/bt2020/arib-std-b67)`: `arib-std-b67` (HLG,
   * an iPhone's HDR) or `smpte2084` (PQ) mean HDR. Null when the banner names none.
   */
  colorTransfer: string | null
  /** `tv` (limited) or `pc` (full) when the banner says; most phone video is `tv`. */
  colorRange: 'tv' | 'pc' | null
}

/**
 * Read a file's duration and DISPLAY dimensions.
 *
 * `ffmpeg-static` ships ffmpeg ONLY — there is no ffprobe in the package — so this parses the banner
 * ffmpeg writes to stderr when asked to open an input with no output. That invocation exits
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

/**
 * Pure parser for ffmpeg's `-i` banner. Exported so the shapes it tolerates are testable — including
 * the ones that carry NOTHING, which is the case that matters: `ENOENT`, a timeout, and a PNG handed
 * in as a clip all reach here as unparseable text, and all three must come back as nulls so the
 * caller refuses rather than proceeding on a guess.
 */
export function parseProbeOutput(stderr: string): ProbedMedia {
  const duration = /Duration:\s*(\d+):(\d{2}):(\d{2}(?:\.\d+)?)/.exec(stderr)
  const durationSeconds = duration
    ? Number(duration[1]) * 3600 + Number(duration[2]) * 60 + Number(duration[3])
    : null

  // The video stream line carries `, <w>x<h>` before any DAR/fps fields. A song's cover art is a
  // "Video" stream too, marked `(attached pic)`: it is a picture, never the file's video (ENG-831).
  const videoLine = stderr.split('\n').find((line) => /Stream #\d+:\d+.*: Video:/.test(line) && !/\(attached pic\)/.test(line)) ?? ''
  const codec = /: Video:\s*([A-Za-z0-9]+)/.exec(videoLine)
  // The pixel format's brackets: `yuv420p10le(tv, bt2020nc/bt2020/arib-std-b67, progressive)` names
  // range and matrix/primaries/transfer; the range is left out when unspecified; `(tv, bt709)` names
  // one for all; `(tv, progressive)` names only the range and scan order, never a colour.
  const color = /,\s*[a-z0-9_]+\((?:(?:tv|pc),\s*)?(?!(?:tv|pc|progressive|top|bottom|tt|bb|tb|bt)\b)([\w-]+)(?:\/([\w-]+)\/([\w-]+))?/.exec(videoLine)
  const range = /,\s*[a-z0-9_]+\((tv|pc)\b/.exec(videoLine)
  const size = /: Video:.*?,\s*(\d{2,5})x(\d{2,5})/.exec(videoLine)
  let width = size ? Number(size[1]) : null
  let height = size ? Number(size[2]) : null

  // `Side data: … Display Matrix: rotation of -90.00 degrees` — the phone-portrait case.
  const rotation = /rotation of\s*(-?\d+(?:\.\d+)?)\s*degrees/i.exec(stderr)
  const rotationDegrees = rotation ? Number(rotation[1]) : null
  if (rotationDegrees != null && width != null && height != null) {
    const normalised = ((Math.round(rotationDegrees) % 360) + 360) % 360
    if (normalised === 90 || normalised === 270) {
      const swap = width
      width = height
      height = swap
    }
  }

  return {
    durationSeconds: durationSeconds != null && Number.isFinite(durationSeconds) ? durationSeconds : null,
    width,
    height,
    hasAudio: /Stream #\d+:\d+[^\n]*: Audio:/.test(stderr),
    rotationDegrees,
    videoCodec: codec ? codec[1].toLowerCase() : null,
    colorTransfer: color ? (color[3] ?? color[1]).toLowerCase() : null,
    colorRange: range ? (range[1] as 'tv' | 'pc') : null,
  }
}

export interface ComposeParams {
  /** The source clip, already on disk. */
  clipPath: string
  /** The top-band still PNG, as bytes or a path. */
  still: Buffer | string
  outPath: string
  /** The band the still was painted with. */
  bandHeight: number
  durationCapSeconds?: number
  minSeconds?: number
  groundColor?: string
  /** Where to write a still handed in by value. Defaults to `outPath`'s directory. */
  workDir?: string
  /** Refuse an output larger than this. Defaults to the bucket-safe ceiling. */
  maxOutputBytes?: number
}

export interface ComposeResult {
  path: string
  durationSeconds: number
  width: typeof REEL_WIDTH
  height: typeof REEL_HEIGHT
  geometry: ReelBandGeometry
  fileSizeBytes: number
  /** True when the source clip carried an audio track that was kept. */
  hasAudio: boolean
  /** The container rotation the source declared, when any — recorded so framing can be audited. */
  sourceRotationDegrees: number | null
}

/** Thrown for every refusal that is the caller's to explain to a client in plain language. */
export class ComposeError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ComposeError'
  }
}

/**
 * Lift one frame out of the clip as a PNG, for the top band's background when no press still exists
 * (the playbook allows "the best frame of the clip, or a press photo of the subject").
 *
 * "Best" is not a judgement this makes: it seeks two seconds in — past the fade-in most reels open
 * with, before the first cut in most — and takes the frame there. A clip shorter than that yields no
 * frame and the caller falls back to the ground colour; that is a legitimate outcome, not a failure,
 * so this returns null rather than throwing.
 */
export async function extractClipFrame(clipPath: string, outPath: string, atSeconds = 2): Promise<Buffer | null> {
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

/**
 * Compose the reel. Returns the written file's MEASURED facts — never the intended ones: the
 * duration and dimensions come from probing the OUTPUT, so a filter graph that silently produced
 * something else cannot be reported as a success.
 */
export async function composeSeventyThirty(params: ComposeParams): Promise<ComposeResult> {
  const binary = ffmpegBinaryPath()
  if (!binary) {
    throw new ComposeError('Video composition is unavailable on this server (no ffmpeg binary).')
  }

  const workDir = params.workDir ?? dirname(params.outPath)
  let stillPath: string
  if (typeof params.still === 'string') {
    stillPath = params.still
  } else {
    stillPath = join(workDir, 'reel-still.png')
    await writeFile(stillPath, params.still)
  }

  const durationCap = Math.max(1, finiteOr(params.durationCapSeconds, DEFAULT_DURATION_CAP_SECONDS))
  const minSeconds = Math.max(0, finiteOr(params.minSeconds, DEFAULT_MIN_SECONDS))
  const maxOutputBytes = Math.max(1, finiteOr(params.maxOutputBytes, REEL_MAX_OUTPUT_BYTES))

  const source = await probeMedia(params.clipPath)
  // An unreadable probe is a REFUSAL, not a licence to proceed on defaults. Every failure mode of
  // `probeMedia` — a missing file, a timeout, a PNG handed in as a clip — arrives as all-nulls, and
  // treating "no duration" as "duration unknown, carry on" is what let a 3-second clip past a
  // 10-second floor.
  if (source.durationSeconds == null || source.width == null || source.height == null) {
    throw new ComposeError('Could not read the clip — it may not be a video file.')
  }
  if (source.durationSeconds < minSeconds) {
    throw new ComposeError(
      `That clip is ${source.durationSeconds.toFixed(1)}s — a reel needs at least ${minSeconds}s of footage.`,
    )
  }
  const durationSeconds = Math.min(source.durationSeconds, durationCap)
  const clipAspect = source.width / source.height

  const { args, geometry } = buildFfmpegArgs({
    clipPath: params.clipPath,
    stillPath,
    outPath: params.outPath,
    durationSeconds,
    bandHeight: params.bandHeight,
    clipAspect,
    groundColor: params.groundColor,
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
  if (info.size > maxOutputBytes) {
    throw new ComposeError(
      `The finished reel is ${Math.round(info.size / 1e6)} MB, over the `
        + `${Math.round(maxOutputBytes / 1e6)} MB limit — try a shorter clip.`,
    )
  }

  return {
    path: params.outPath,
    durationSeconds: written.durationSeconds ?? durationSeconds,
    width: REEL_WIDTH,
    height: REEL_HEIGHT,
    geometry,
    fileSizeBytes: info.size,
    hasAudio: written.hasAudio,
    sourceRotationDegrees: source.rotationDegrees,
  }
}

export { reelBandGeometry, reelBandHeight }
