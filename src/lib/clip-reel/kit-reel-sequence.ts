/**
 * ENG-1852 — a reel TEMPLATE drawn as a sequence of screens: the opening title over the footage, a
 * name card for the person speaking, the main page for the rest, then the end card. Each footage
 * screen is one `renderKitVideoPage` (the same drawing, framing and subtitles as every styled reel)
 * over its slice of the clips; the end card is the template's end page held still. Photos follow
 * the footage (or are the whole reel, for a reel with no video), each held still on the template's
 * photo page; the title opens over whatever comes first. The parts are
 * encoded alike (1080×1920, 30 fps, AAC 44.1 kHz stereo) and joined without re-encoding.
 *
 * A kit with no `sequence` is drawn exactly as before: one page for the whole reel.
 */
import { execFile } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import sharp from 'sharp'
import { join } from 'node:path'
import { promisify } from 'node:util'

import { composeFailureMessage, composeKitStill } from './compose-kit-page'
import { ComposeError, OUTPUT_FPS, ffmpegBinaryPath } from './compose-seventy-thirty'
import { renderKitVideoPage, type KitVideoClip, type KitVideoPageParams } from './kit-video-page'
import type { ReelBrandColors } from './render-brand-reel-overlay'
import { renderKitPage } from './render-kit-page'
import type { SpokenWord } from './reel-subtitles'
import { VIDEO_CANVAS, reelPageForClip, type KitPage, type VideoKit } from './video-kit'

const execFileAsync = promisify(execFile)

export type ReelSectionPage = 'reel_title' | 'reel_name_card' | 'reel' | 'reel_photo' | 'reel_end'
/** A screen's stretch of the finished reel, in seconds from its start. */
export type ReelSection = { page: ReelSectionPage; from: number; to: number }

/** The main page always keeps at least this long: openers never eat a short clip. */
export const MIN_MAIN_SECONDS = 2
/** Openers together take at most this share of the footage. */
const MAX_OPENER_SHARE = 0.4

/**
 * Which screen shows when. The title, then the name card (only when the reel knows who speaks),
 * then the main page over the rest of the footage, then the end card after it. An opener that would
 * leave the main page under `MIN_MAIN_SECONDS`, or push the openers past 40% of the footage, is
 * dropped: the name card first, then the title. PURE.
 */
export function planReelSections(kit: VideoKit, footageSeconds: number, opts: { hasSpeaker: boolean }): ReelSection[] {
  const seq = kit.sequence
  if (!seq || kit.format !== 'reel') return [{ page: 'reel', from: 0, to: footageSeconds }]
  const openers: Array<{ page: 'reel_title' | 'reel_name_card'; seconds: number }> = []
  if (kit.pages.reel_title && seq.titleSeconds > 0) openers.push({ page: 'reel_title', seconds: seq.titleSeconds })
  if (kit.pages.reel_name_card && seq.nameCardSeconds > 0 && opts.hasSpeaker) openers.push({ page: 'reel_name_card', seconds: seq.nameCardSeconds })
  const fits = () => {
    const used = openers.reduce((sum, o) => sum + o.seconds, 0)
    return footageSeconds - used >= MIN_MAIN_SECONDS && used <= footageSeconds * MAX_OPENER_SHARE
  }
  while (openers.length && !fits()) openers.pop()
  const sections: ReelSection[] = []
  let at = 0
  for (const o of openers) {
    sections.push({ page: o.page, from: round3(at), to: round3(at + o.seconds) })
    at += o.seconds
  }
  sections.push({ page: 'reel', from: round3(at), to: round3(footageSeconds) })
  if (kit.pages.reel_end && seq.endCardSeconds > 0) sections.push({ page: 'reel_end', from: round3(footageSeconds), to: round3(footageSeconds + seq.endCardSeconds) })
  return sections
}

/**
 * The main page's stretches that fall on a photo become photo-page sections (when the template has a
 * photo page); the title and name card stay as they are, even over a photo. PURE.
 */
export function splitAtPhotos(sections: readonly ReelSection[], photos: ReadonlyArray<{ from: number; to: number }>, hasPhotoPage: boolean): ReelSection[] {
  if (!hasPhotoPage || !photos.length) return [...sections]
  return sections.flatMap((section) => {
    if (section.page !== 'reel') return [section]
    const cuts = [section.from, ...photos.flatMap((p) => [p.from, p.to]).filter((t) => t > section.from && t < section.to), section.to].sort((a, b) => a - b)
    const out: ReelSection[] = []
    for (let i = 0; i < cuts.length - 1; i += 1) {
      const [from, to] = [cuts[i], cuts[i + 1]]
      if (to - from < 0.001) continue
      const mid = (from + to) / 2
      const page = photos.some((p) => mid >= p.from && mid < p.to) ? 'reel_photo' : 'reel'
      const last = out[out.length - 1]
      if (last && last.page === page) last.to = round3(to)
      else out.push({ page, from: round3(from), to: round3(to) })
    }
    return out
  })
}

/** The clips' part between `from` and `to` of their joined timeline. PURE. */
export function clipsBetween(clips: readonly KitVideoClip[], from: number, to: number): KitVideoClip[] {
  const out: KitVideoClip[] = []
  let at = 0
  for (const clip of clips) {
    const length = clip.endSeconds - clip.startSeconds
    const a = Math.max(from, at)
    const b = Math.min(to, at + length)
    if (b - a > 0.001) out.push({ ...clip, startSeconds: round3(clip.startSeconds + (a - at)), endSeconds: round3(clip.startSeconds + (b - at)) })
    at += length
  }
  return out
}

/** Words heard between `from` and `to` of the joined timeline, timed from `from`. A word cut by the edge keeps its part. PURE. */
export function wordsBetween(words: readonly SpokenWord[], from: number, to: number): SpokenWord[] {
  return words
    .filter((w) => w.end > from && w.start < to)
    .map((w) => ({ ...w, start: round3(Math.max(0, w.start - from)), end: round3(Math.min(to, w.end) - from) }))
}

export interface KitReelSequenceParams extends Omit<KitVideoPageParams, 'page' | 'subtitles' | 'clips' | 'label' | 'trailer'> {
  kit: VideoKit
  clips: readonly KitVideoClip[]
  /** The footage's shape, for the main page's wide version. */
  clipShape: { width: number; height: number } | null
  /** What is said across the joined clips, timed from their joined start. Null: no subtitles. */
  words: readonly SpokenWord[] | null
  subtitleColours: ReelBrandColors
  /** Photos shown after the footage (or as the whole reel), each for its seconds, on the photo page. */
  photos?: ReadonlyArray<{ image: Buffer; seconds: number }>
}

export interface KitReelSequenceResult {
  seconds: number
  sections: ReelSection[]
  warnings: string[]
}

/** A section edge this close to a clip's edge moves onto it: a slice under 0.2 s cannot be drawn. */
const SNAP_TO_CLIP_SECONDS = 0.35
/** A section shorter than this joins the one before it (or after it, when first). */
const MIN_SECTION_SECONDS = 0.5
/** The finished reel's sound fades out over its last quarter second, as every reel's does. */
const SOUND_FADE_SECONDS = 0.25

/**
 * Sections fit to the clips: an edge near a clip's edge snaps onto it, and a sliver of a section is
 * folded into its neighbour. The end card is never moved or merged. PURE.
 */
export function fitSectionsToClips(sections: readonly ReelSection[], clipEdges: readonly number[]): ReelSection[] {
  const snap = (t: number) => clipEdges.find((e) => Math.abs(e - t) <= SNAP_TO_CLIP_SECONDS) ?? t
  const body = sections.filter((s) => s.page !== 'reel_end')
  const end = sections.filter((s) => s.page === 'reel_end')
  const edges = body.map((s, i) => (i === 0 ? s.from : snap(s.from)))
  const snapped = body.map((s, i) => ({ ...s, from: round3(edges[i]), to: round3(i + 1 < body.length ? edges[i + 1] : s.to) }))
  const out: ReelSection[] = []
  for (const section of snapped) {
    if (section.to - section.from >= MIN_SECTION_SECONDS) out.push({ ...section })
    else if (out.length) out[out.length - 1].to = section.to
    else out.push({ ...section })
  }
  // A short first section takes the next one's page.
  while (out.length > 1 && out[0].to - out[0].from < MIN_SECTION_SECONDS) {
    const [first, second] = out.splice(0, 2)
    out.unshift({ ...second, from: first.from })
  }
  return [...out, ...end]
}

/**
 * Subtitles for a section: its words, each with the clip it was heard in, timed from that clip's own
 * start in the section (how `renderKitVideoPage` lays them end to end). A clip showing its own
 * subtitles gets none of ours, and only its own stretch loses them. PURE.
 */
export function sectionWordsFor(words: readonly SpokenWord[], sectionClips: readonly KitVideoClip[]): (clip: KitVideoClip, index: number) => SpokenWord[] | null {
  const offsets: number[] = []
  let at = 0
  for (const clip of sectionClips) {
    offsets.push(at)
    at += clip.endSeconds - clip.startSeconds
  }
  return (_clip, index) => {
    const from = offsets[index]
    const to = from + (sectionClips[index].endSeconds - sectionClips[index].startSeconds)
    const heard = wordsBetween(words, from, to)
    return heard.length ? heard : null
  }
}

/** Draw the template's screens over the footage and join them into one reel at `outPath`. */
export async function renderKitReelSequence(params: KitReelSequenceParams): Promise<KitReelSequenceResult> {
  const photoClips: KitVideoClip[] = []
  for (const [i, photo] of (params.photos ?? []).entries()) photoClips.push(await stillClip(photo.image, photo.seconds, join(params.workDir, `photo-${i}`)))
  const video = params.clips.reduce((sum, c) => sum + (c.endSeconds - c.startSeconds), 0)
  const clips = [...params.clips, ...photoClips]
  const footage = clips.reduce((sum, c) => sum + (c.endSeconds - c.startSeconds), 0)
  if (!clips.length) throw new ComposeError('A reel needs a clip or a photo to show.')
  let at = video
  const photoRanges = photoClips.map((c) => {
    const range = { from: at, to: at + (c.endSeconds - c.startSeconds) }
    at = range.to
    return range
  })
  const clipEdges: number[] = []
  let edge = 0
  for (const c of clips) {
    clipEdges.push(round3(edge))
    edge += c.endSeconds - c.startSeconds
  }
  clipEdges.push(round3(edge))
  const planned = splitAtPhotos(planReelSections(params.kit, footage, { hasSpeaker: Boolean(params.text.speakerName?.trim()) }), photoRanges, Boolean(params.kit.pages.reel_photo))
  const sections = fitSectionsToClips(planned, clipEdges)
  const mainPage = reelPageForClip(params.kit, params.clipShape)
  const pageOf = (s: ReelSectionPage): KitPage => (s === 'reel' ? mainPage : params.kit.pages[s] ?? mainPage)
  const subtitlesFor = (from: number, to: number, sectionClips: readonly KitVideoClip[]): KitVideoPageParams['subtitles'] => {
    if (!params.words?.length) return null
    const heard = wordsBetween(params.words, from, to)
    return heard.length ? { kit: params.kit.subtitles, colours: params.subtitleColours, wordsFor: async (clip, i) => sectionWordsFor(heard, sectionClips)(clip, i) } : null
  }
  const common = {
    format: params.format,
    colours: params.colours,
    text: params.text,
    logo: params.logo,
    brandHeadingFont: params.brandHeadingFont,
    still: params.still,
    workDir: params.workDir,
    timeoutMs: params.timeoutMs,
    headlineOffClipWords: params.headlineOffClipWords,
  }

  if (sections.length === 1 && mainPage.media) {
    const only = await renderKitVideoPage({ ...common, page: mainPage, clips, subtitles: subtitlesFor(0, footage, clips), outPath: params.outPath, label: 'reel page' })
    return { seconds: only.seconds, sections, warnings: only.warnings }
  }

  const ffmpeg = ffmpegBinaryPath()
  if (!ffmpeg) throw new ComposeError('ffmpeg is not available on this server.')
  const partsDir = join(params.workDir, 'sequence')
  await mkdir(partsDir, { recursive: true })
  const parts: string[] = []
  const warnings: string[] = []
  for (const [i, section] of sections.entries()) {
    const out = join(partsDir, `part-${i}.mp4`)
    const sectionDir = join(partsDir, `work-${i}`)
    await mkdir(sectionDir, { recursive: true })
    const page = pageOf(section.page)
    const length = section.to - section.from
    // The end card, and a title or name card drawn on a plain page (no footage box), are held still;
    // the footage's sound carries on under them (one sound pass below).
    if (section.page === 'reel_end' || !page.media) {
      await renderStillPart({ ffmpeg, page, params, seconds: length, out, workDir: sectionDir })
    } else {
      const sectionClips = clipsBetween(clips, section.from, section.to)
      const subtitled = section.page === 'reel' || section.page === 'reel_photo' || params.kit.sequence?.openerSubtitles
      const rendered = await renderKitVideoPage({
        ...common,
        workDir: sectionDir,
        page,
        clips: sectionClips,
        subtitles: subtitled ? subtitlesFor(section.from, section.to, sectionClips) : null,
        outPath: out,
        label: SECTION_LABEL[section.page],
      })
      warnings.push(...rendered.warnings.map((w) => `${SECTION_LABEL[section.page]}: ${w}`))
    }
    parts.push(out)
  }
  const total = round3(sections[sections.length - 1].to)
  // One sound for the whole reel: each part fades its own sound at its end, which would dip the
  // speech at every join (review). The footage's sound, joined once, then silence under the end card.
  const sound = join(partsDir, 'sound.wav')
  const list = join(partsDir, 'parts.txt')
  await writeFile(list, parts.map((p) => `file '${p.replace(/'/g, "'\\''")}'`).join('\n'))
  const exec = (args: string[], limit: number) => execFileAsync(ffmpeg, args, { timeout: limit, killSignal: 'SIGKILL', maxBuffer: 16 * 1024 * 1024 })
  const soundLimit = Math.max(20_000, Math.round(params.timeoutMs() / 4))
  try {
    await exec(buildSequenceSoundArgs(clips, footage, total, sound), soundLimit)
  } catch (error) {
    throw new ComposeError(composeFailureMessage(error as Error & { killed?: boolean; stderr?: string }, soundLimit))
  }
  const limit = Math.max(30_000, params.timeoutMs())
  try {
    await exec([
      '-hide_banner', '-nostdin', '-y',
      '-f', 'concat', '-safe', '0', '-i', list,
      '-i', sound,
      '-map', '0:v', '-map', '1:a',
      '-c:v', 'copy',
      '-c:a', 'aac', '-b:a', '128k', '-ar', '44100',
      '-t', total.toFixed(3),
      '-movflags', '+faststart',
      params.outPath,
    ], limit)
  } catch (error) {
    throw new ComposeError(composeFailureMessage(error as Error & { killed?: boolean; stderr?: string }, limit))
  }
  return { seconds: total, sections, warnings }
}

/**
 * The reel's sound in one pass: each clip's sound (or silence, for a silent clip or a photo) joined,
 * faded out at the footage's end, then silence to `total` (the end card). PURE.
 */
export function buildSequenceSoundArgs(clips: readonly KitVideoClip[], footage: number, total: number, outPath: string): string[] {
  const inputs: string[] = []
  const steps: string[] = []
  clips.forEach((c, i) => {
    const length = (c.endSeconds - c.startSeconds).toFixed(3)
    if (c.hasAudio) {
      inputs.push('-vn', '-ss', c.startSeconds.toFixed(3), '-t', length, '-i', c.path)
      steps.push(`[${i}:a]aresample=44100,aformat=sample_rates=44100:channel_layouts=stereo,apad=whole_dur=${length},atrim=duration=${length},asetpts=PTS-STARTPTS[a${i}]`)
    } else {
      inputs.push('-f', 'lavfi', '-t', length, '-i', 'anullsrc=r=44100:cl=stereo')
      steps.push(`[${i}:a]aformat=sample_rates=44100:channel_layouts=stereo,asetpts=PTS-STARTPTS[a${i}]`)
    }
  })
  steps.push(`${clips.map((_, i) => `[a${i}]`).join('')}concat=n=${clips.length}:v=0:a=1[speech]`)
  steps.push(`[speech]afade=t=out:st=${Math.max(0, footage - SOUND_FADE_SECONDS).toFixed(3)}:d=${SOUND_FADE_SECONDS},apad=whole_dur=${total.toFixed(3)},atrim=duration=${total.toFixed(3)}[a]`)
  return ['-hide_banner', '-nostdin', '-y', ...inputs, '-filter_complex', steps.join(';'), '-map', '[a]', '-c:a', 'pcm_s16le', '-ar', '44100', '-ac', '2', outPath]
}

const SECTION_LABEL: Record<ReelSectionPage, string> = { reel_title: 'title screen', reel_name_card: 'name card', reel: 'reel page', reel_photo: 'photo page', reel_end: 'end card' }

/** A photo as a still clip (no sound) the page renderer can frame like footage. */
async function stillClip(image: Buffer, seconds: number, base: string): Promise<KitVideoClip> {
  const ffmpeg = ffmpegBinaryPath()
  if (!ffmpeg) throw new ComposeError('ffmpeg is not available on this server.')
  // Upright (EXIF) and even-sized, as the encoder needs.
  const { data, info } = await sharp(image).rotate().resize({ width: 1440, height: 2560, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 92 }).toBuffer({ resolveWithObject: true })
  const width = info.width - (info.width % 2)
  const height = info.height - (info.height % 2)
  if (width < 16 || height < 16) throw new ComposeError('A photo is too small to show.')
  const jpg = `${base}.jpg`
  const mp4 = `${base}.mp4`
  await writeFile(jpg, data)
  const length = Math.max(0.5, seconds).toFixed(3)
  try {
    await execFileAsync(ffmpeg, ['-hide_banner', '-nostdin', '-y', '-loop', '1', '-framerate', String(OUTPUT_FPS), '-t', length, '-i', jpg, '-vf', `crop=${width}:${height}:0:0,format=yuv420p`, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-t', length, mp4], { timeout: 60_000, killSignal: 'SIGKILL', maxBuffer: 16 * 1024 * 1024 })
  } catch (error) {
    throw new ComposeError(composeFailureMessage(error as Error & { killed?: boolean; stderr?: string }, 60_000))
  }
  return { path: mp4, startSeconds: 0, endSeconds: Number(length), clean: { x: 0, y: 0, width, height }, focus: { x: width / 2, y: height * 0.45 }, hasAudio: false }
}

/** A page with no footage (the end card, a plain title card) drawn in the brand and held for `seconds`, encoded like the video pages. */
async function renderStillPart(args: { ffmpeg: string; page: KitPage; params: KitReelSequenceParams; seconds: number; out: string; workDir: string }): Promise<void> {
  const { params } = args
  const canvas = VIDEO_CANVAS[params.format]
  const drawn = await renderKitPage({ page: args.page, format: params.format, colours: params.colours, text: params.text, logo: params.logo, brandHeadingFont: params.brandHeadingFont ?? undefined })
  const still = await composeKitStill({ canvas, pagePng: drawn.png, mediaBox: null, photo: null })
  // PNG, limited range: the parts are joined without re-encoding, so the colour tags must match the pages'.
  const image = join(args.workDir, 'still-part.png')
  await writeFile(image, await sharp(still).png().toBuffer())
  const length = args.seconds.toFixed(3)
  const limit = Math.max(15_000, Math.round(params.timeoutMs() / 4))
  try {
    await execFileAsync(args.ffmpeg, [
      '-hide_banner', '-nostdin', '-y',
      '-loop', '1', '-framerate', String(OUTPUT_FPS), '-t', length, '-i', image,
      '-f', 'lavfi', '-t', length, '-i', 'anullsrc=r=44100:cl=stereo',
      '-map', '0:v', '-map', '1:a',
      '-vf', `scale=${canvas.width}:${canvas.height}:out_range=tv,setsar=1,format=yuv420p`,
      '-color_range', 'tv',
      '-r', String(OUTPUT_FPS),
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '128k', '-ar', '44100',
      '-t', length,
      args.out,
    ], { timeout: limit, killSignal: 'SIGKILL', maxBuffer: 16 * 1024 * 1024 })
  } catch (error) {
    throw new ComposeError(composeFailureMessage(error as Error & { killed?: boolean; stderr?: string }, limit))
  }
}

const round3 = (n: number) => Math.round(n * 1000) / 1000
