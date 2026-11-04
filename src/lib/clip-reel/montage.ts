/**
 * ENG-1176 (A4) — a montage: 2 to 5 watched clips of ONE story cut into one reel (5 of the team's 16
 * example reels did this; Andre, 8 Oct).
 *
 * Every clip was already downloaded, watched, brand-fit checked and clean-copy checked in its own
 * background slot (ENG-1171 / ENG-1173); this step only joins their watched windows into one file,
 * which the reel maker then draws on like any single clip. The joined file is the reel's kept
 * source, so a reviewer's later headline or trim change never joins twice.
 *
 * Total length: at most 60 s, or the brand's reel style's own limit when it is shorter.
 */
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

import type { KeepClearBand, OwnLogoCorner } from './brand-reel-layout'
import { blurGroundSteps } from './blur-ground'
import { patchSteps, shiftBands, type ClutterPatch } from './clean-copy'
import { ffmpegBinaryPath } from './compose-seventy-thirty'
import type { ClutterItem } from './reel-watch'

const execFileAsync = promisify(execFile)

export { MONTAGE_MAX_CLIPS } from './reel-store'
export const MONTAGE_MAX_SECONDS = 60
/** A clip shorter than this in the montage is a flash, not footage: it is left out. */
export const MONTAGE_MIN_CLIP_SECONDS = 3
/** Every cut is resampled to this frame rate, and the joined file is encoded at it. */
const MONTAGE_FPS = 30
/** A cut is moved back to a sentence end only when that keeps most of the clip's share. */
const SENTENCE_SNAP_KEEP = 0.6

export interface MontageClip {
  path: string
  /** As probed, before any crop. */
  width: number
  height: number
  window: { startSeconds: number; endSeconds: number }
  /** ENG-1173 — clutter bands cropped off (fractions of the height). */
  crop: { top: number; bottom: number } | null
  /** ENG-1322 — clutter blurred where it sits (fractions of the frame, seconds of the source). */
  patches?: readonly ClutterPatch[]
  sentenceEnds: readonly number[]
  keepClear: readonly KeepClearBand[]
  ownLogoCorners: readonly OwnLogoCorner[]
}

export interface MontageCut {
  start: number
  end: number
}

/**
 * How long each clip runs, in order. Every clip keeps its whole window when they fit; otherwise the
 * time is shared fairly (a short clip keeps all of its window, the rest split what is left) and
 * each cut ends on a sentence end when one is close. PURE.
 */
export function planMontageCuts(clips: ReadonlyArray<Pick<MontageClip, 'window' | 'sentenceEnds'>>, totalSeconds: number): MontageCut[] {
  const lengths = clips.map((c) => Math.max(0, c.window.endSeconds - c.window.startSeconds))
  const share = new Array<number>(clips.length).fill(0)
  let left = totalSeconds
  let open = clips.length
  for (const index of lengths.map((_, i) => i).sort((a, b) => lengths[a] - lengths[b])) {
    const fair = left / open
    share[index] = Math.min(lengths[index], fair)
    left -= share[index]
    open -= 1
  }
  return clips.map((clip, i) => {
    const start = clip.window.startSeconds
    let end = start + share[i]
    if (share[i] < lengths[i] - 0.05) {
      const snap = clip.sentenceEnds.filter((t) => t > start + share[i] * SENTENCE_SNAP_KEEP && t <= end)
      if (snap.length > 0) end = Math.max(...snap)
    }
    return { start, end: Math.round(end * 100) / 100 }
  })
}

export interface MontageCanvas {
  width: number
  height: number
}

/** What a clip shows after its crop, as width / height. */
function keptAspect(clip: Pick<MontageClip, 'width' | 'height' | 'crop'>): number {
  const kept = clip.crop ? 1 - clip.crop.top - clip.crop.bottom : 1
  return clip.width / (clip.height * kept)
}

/** Portrait (1080×1920) unless most clips are landscape; a tie is portrait (Instagram Reels). PURE. */
export function montageCanvas(clips: ReadonlyArray<Pick<MontageClip, 'width' | 'height' | 'crop'>>): MontageCanvas {
  const landscape = clips.filter((c) => keptAspect(c) > 1).length
  return landscape > clips.length - landscape ? { width: 1920, height: 1080 } : { width: 1080, height: 1920 }
}

/**
 * How a clip sits on the canvas: a clip close to the canvas's shape FILLS it (a thin edge is
 * trimmed); any other is shown whole, centred on black. PURE.
 */
export function placeOnCanvas(clip: Pick<MontageClip, 'width' | 'height' | 'crop'>, canvas: MontageCanvas): { fill: boolean; scaledHeight: number; top: number } {
  const aspect = keptAspect(clip)
  const canvasAspect = canvas.width / canvas.height
  const fill = Math.abs(aspect / canvasAspect - 1) <= 0.2
  const keptHeight = clip.height * (clip.crop ? 1 - clip.crop.top - clip.crop.bottom : 1)
  const scale = fill ? Math.max(canvas.width / clip.width, canvas.height / keptHeight) : Math.min(canvas.width / clip.width, canvas.height / keptHeight)
  const scaledHeight = keptHeight * scale
  return { fill, scaledHeight, top: (canvas.height - scaledHeight) / 2 }
}

/**
 * The bands the layout keeps clear, from every clip, moved onto the canvas: a headline that avoids
 * every clip's faces and text avoids them all the way through. PURE.
 */
export function montageKeepClear(clips: ReadonlyArray<Pick<MontageClip, 'width' | 'height' | 'crop' | 'keepClear'>>, canvas: MontageCanvas): KeepClearBand[] {
  return clips.flatMap((clip) => {
    const place = placeOnCanvas(clip, canvas)
    const bands = clip.crop ? shiftBands(clip.keepClear, clip.crop) : clip.keepClear
    return bands.flatMap((band) => {
      const top = Math.max(0, (place.top + band.top * place.scaledHeight) / canvas.height)
      const bottom = Math.min(1, (place.top + band.bottom * place.scaledHeight) / canvas.height)
      return bottom > top ? [{ ...band, top, bottom }] : []
    })
  })
}

/**
 * ENG-1200 — every clip's clutter (other outlets' text and logos) on the montage: its band placed on
 * the canvas (a crop that took it off drops it) and its time moved onto the joined timeline, kept only
 * where it shows inside that clip's cut. For the cover clean-up. PURE.
 */
export function montageClutter(
  clips: ReadonlyArray<Pick<MontageClip, 'width' | 'height' | 'crop'> & { clutter: readonly ClutterItem[] }>,
  cuts: readonly MontageCut[],
  canvas: MontageCanvas,
): ClutterItem[] {
  let offset = 0
  return clips.flatMap((clip, i) => {
    const cut = cuts[i]
    const length = cut.end - cut.start
    const place = placeOnCanvas(clip, canvas)
    const bands = clip.crop ? shiftBands(clip.clutter, clip.crop) : clip.clutter
    const items = bands.flatMap((item) => {
      const from = Math.max(0, (item.from_seconds ?? cut.start) - cut.start)
      const to = Math.min(length, (item.to_seconds ?? cut.end) - cut.start)
      const top = Math.max(0, (place.top + item.top * place.scaledHeight) / canvas.height)
      const bottom = Math.min(1, (place.top + item.bottom * place.scaledHeight) / canvas.height)
      return to > from && bottom > top ? [{ ...item, top, bottom, from_seconds: offset + from, to_seconds: offset + to }] : []
    })
    offset += length
    return items
  })
}

/** The creators' own logo corners, from the clips that fill the canvas (a centred clip's are inside it). PURE. */
export function montageLogoCorners(clips: ReadonlyArray<Pick<MontageClip, 'width' | 'height' | 'crop' | 'ownLogoCorners'>>, canvas: MontageCanvas): OwnLogoCorner[] {
  return [...new Set(clips.filter((clip) => placeOnCanvas(clip, canvas).fill).flatMap((clip) => clip.ownLogoCorners))]
}

/** The ffmpeg graph: each window cropped, fitted to the canvas, at one frame rate and one sound format, then joined. PURE. */
export function montageFilter(clips: ReadonlyArray<Pick<MontageClip, 'width' | 'height' | 'crop' | 'patches'>>, canvas: MontageCanvas, cuts: readonly MontageCut[] = []): string {
  const { width: W, height: H } = canvas
  const parts = clips.map((clip, i) => {
    // ENG-1322 — blurred pieces first, on the cut's own clock (each input starts at its cut).
    const blurred = patchSteps(`[${i}:v]`, clip.patches ?? [], cuts[i]?.start ?? 0, `m${i}p`)
    const lead = blurred.steps.length ? `${blurred.steps.join(';')};${blurred.out}` : `[${i}:v]`
    const crop = clip.crop ? `crop=iw:trunc(ih*${(1 - clip.crop.top - clip.crop.bottom).toFixed(4)}/2)*2:0:trunc(ih*${clip.crop.top.toFixed(4)}/2)*2,` : ''
    const audio = `[${i}:a]aresample=48000,aformat=channel_layouts=stereo,asetpts=PTS-STARTPTS[a${i}]`
    if (!placeOnCanvas(clip, canvas).fill) {
      // ENG-1322 — a clip that would not fill the canvas sits whole on a blurred copy of itself (was black bars).
      const ground = blurGroundSteps(`[mc${i}]`, W, H, `mg${i}`, `[mo${i}]`)
      return [`${lead}${crop}null[mc${i}]`, ...ground, `[mo${i}]setsar=1,fps=${MONTAGE_FPS},format=yuv420p,setpts=PTS-STARTPTS[v${i}]`, audio].join(';')
    }
    const fit = `scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H}`
    return `${lead}${crop}${fit},setsar=1,fps=${MONTAGE_FPS},format=yuv420p,setpts=PTS-STARTPTS[v${i}];[${i}:a]aresample=48000,aformat=channel_layouts=stereo,asetpts=PTS-STARTPTS[a${i}]`
  })
  const inputs = clips.map((_, i) => `[v${i}][a${i}]`).join('')
  return `${parts.join(';')};${inputs}concat=n=${clips.length}:v=1:a=1[v][a]`
}

/** The ffmpeg arguments for {@link joinMontage}. Only each cut is read (input seeking). */
export function joinMontageArgs(clips: readonly MontageClip[], cuts: readonly MontageCut[], canvas: MontageCanvas, outPath: string): string[] {
  const inputs = clips.flatMap((clip, i) => ['-ss', cuts[i].start.toFixed(3), '-t', (cuts[i].end - cuts[i].start).toFixed(3), '-i', clip.path])
  return [
    '-hide_banner', '-nostdin', '-y',
    ...inputs,
    '-filter_complex', montageFilter(clips, canvas, cuts),
    '-map', '[v]', '-map', '[a]',
    // Said out loud: the concat filter drops the frame rate on ffmpeg 7 (Linux ffmpeg-static, i.e. production), which then encodes at its 25 fps default (ENG-1861).
    '-r', String(MONTAGE_FPS),
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-maxrate', '8M', '-bufsize', '16M', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', outPath,
  ]
}

/** Join the clips' cuts into one file on the canvas. */
export async function joinMontage(clips: readonly MontageClip[], cuts: readonly MontageCut[], canvas: MontageCanvas, outPath: string, timeoutMs: number): Promise<void> {
  const binary = ffmpegBinaryPath()
  if (!binary) throw new Error('ffmpeg is not available')
  await execFileAsync(binary, joinMontageArgs(clips, cuts, canvas, outPath), { timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024 })
}
