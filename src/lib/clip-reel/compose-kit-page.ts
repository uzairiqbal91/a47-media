/**
 * ENG-1267 (V3) — put footage into a kit page (`render-kit-page.ts`): one or more clips, each cropped
 * to its clutter-free area at the media box's shape, joined, laid on a black canvas at the box, the
 * A47-style still in its box, the page PNG on top, then subtitles in the lower part of the media box.
 * Photo and text pages become a still image.
 *
 * New functions on purpose (devil review, 13 Oct): the morning reel compositor and its crop rules
 * (ENG-1173 bands) are untouched. Same binary, frame rate, codec settings and size cap as reels.
 */
import { execFile } from 'node:child_process'
import { stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'

import sharp from 'sharp'

import { blurGroundSteps } from './blur-ground'
import { BITRATE_CEILING, LONG_WINDOW_SECONDS } from './compose-brand-reel'
import { piecewiseExpression } from '@/lib/video-reframe/reframe-shape'

import { ComposeError, FFMPEG_TIMEOUT_MS, OUTPUT_FPS, ffmpegBinaryPath, redactUrls } from './compose-seventy-thirty'
import type { ReelBrandColors } from './render-brand-reel-overlay'
import type { PixelBox } from './render-kit-page'
import { REEL_MAX_OUTPUT_BYTES } from './reel-geometry'
import { buildSubtitleTrack, type SpokenWord } from './reel-subtitles'
import type { RecipeColour, ReelStyleRecipe } from './reel-style-recipe'
import type { VideoKit } from './video-kit'
import { trailerCutTimes, trailerSoundSteps } from './trailer-sound'

const execFileAsync = promisify(execFile)
/** As reels: the sound fades over the last quarter second, so a cut never ends on a click. */
const AUDIO_FADE_SECONDS = 0.25

/** A rectangle of the SOURCE frame, in its pixels. */
export interface SourceRect { x: number; y: number; width: number; height: number }

/**
 * The crop for a box: the largest rectangle of the box's shape inside the clean area (the part with
 * no burned-in captions, logos, score bugs or timing towers), centred on the focus point and kept
 * inside the clean area; `zoom` < 1 tightens it. Even sizes, as the encoder needs. PURE.
 */
export function cropForBox(clean: SourceRect, focus: { x: number; y: number }, box: { width: number; height: number }, zoom = 1): SourceRect {
  const aspect = box.width / box.height
  const z = Math.min(1, Math.max(0.3, zoom))
  const width = Math.min(clean.width, clean.height * aspect) * z
  const height = width / aspect
  const x = Math.min(Math.max(focus.x - width / 2, clean.x), clean.x + clean.width - width)
  const y = Math.min(Math.max(focus.y - height / 2, clean.y), clean.y + clean.height - height)
  const size = (v: number) => Math.max(2, Math.floor(v / 2) * 2)
  const w = size(width)
  const h = size(height)
  // Positions round down to even and are pulled back inside the clean area after rounding.
  // Even positions never below the clean area's edge (ffmpeg rounds an odd x/y DOWN on yuv420, into the excluded part).
  const evenUp = (v: number) => Math.ceil(v / 2) * 2
  const px = Math.max(evenUp(clean.x), Math.min(Math.floor(x / 2) * 2, Math.floor((clean.x + clean.width - w) / 2) * 2))
  const py = Math.max(evenUp(clean.y), Math.min(Math.floor(y / 2) * 2, Math.floor((clean.y + clean.height - h) / 2) * 2))
  return { x: Math.max(0, px), y: Math.max(0, py), width: w, height: h }
}

export interface KitClipSegment {
  path: string
  startSeconds: number
  endSeconds: number
  crop: SourceRect
  hasAudio: boolean
  /**
   * ENG-1322 — 'fill' (the default): the crop fills the box. 'blur': the crop is shown whole, fitted
   * inside the box, over a blurred, zoomed copy of itself (Andre, 15 Oct: never cut what matters).
   */
  fit?: 'fill' | 'blur'
  /** ENG-1322 — clutter blurred where it is, in source pixels. */
  patches?: SourceRect[]
  /**
   * Rows (source pixels) where the clip shows its own words: our subtitles stay off them (Andre, 15 Oct).
   * ENG-1338 — with `from`/`to` (the clip's seconds), only while they show; none: all the time.
   */
  textBands?: ClipTextBand[]
  /**
   * ENG-1337 — the part of the box (box pixels, from its top left) the picture goes in, the rest a
   * blurred copy of it: a clip showing its own subtitles is kept clear of the page's dark fade.
   * Absent: the whole box.
   */
  inner?: PixelBox
  /** ENG-1852 — drawn in black and white (the page's media box asks for it). */
  mono?: boolean
  /**
   * ENG-1853 — the crop's top-left moving with the subject: keys in seconds from the segment's start
   * and source pixels; the crop keeps its size. Two or more keys; used only when the crop fills the box.
   */
  follow?: Array<{ t: number; x: number; y: number }>
}

/** A row of a clip's own words, and (ENG-1338) the seconds it shows for when known. */
export type ClipTextBand = { top: number; bottom: number; from?: number | null; to?: number | null }

/** How much of what matters a crop may lose at an edge before the whole picture is shown instead. */
const CONTENT_SLACK = 0.03

/** Does the crop hold the content, give or take a sliver at its edges? PURE. */
export function holdsContent(crop: SourceRect, content: SourceRect): boolean {
  const sx = content.width * CONTENT_SLACK
  const sy = content.height * CONTENT_SLACK
  return crop.x <= content.x + sx && crop.y <= content.y + sy
    && crop.x + crop.width >= content.x + content.width - sx && crop.y + crop.height >= content.y + content.height - sy
}

/** An even-sided rectangle on even pixels inside it (what the encoder needs). PURE. */
function evenRect(r: SourceRect): SourceRect {
  const x = Math.ceil(r.x / 2) * 2
  const y = Math.ceil(r.y / 2) * 2
  return { x, y, width: Math.max(2, Math.floor((r.x + r.width - x) / 2) * 2), height: Math.max(2, Math.floor((r.y + r.height - y) / 2) * 2) }
}

/**
 * ENG-1322 (Andre, 15 Oct) — how a clip goes into its box: the box-shaped crop when it holds
 * everything that matters; otherwise the whole clean area, fitted, over a blurred copy of itself.
 * Clutter inside what matters is blurred where it is. A clip with no content known fills, as before. PURE.
 */
export function framingForBox(
  clip: { clean: SourceRect; focus: { x: number; y: number }; content?: SourceRect; patches?: readonly SourceRect[] },
  box: { width: number; height: number },
): Pick<KitClipSegment, 'crop' | 'fit' | 'patches'> {
  const patches = (clip.patches ?? []).map(evenRect).filter((r) => r.width >= 2 && r.height >= 2)
  const withPatches = patches.length ? { patches } : {}
  const crop = cropForBox(clip.clean, clip.focus, box)
  if (!clip.content || holdsContent(crop, clip.content)) return { crop, fit: 'fill', ...withPatches }
  // Centred on what matters rather than on the subject, the crop may still hold all of it.
  const c = clip.content
  const centred = cropForBox(clip.clean, { x: c.x + c.width / 2, y: c.y + c.height / 2 }, box)
  if (holdsContent(centred, c)) return { crop: centred, fit: 'fill', ...withPatches }
  return { crop: evenRect(clip.clean), fit: 'blur', ...withPatches }
}

/**
 * One clip's picture filter, from its input to `[v<i>]`: blurred patches, then the crop, then either
 * filling the box or fitted over a blurred copy of itself. PURE.
 */
export function segmentVideoFilter(s: Pick<KitClipSegment, 'crop' | 'fit' | 'patches' | 'inner' | 'mono' | 'follow'>, i: number, box: { width: number; height: number }): string[] {
  const steps: string[] = []
  let from = `[${i}:v]`
  for (const [k, p] of (s.patches ?? []).entries()) {
    // A soft patch: that rectangle blurred and laid back where it was.
    const blur = Math.max(4, Math.round(Math.min(p.width, p.height) / 4))
    steps.push(`${from}split[s${i}p${k}a][s${i}p${k}b]`)
    steps.push(`[s${i}p${k}b]crop=${p.width}:${p.height}:${p.x}:${p.y},gblur=sigma=${blur}[s${i}p${k}c]`)
    steps.push(`[s${i}p${k}a][s${i}p${k}c]overlay=${p.x}:${p.y}[s${i}p${k}]`)
    from = `[s${i}p${k}]`
  }
  const c = s.crop
  const tail = `${s.mono ? 'hue=s=0,' : ''}setsar=1,fps=${OUTPUT_FPS},format=yuv420p,setpts=PTS-STARTPTS[v${i}]`
  if (s.fit !== 'blur' && !s.inner) {
    // ENG-1853 — a crop that follows the subject glides between its keys (commas escaped for the graph).
    // An axis the subject does not move along stays a plain number.
    const axis = (key: 'x' | 'y') => {
      const keys = (s.follow ?? []).map((k) => ({ t: k.t, v: k[key] }))
      return keys.length > 1 && keys.some((k) => k.v !== keys[0].v) ? piecewiseExpression(keys).replace(/,/g, '\\,') : String(c[key])
    }
    const x = axis('x')
    const y = axis('y')
    steps.push(`${from}crop=${c.width}:${c.height}:${x}:${y},scale=${box.width}:${box.height}:flags=lanczos,${tail}`)
    return steps
  }
  // The ground: the same picture filling the box, blurred and dimmed a little, then the picture whole on
  // top (in its part of the box, filling it when the crop has that part's shape).
  steps.push(`${from}crop=${c.width}:${c.height}:${c.x}:${c.y},setsar=1[s${i}c]`)
  steps.push(...blurGroundSteps(`[s${i}c]`, box.width, box.height, `s${i}`, `[s${i}o]`, s.inner ? { ...s.inner, fill: s.fit !== 'blur' } : undefined))
  steps.push(`[s${i}o]${tail}`)
  return steps
}

export interface KitVideoArgsParams {
  canvas: { width: number; height: number }
  mediaBox: PixelBox
  segments: KitClipSegment[]
  pagePath: string
  still?: { path: string; box: PixelBox } | null
  subtitles?: { listPath: string; y: number } | null
  /**
   * ENG-1835 — a trailer: its sound, already mixed by `buildTrailerSoundArgs` (speech, bed, effects, at
   * −14 LUFS), and its "Watch the full episode" card, which plays after the cuts for `seconds`.
   */
  trailer?: { soundPath: string; endCard: { path: string; seconds: number } | null } | null
  outPath: string
}

/**
 * The segments' own sound, joined, as `[ma]`: each clip's track (or silence for a silent clip) at
 * 44.1 kHz stereo. Inputs it needs are appended from `next`; returns the next free input. PURE.
 */
function joinedSpeechSteps(segments: readonly KitClipSegment[], inputs: string[], steps: string[], next: number, video: boolean): number {
  segments.forEach((s, i) => {
    if (s.hasAudio) {
      steps.push(`[${i}:a]aresample=44100,aformat=sample_rates=44100:channel_layouts=stereo,asetpts=PTS-STARTPTS[a${i}]`)
    } else {
      // A silent clip still needs a sound track for the join.
      inputs.push('-f', 'lavfi', '-t', (s.endSeconds - s.startSeconds).toFixed(3), '-i', 'anullsrc=r=44100:cl=stereo')
      steps.push(`[${next}:a]aformat=sample_rates=44100:channel_layouts=stereo[a${i}]`)
      next += 1
    }
  })
  const pads = segments.map((_, i) => (video ? `[v${i}][a${i}]` : `[a${i}]`)).join('')
  steps.push(`${pads}concat=n=${segments.length}:v=${video ? 1 : 0}:a=1${video ? '[mv]' : ''}[ma]`)
  return next
}

/**
 * ENG-1835 — a trailer's cuts at whole output frames, so its picture pass (each cut trimmed to its length)
 * and its sound pass (each cut read for its length) agree to the sample at every cut. PURE.
 */
export function trailerFrameSegments<T extends Pick<KitClipSegment, 'startSeconds' | 'endSeconds'>>(segments: readonly T[]): T[] {
  return segments.map((s) => ({ ...s, endSeconds: s.startSeconds + Math.max(1, Math.round((s.endSeconds - s.startSeconds) * OUTPUT_FPS)) / OUTPUT_FPS }))
}

/**
 * ENG-1835 (staging fix) — a trailer's sound, made in a pass of its own: the clips' speech joined, the
 * bed ducked under it, the effects on the cuts and the card, the whole at −14 LUFS, written as a WAV.
 * Kept out of the picture's pass because loudnorm reads ~3 s ahead: in one graph ffmpeg decodes that far
 * ahead in every 1080p clip to feed it, and a 6-cut trailer peaked ~1 GB higher (2.3 GB, measured) and
 * was killed on the 3 GB worker. Here only sound is decoded. PURE.
 */
export function buildTrailerSoundArgs(params: {
  segments: KitClipSegment[]
  musicPath: string | null
  endCardSeconds: number
  outPath: string
}): string[] {
  const { segments } = params
  if (!segments.length) throw new ComposeError('A trailer needs at least one clip.')
  const total = segmentsSeconds(segments)
  const length = total + Math.max(0, params.endCardSeconds)
  const inputs: string[] = []
  const steps: string[] = []
  segments.forEach((s) => {
    inputs.push('-vn', '-ss', s.startSeconds.toFixed(3), '-t', (s.endSeconds - s.startSeconds).toFixed(3), '-i', s.path)
  })
  let next = joinedSpeechSteps(segments, inputs, steps, segments.length, false)
  let musicInput: number | null = null
  if (params.musicPath) {
    // Never looped (review: a 30 s bed restarting mid-trailer): the bed is asked for at the trailer's length.
    inputs.push('-i', params.musicPath)
    musicInput = next
    next += 1
  }
  steps.push(`[ma]afade=t=out:st=${Math.max(0, total - AUDIO_FADE_SECONDS).toFixed(3)}:d=${AUDIO_FADE_SECONDS}[tspeech]`)
  steps.push(...trailerSoundSteps({
    speech: '[tspeech]',
    out: '[a]',
    speechSeconds: total,
    totalSeconds: length,
    cuts: trailerCutTimes(segments.map((s) => s.endSeconds - s.startSeconds)),
    musicInput,
    endCard: params.endCardSeconds > 0,
  }))
  return [
    '-hide_banner', '-nostdin', '-y',
    ...inputs,
    '-filter_complex', steps.join(';'),
    '-map', '[a]',
    '-t', length.toFixed(3),
    '-c:a', 'pcm_s16le', '-ar', '44100', '-ac', '2',
    params.outPath,
  ]
}

/** Total seconds of the joined segments. PURE. */
export function segmentsSeconds(segments: readonly KitClipSegment[]): number {
  return segments.reduce((sum, s) => sum + Math.max(0, s.endSeconds - s.startSeconds), 0)
}

/** The full ffmpeg argv for a video page or a reel. PURE — no filesystem, no process. */
export function buildKitVideoArgs(params: KitVideoArgsParams): string[] {
  const { canvas, mediaBox: box, segments } = params
  if (!segments.length) throw new ComposeError('A video page needs at least one clip.')
  const bad = segments.findIndex((s) => !(s.endSeconds - s.startSeconds > 0.2))
  if (bad >= 0) throw new ComposeError(`Clip ${bad + 1} has no length (it ends before it starts).`)
  const total = segmentsSeconds(segments)
  const inputs: string[] = []
  const steps: string[] = []
  segments.forEach((s, i) => {
    inputs.push('-ss', s.startSeconds.toFixed(3), '-t', (s.endSeconds - s.startSeconds).toFixed(3), '-i', s.path)
    steps.push(...segmentVideoFilter(s, i, box))
  })
  const trailer = params.trailer ?? null
  let next = segments.length
  if (trailer) {
    // ENG-1835 — the trailer's sound was made in its own pass; the clips give only their picture here,
    // each held to exactly its length (review: fps=30 lets a cut run up to a source frame long, and with
    // no sound in this join to realign on, ~200 ms of drift built up over 8 cuts).
    segments.forEach((s, i) => {
      steps.push(`[v${i}]tpad=stop_mode=clone:stop_duration=0.2,trim=duration=${(s.endSeconds - s.startSeconds).toFixed(3)},setpts=PTS-STARTPTS[w${i}]`)
    })
    steps.push(`${segments.map((_, i) => `[w${i}]`).join('')}concat=n=${segments.length}:v=1:a=0[mv]`)
  } else {
    next = joinedSpeechSteps(segments, inputs, steps, next, true)
  }
  steps.push(`color=c=black:s=${canvas.width}x${canvas.height}:r=${OUTPUT_FPS}:d=${total.toFixed(3)}[bg]`)
  steps.push(`[bg][mv]overlay=${box.x}:${box.y}:eof_action=pass:format=auto[b0]`)
  let layer = 'b0'
  if (params.still) {
    inputs.push('-loop', '1', '-i', params.still.path)
    steps.push(`[${layer}][${next}:v]overlay=${params.still.box.x}:${params.still.box.y}:eof_action=repeat:format=auto:shortest=1[b1]`)
    layer = 'b1'
    next += 1
  }
  inputs.push('-loop', '1', '-i', params.pagePath)
  steps.push(`[${layer}][${next}:v]overlay=0:0:eof_action=repeat:format=auto:shortest=1[paged]`)
  layer = 'paged'
  next += 1
  if (params.subtitles) {
    inputs.push('-f', 'concat', '-safe', '0', '-i', params.subtitles.listPath)
    steps.push(`[${next}:v]format=rgba,setpts=PTS-STARTPTS[subs]`)
    steps.push(`[${layer}][subs]overlay=0:${Math.round(params.subtitles.y)}:eof_action=pass:format=auto[subbed]`)
    layer = 'subbed'
    next += 1
  }
  const card = trailer?.endCard ?? null
  const fadeAt = Math.max(0, total - AUDIO_FADE_SECONDS)
  let length = total
  if (card) {
    // ENG-1835 — the end card plays after the cuts, full canvas.
    inputs.push('-loop', '1', '-t', card.seconds.toFixed(3), '-i', card.path)
    steps.push(`[${layer}]format=yuv420p,setsar=1[vmain]`)
    steps.push(`[${next}:v]scale=${canvas.width}:${canvas.height}:force_original_aspect_ratio=increase,crop=${canvas.width}:${canvas.height},setsar=1,fps=${OUTPUT_FPS},format=yuv420p,trim=duration=${card.seconds.toFixed(3)},setpts=PTS-STARTPTS[tcard]`)
    steps.push('[vmain][tcard]concat=n=2:v=1:a=0[v]')
    next += 1
    length = total + card.seconds
  } else {
    steps.push(`[${layer}]format=yuv420p,setsar=1[v]`)
  }
  if (trailer) {
    inputs.push('-i', trailer.soundPath)
    steps.push(`[${next}:a]aresample=44100,apad=whole_dur=${length.toFixed(3)},atrim=duration=${length.toFixed(3)}[a]`)
    next += 1
  } else {
    steps.push(`[ma]afade=t=out:st=${fadeAt.toFixed(3)}:d=${AUDIO_FADE_SECONDS}[a]`)
  }
  const ceiling = length > LONG_WINDOW_SECONDS ? BITRATE_CEILING.long : BITRATE_CEILING.normal
  return [
    '-hide_banner', '-nostdin', '-y',
    ...inputs,
    '-filter_complex', steps.join(';'),
    '-map', '[v]', '-map', '[a]',
    '-t', length.toFixed(3),
    '-r', String(OUTPUT_FPS),
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21',
    '-maxrate', ceiling.max, '-bufsize', ceiling.buf,
    '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '128k', '-ar', '44100',
    '-movflags', '+faststart',
    params.outPath,
  ]
}

/** The kit's subtitles in the reel subtitle drawer's terms (colours as brand roles). PURE. */
export function kitSubtitleRecipe(subs: VideoKit['subtitles']): ReelStyleRecipe['subtitles'] {
  const role = (c: string, fallback: RecipeColour): RecipeColour => (['accent', 'ground', 'ink', 'white', 'black'] as string[]).includes(c) ? c as RecipeColour : fallback
  return { show: subs.show, style: subs.style, box: subs.box, highlight: role(subs.highlight, 'accent'), case: subs.case }
}

/**
 * Where a clip's own words (a name banner, a lower third) land on the canvas: through its crop, filling
 * the box or fitted in its middle on the blurred copy. PURE.
 */
export function textBandsOnCanvas(s: Pick<KitClipSegment, 'crop' | 'fit' | 'textBands' | 'inner'>, mediaBox: PixelBox): ClipTextBand[] {
  const c = s.crop
  // The picture's own part of the box (ENG-1337), on the canvas.
  const area = s.inner ? { y: mediaBox.y + s.inner.y, width: s.inner.width, height: s.inner.height } : mediaBox
  const scale = s.fit === 'blur' ? Math.min(area.width / c.width, area.height / c.height) : area.height / c.height
  const top = area.y + (s.fit === 'blur' ? (area.height - c.height * scale) / 2 : 0)
  // Only what the picture shows: a row the crop left out is nowhere on the page.
  const bottom = top + c.height * scale
  return (s.textBands ?? [])
    .map((b) => ({ ...b, top: Math.max(top, top + (b.top - c.y) * scale), bottom: Math.min(bottom, top + (b.bottom - c.y) * scale) }))
    .filter((b) => b.bottom > b.top)
}

/**
 * ENG-1338 — every clip's own words on the canvas, a timed one moved onto the joined video's clock
 * (and kept inside its own clip's stretch of it). PURE.
 */
export function clipBandsOnTimeline(segments: readonly KitClipSegment[], mediaBox: PixelBox): ClipTextBand[] {
  let offset = 0
  return segments.flatMap((s) => {
    const at = offset
    const length = s.endSeconds - s.startSeconds
    offset += length
    return textBandsOnCanvas(s, mediaBox).map((b) => (b.from == null && b.to == null ? { top: b.top, bottom: b.bottom } : {
      top: b.top,
      bottom: b.bottom,
      from: Math.max(at, b.from == null ? at : at + b.from - s.startSeconds),
      to: Math.min(at + length, b.to == null ? at + length : at + b.to - s.startSeconds),
    })).filter((b) => b.from == null || b.to! > b.from)
  })
}

/**
 * What subtitles must stay clear of: everything above and below the media box (so they sit on the
 * footage), the page's own words, and the clip's own (a name banner: Andre, 15 Oct). The reel subtitle band search also keeps them inside the safe
 * zone (clear of Instagram's caption and buttons). PURE.
 */
export function kitSubtitleAvoid(
  mediaBox: PixelBox,
  canvasHeight: number,
  textBoxes: readonly PixelBox[],
  clipBands: ReadonlyArray<{ top: number; bottom: number }> = [],
  /**
   * ENG-1852 — a template's learned subtitle spot (canvas pixels). The band search climbs from the
   * bottom of the safe area, so closing everything below the spot's foot lands the words on it.
   */
  preferBottom?: number,
): { boxes: PixelBox[]; bands: Array<{ top: number; bottom: number }> } {
  const bands: Array<{ top: number; bottom: number }> = [...clipBands]
  if (preferBottom !== undefined && preferBottom < canvasHeight) bands.push({ top: Math.round(preferBottom), bottom: canvasHeight })
  if (mediaBox.y > 0) bands.push({ top: 0, bottom: mediaBox.y })
  if (mediaBox.y + mediaBox.height < canvasHeight) bands.push({ top: mediaBox.y + mediaBox.height, bottom: canvasHeight })
  return { boxes: [...textBoxes], bands }
}

/**
 * The subtitle track for what is said in the joined clips (word times from the joined start): the reel
 * subtitle builder (cues, one-at-a-time drawing, ffconcat track) with the kit's on/off, style, box,
 * highlight role and case, at the kit's own size and words per cue (ENG-1280). Null when there is
 * nothing to say, subtitles are off, or no clear band exists.
 */
/** How far below the example's words a cue band may reach (its padding). */
const SUBTITLE_SPOT_SLACK_PX = 24

export async function kitSubtitleTrack(params: {
  words: readonly SpokenWord[]
  sentenceEnds?: readonly number[]
  subtitles: VideoKit['subtitles']
  colours: ReelBrandColors
  mediaBox: PixelBox
  canvasHeight: number
  textBoxes: readonly PixelBox[]
  /** The clips' own words on the canvas (`clipBandsOnTimeline`): timed ones only while they show. */
  clipBands?: readonly ClipTextBand[]
  durationSeconds: number
  workDir: string
}): Promise<{ listPath: string; y: number } | null> {
  if (!params.subtitles.show || !params.words.length) return null
  // A learned spot, with room for a cue's padding below the words the example showed.
  const spot = params.subtitles.position
  const preferBottom = spot ? (spot.y + spot.height) * params.canvasHeight + SUBTITLE_SPOT_SLACK_PX : undefined
  const build = (clipBands: readonly ClipTextBand[], prefer: number | undefined = preferBottom) => buildSubtitleTrack({
    words: params.words,
    sentenceEnds: params.sentenceEnds,
    recipe: kitSubtitleRecipe(params.subtitles),
    colors: params.colours,
    avoid: {
      ...kitSubtitleAvoid(params.mediaBox, params.canvasHeight, params.textBoxes, clipBands.filter((b) => b.from == null && b.to == null), prefer),
      // ENG-1338 — words shown for a while (a headline card): ours move off them only while they show.
      timed: clipBands.flatMap((b) => (b.from == null && b.to == null ? [] : [{ top: b.top, bottom: b.bottom, from: b.from ?? 0, to: b.to ?? Number.POSITIVE_INFINITY }])),
    },
    durationSeconds: params.durationSeconds,
    workDir: params.workDir,
    // ENG-1280 — the style's own size and words per cue (canvas px; every canvas is 1080 wide like the reel frame).
    metrics: { fontPx: params.subtitles.sizePx, maxCueWords: params.subtitles.wordsPerCue },
  })
  let track = await build(params.clipBands ?? [])
  // The learned spot is taken (a clip's own banner sits there): placed as before rather than lost.
  if (!track.listPath && preferBottom !== undefined) track = await build(params.clipBands ?? [], undefined)
  // ENG-1338 review — the clip's own words left no band for ours (a full-frame text card): ours are
  // placed as before rather than lost, still clear of the page's words.
  if (!track.listPath && params.clipBands?.length) track = await build([], undefined)
  return track.listPath ? { listPath: track.listPath, y: track.y } : null
}

export interface ComposeKitVideoParams {
  canvas: { width: number; height: number }
  pagePng: Buffer
  mediaBox: PixelBox
  segments: KitClipSegment[]
  /** The still picture and its box (A47 News reel top photo), any size: it is cropped to fill the box. */
  still?: { image: Buffer; box: PixelBox; focus?: { x: number; y: number } } | null
  subtitles?: { words: readonly SpokenWord[]; sentenceEnds?: readonly number[]; kit: VideoKit['subtitles']; colours: ReelBrandColors } | null
  /** The page's word boxes (`renderKitPage().textBoxes`): subtitles never cover them. */
  textBoxes?: readonly PixelBox[]
  /** ENG-1835 — a trailer: its music bed (or none), its end card and how long the card plays. */
  trailer?: { music: Buffer | null; endCardPng: Buffer | null; endCardSeconds: number } | null
  outPath: string
  workDir: string
  timeoutMs?: number
}

/** Fill a box with a picture, cropped around its focus (fractions of the picture), as a PNG. */
export async function fillBox(image: Buffer, box: { width: number; height: number }, focus = { x: 0.5, y: 0.45 }): Promise<Buffer> {
  // Rotate by EXIF FIRST and measure the upright picture (metadata() reports the stored, unrotated size).
  const upright = await sharp(image).rotate().toBuffer({ resolveWithObject: true })
  const w = upright.info.width
  const h = upright.info.height
  const crop = cropForBox({ x: 0, y: 0, width: w, height: h }, { x: focus.x * w, y: focus.y * h }, box)
  return sharp(upright.data).extract({ left: crop.x, top: crop.y, width: Math.min(crop.width, w - crop.x), height: Math.min(crop.height, h - crop.y) }).resize(box.width, box.height).png().toBuffer()
}

/** The last lines of ffmpeg's output that are not progress (`frame= … speed=`), links redacted. */
export function ffmpegReason(stderr: string): string {
  return redactUrls(stderr.split(/[\r\n]+/).map((line) => line.trim()).filter((line) => line && !/^frame=|^size=/.test(line)).slice(-3).join(' '))
}

type ExecError = Error & { killed?: boolean; code?: unknown; stderr?: string }

/**
 * ENG-1344 — why a cut failed, in words a person can use. A cut stopped by its limit says it
 * "timed out" (prepare-reel retries a render once on exactly that); a stderr flood also sets
 * `killed`, so only a kill that is not the buffer limit counts as the clock.
 */
export function composeFailureMessage(error: ExecError, timeoutMs: number): string {
  if (error.killed && error.code !== 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') return `The video timed out after ${Math.round(timeoutMs / 1000)} s and was stopped.`
  return `The video could not be made: ${ffmpegReason(error.stderr ?? '') || error.message}`
}

/** Make a video page or reel. Throws ComposeError when ffmpeg fails or the file is over the size cap. */
export async function composeKitVideo(params: ComposeKitVideoParams): Promise<{ seconds: number; bytes: number }> {
  const ffmpeg = ffmpegBinaryPath()
  if (!ffmpeg) throw new ComposeError('ffmpeg is not available on this server.')
  const pagePath = join(params.workDir, 'kit-page.png')
  await writeFile(pagePath, params.pagePng)
  let still: KitVideoArgsParams['still'] = null
  if (params.still) {
    const stillPath = join(params.workDir, 'kit-still.png')
    await writeFile(stillPath, await fillBox(params.still.image, params.still.box, params.still.focus))
    still = { path: stillPath, box: params.still.box }
  }
  // A trailer's cuts at whole frames, for both of its passes (and its subtitles' clock).
  const segments = params.trailer ? trailerFrameSegments(params.segments) : params.segments
  const seconds = segmentsSeconds(segments)
  const subtitles = params.subtitles
    ? await kitSubtitleTrack({ words: params.subtitles.words, sentenceEnds: params.subtitles.sentenceEnds, subtitles: params.subtitles.kit, colours: params.subtitles.colours, mediaBox: params.mediaBox, canvasHeight: params.canvas.height, textBoxes: params.textBoxes ?? [], clipBands: clipBandsOnTimeline(segments, params.mediaBox), durationSeconds: seconds, workDir: params.workDir })
    : null
  const timeout = params.timeoutMs ?? FFMPEG_TIMEOUT_MS
  const startedAt = Date.now()
  const leftOf = () => timeout - (Date.now() - startedAt)
  const exec = (args: string[], limit: number) => execFileAsync(ffmpeg, args, { timeout: limit, killSignal: 'SIGKILL', maxBuffer: 16 * 1024 * 1024 })
  let trailer: KitVideoArgsParams['trailer'] = null
  if (params.trailer) {
    const musicPath = params.trailer.music ? join(params.workDir, 'trailer-music.mp3') : null
    if (musicPath && params.trailer.music) await writeFile(musicPath, params.trailer.music)
    const cardPath = params.trailer.endCardPng ? join(params.workDir, 'trailer-card.png') : null
    if (cardPath && params.trailer.endCardPng) await writeFile(cardPath, params.trailer.endCardPng)
    const endCard = cardPath ? { path: cardPath, seconds: params.trailer.endCardSeconds } : null
    const soundPath = join(params.workDir, 'trailer-sound.wav')
    const sound = (withMusic: string | null, limit: number) => exec(buildTrailerSoundArgs({ segments, musicPath: withMusic, endCardSeconds: endCard?.seconds ?? 0, outPath: soundPath }), limit)
    // The sound pass is short (sound only): a fifth of the time, the picture keeps the rest.
    const soundLimit = Math.max(20_000, Math.round(timeout / 5))
    try {
      await sound(musicPath, soundLimit)
    } catch (error) {
      // A music file ffmpeg cannot read never costs the trailer: once more without the bed (review).
      if (!musicPath || (error as ExecError).killed || leftOf() < 60_000) throw new ComposeError(composeFailureMessage(error as ExecError, soundLimit))
      try {
        await sound(null, soundLimit)
      } catch (again) {
        throw new ComposeError(composeFailureMessage(again as ExecError, soundLimit))
      }
    }
    trailer = { soundPath, endCard }
  }
  const left = leftOf()
  try {
    await exec(buildKitVideoArgs({ canvas: params.canvas, mediaBox: params.mediaBox, segments, pagePath, still, subtitles, trailer, outPath: params.outPath }), left)
  } catch (error) {
    throw new ComposeError(composeFailureMessage(error as ExecError, left))
  }
  const { size } = await stat(params.outPath)
  if (size > REEL_MAX_OUTPUT_BYTES) throw new ComposeError(`The video page is ${(size / 1e6).toFixed(1)} MB, over the ${(REEL_MAX_OUTPUT_BYTES / 1e6).toFixed(0)} MB limit.`)
  return { seconds: seconds + (trailer?.endCard?.seconds ?? 0), bytes: size }
}

/** A photo page (picture filling the media box under the page) or a text page, as a JPEG. */
export async function composeKitStill(params: {
  canvas: { width: number; height: number }
  pagePng: Buffer
  mediaBox?: PixelBox | null
  photo?: { image: Buffer; focus?: { x: number; y: number } } | null
}): Promise<Buffer> {
  if (params.photo && !params.mediaBox) throw new ComposeError('This page has no picture box, so the photo cannot be placed.')
  const layers: sharp.OverlayOptions[] = []
  if (params.photo && params.mediaBox) {
    layers.push({ input: await fillBox(params.photo.image, params.mediaBox, params.photo.focus), left: params.mediaBox.x, top: params.mediaBox.y })
  }
  layers.push({ input: params.pagePng, left: 0, top: 0 })
  return sharp({ create: { width: params.canvas.width, height: params.canvas.height, channels: 3, background: '#000000' } })
    .composite(layers)
    .jpeg({ quality: 90, mozjpeg: true })
    .toBuffer()
}
