/**
 * ENG-2214 — read a clip's length, display size and streams from ffmpeg's `-i` banner.
 *
 * Kept apart from `compose-seventy-thirty.ts` because that module imports `ffmpeg-static`, and the
 * ad caption route (`/api/internal/ad-captions`) leaves that package out of its bundle (ENG-2032).
 * Loading it there failed every caption burn on production (19 Nov). This file imports only Node
 * built-ins: the caller hands in the binary.
 *
 * ffmpeg ships without ffprobe, so the banner it writes to stderr when asked to open an input with
 * no output is parsed instead. That call exits non-zero by design ("At least one output file must
 * be specified"), so a throw is the normal path and its stderr is the payload.
 */
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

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
  /** The primaries and matrix the banner names (`bt2020`, `bt709`, `unknown`…), when it names them. */
  colorPrimaries: string | null
  colorMatrix: string | null
  /** Frames per second from `, 24 fps,` (or `24 tbr` when no fps is printed); null when neither (ENG-844). */
  frameRate: number | null
}

/** Probe `path` with the ffmpeg at `binary`. Every field is null when the banner names none. */
export async function probeMediaWith(binary: string, path: string, timeoutMs = 30_000): Promise<ProbedMedia> {
  let stderr = ''
  try {
    const result = await execFileAsync(binary, ['-hide_banner', '-nostdin', '-i', path], {
      timeout: timeoutMs,
      // As compose-seventy-thirty's exec: ffmpeg stuck on a stalled input can ignore SIGTERM.
      killSignal: 'SIGKILL',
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
  const rate = /,\s*(\d+(?:\.\d+)?)\s*fps\b/.exec(videoLine) ?? /,\s*(\d+(?:\.\d+)?)\s*tbr\b/.exec(videoLine)
  const frameRate = rate && Number(rate[1]) > 0 && Number(rate[1]) <= 240 ? Number(rate[1]) : null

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
    colorPrimaries: color ? (color[2] ?? color[1]).toLowerCase() : null,
    colorMatrix: color ? color[1].toLowerCase() : null,
    frameRate,
  }
}
