/**
 * ENG-1180 (A10) — subtitles of what people SAY in a reel, burned in (Instagram ignores subtitle
 * files on Reels), in the brand's learned style: a few words at a time, or the same with the word
 * being spoken lit up.
 *
 * Only when the style shows subtitles and the clip has speech, and never over a clip that already
 * carries its creator's burned-in captions. Words and timings come from fal's Whisper (word-level
 * chunks) on the window's own audio. The cues sit in one band inside the safe zone, clear of the
 * headline, the logo and any face or on-screen text; with no clear band there are none, and why is
 * said. The cue images form ONE overlay track (an ffmpeg concat list of band-sized PNGs), so a reel
 * with 80 words still has one extra input.
 */
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { SupabaseClient } from '@supabase/supabase-js'
import sharp from 'sharp'

import { renderAbsoluteTextLayer, type AbsoluteTextItem } from '@/lib/content/overlay-text-layer'
import { wrapTextToWidth } from '@/lib/content/text-metrics'
import { assertLiveVendorCallsAllowed } from '@/lib/ops/preview-vendor-safety'
import type { KeepClearBand, ReelLayout } from './brand-reel-layout'
import { ffmpegBinaryPath } from './compose-seventy-thirty'
import { recipeColour, type ReelBrandColors } from './render-brand-reel-overlay'
import type { ReelStyleRecipe } from './reel-style-recipe'
import { REEL_FRAME, REEL_SAFE_RECT, boxBottom, boxesOverlap, verticalOverlap, type ReelBox } from './reel-safe-zone'
import { hasOwnSubtitles, type ReelCostRef, type TimedBand } from './reel-watch'

const execFileAsync = promisify(execFile)

export interface SpokenWord {
  text: string
  /** Seconds from the start of the reel. */
  start: number
  end: number
}

export interface SubtitleCue {
  words: SpokenWord[]
  start: number
  end: number
}

/** One image of the track: a cue, with the word lit up (word_highlight) or none (lines). */
export interface SubtitleFrame {
  cue: number
  lit: number | null
  from: number
  to: number
}

export const SUBTITLE_FONT_PX = 54
const lineHeightOf = (fontPx: number) => Math.round(fontPx * 1.22)
const PAD = 22
const MAX_LINES = 2
/** A band of `lines` lines at `fontPx`, with its padding. */
const bandHeightOf = (fontPx: number, lines: number) => lines * lineHeightOf(fontPx) + 2 * PAD
/** The band: two lines and their padding. */
export const SUBTITLE_BAND_HEIGHT = bandHeightOf(SUBTITLE_FONT_PX, MAX_LINES)
/** The smallest a cue is shrunk to, to fit a one-line band. */
const MIN_FIT_SCALE = 0.7
const TEXT_WIDTH = REEL_SAFE_RECT.width - 2 * PAD
const GAP_FROM_OTHERS = 16
const MAX_CUE_WORDS = 4
const MAX_CUE_CHARS = 30

/**
 * ENG-1280 — a video style's own subtitle size and words per cue (`VideoKit['subtitles']`). Without
 * them: the reel drawer's 54 px and up to 4 words, two lines, as before.
 */
export interface SubtitleMetrics { fontPx: number; maxCueWords: number }
const MAX_CUE_SECONDS = 2.4
/** A pause this long ends a cue. */
const PAUSE_SECONDS = 0.7
const MIN_CUE_SECONDS = 0.5
const HOLD_AFTER_SECONDS = 0.2
const NEAR_BLACK = '#111111'
const WHITE = '#FFFFFF'

/** A rough fal Whisper figure (it bills compute time; ~$0.0005/audio-minute reported): recorded high, for the cap. */
const WHISPER_USD_PER_AUDIO_SECOND = 0.0001
const WHISPER_TIMEOUT_MS = 90_000
const AUDIO_BUCKET = 'ai_videos'

/** Does this clip have speech to subtitle, with nothing burned in already? PURE. */
export function subtitleSkipReason(analysis: {
  language?: string | null
  spoken_words?: string | null
  clutter?: Array<{ kind: string } & TimedBand>
  subtitles?: TimedBand[] | null
} | null | undefined, window: { startSeconds: number; endSeconds: number }): 'no_speech' | 'already_captioned' | null {
  if (!analysis || !analysis.language || analysis.language.trim().toLowerCase() === 'none' || !(analysis.spoken_words ?? '').trim()) return 'no_speech'
  const captioned = hasOwnSubtitles(analysis, window) || (analysis.clutter ?? []).some((item) => item.kind === 'captions'
    && (item.from_seconds ?? 0) < window.endSeconds && (item.to_seconds ?? Number.POSITIVE_INFINITY) > window.startSeconds)
  return captioned ? 'already_captioned' : null
}

/**
 * ENG-1199 — a montage (or roundup) of several clips: subtitled when any clip has speech, and never
 * when a clip still shows captions burned in (ones its crop took off do not count). ENG-1294: a clip
 * with its own subtitles keeps them and ours are left off over it only (`ownSubtitleSpans`); ours are
 * off altogether only when no clip with speech is left for them. PURE.
 */
export function joinedSubtitleSkipReason(clips: ReadonlyArray<{
  analysis: { language?: string | null; spoken_words?: string | null; clutter?: Array<{ kind: string; top: number; bottom: number; from_seconds?: number | null; to_seconds?: number | null }>; subtitles?: TimedBand[] | null } | null | undefined
  crop: { top: number; bottom: number } | null
  window: { startSeconds: number; endSeconds: number }
}>): 'no_speech' | 'already_captioned' | null {
  const silent = (clip: (typeof clips)[number]) => subtitleSkipReason({ ...clip.analysis, clutter: [], subtitles: [] }, clip.window) === 'no_speech'
  if (clips.every(silent)) return 'no_speech'
  const captioned = clips.some((clip) => (clip.analysis?.clutter ?? []).some((item) => item.kind === 'captions'
    && (item.from_seconds ?? 0) < clip.window.endSeconds && (item.to_seconds ?? Number.POSITIVE_INFINITY) > clip.window.startSeconds
    && !(clip.crop && (item.bottom <= clip.crop.top + 0.005 || item.top >= 1 - clip.crop.bottom - 0.005))))
  if (captioned) return 'already_captioned'
  return clips.every((clip) => silent(clip) || hasOwnSubtitles(clip.analysis, clip.window)) ? 'already_captioned' : null
}

/**
 * ENG-1294 — where a joined video's clips show their own subtitles, on its timeline (clips joined end
 * to end from `offset`, each `seconds` long). Ours are left off there. PURE.
 */
export function ownSubtitleSpans(clips: ReadonlyArray<{ seconds: number; ownSubtitles: boolean }>, offset = 0): Array<{ from: number; to: number }> {
  const spans: Array<{ from: number; to: number }> = []
  let at = offset
  for (const clip of clips) {
    if (clip.ownSubtitles) spans.push({ from: at, to: at + clip.seconds })
    at += clip.seconds
  }
  return spans
}

/** ENG-1294 — the words outside those spans (a word belongs where its middle falls). PURE. */
export function wordsOutside<T extends { start: number; end: number }>(words: readonly T[], spans: ReadonlyArray<{ from: number; to: number }>): T[] {
  return words.filter((word) => {
    const middle = (word.start + word.end) / 2
    return !spans.some((span) => middle >= span.from && middle < span.to)
  })
}

/** Whisper's word chunks → words inside the window, timed from the reel's start. PURE. */
export function wordsFromWhisper(chunks: unknown, offsetSeconds: number, durationSeconds: number): SpokenWord[] {
  if (!Array.isArray(chunks)) return []
  const words: SpokenWord[] = []
  for (const chunk of chunks as Array<{ text?: unknown; timestamp?: unknown }>) {
    const text = typeof chunk.text === 'string' ? chunk.text.trim() : ''
    const stamp = Array.isArray(chunk.timestamp) ? chunk.timestamp : []
    const start = typeof stamp[0] === 'number' ? stamp[0] - offsetSeconds : NaN
    const endRaw = typeof stamp[1] === 'number' ? stamp[1] - offsetSeconds : start + 0.3
    if (!text || !Number.isFinite(start) || start < 0 || start >= durationSeconds) continue
    words.push({ text, start, end: Math.min(durationSeconds, Math.max(start + 0.05, endRaw)) })
  }
  return words.sort((a, b) => a.start - b.start)
}

/** Words → cues of up to 4 words (or `maxCueWords`), never across a pause or a sentence end. PURE. */
export function subtitleCues(words: readonly SpokenWord[], sentenceEnds: readonly number[] = [], maxCueWords: number = MAX_CUE_WORDS): SubtitleCue[] {
  const cues: SubtitleCue[] = []
  // A style asking for more words per cue gets room for them; the reel drawer's cap is unchanged.
  const charCap = maxCueWords > MAX_CUE_WORDS ? maxCueWords * 8 : MAX_CUE_CHARS
  let current: SpokenWord[] = []
  const flush = () => {
    if (current.length) cues.push({ words: current, start: current[0].start, end: current[current.length - 1].end })
    current = []
  }
  for (const word of words) {
    const last = current[current.length - 1]
    const chars = [...current, word].map((w) => w.text).join(' ').length
    const sentenceBreak = last && sentenceEnds.some((t) => t >= last.end - 0.15 && t <= word.start + 0.05)
    if (last && (current.length >= maxCueWords || chars > charCap || word.start - last.end > PAUSE_SECONDS
      || word.end - current[0].start > MAX_CUE_SECONDS || sentenceBreak || /[.!?]$/.test(last.text))) flush()
    current.push(word)
  }
  flush()
  // Each cue holds a moment after its last word, never into the next one, and is never a flicker.
  return cues.map((cue, i) => {
    const next = cues[i + 1]?.start ?? Number.POSITIVE_INFINITY
    const end = Math.min(next, Math.max(cue.start + MIN_CUE_SECONDS, cue.end + HOLD_AFTER_SECONDS))
    return { ...cue, end }
  })
}

/** The track's images and their times. PURE. */
export function subtitleFrames(cues: readonly SubtitleCue[], style: ReelStyleRecipe['subtitles']['style']): SubtitleFrame[] {
  const frames: SubtitleFrame[] = []
  cues.forEach((cue, c) => {
    if (style === 'lines') {
      frames.push({ cue: c, lit: null, from: cue.start, to: cue.end })
      return
    }
    cue.words.forEach((word, w) => {
      const from = w === 0 ? cue.start : word.start
      const to = w === cue.words.length - 1 ? cue.end : cue.words[w + 1].start
      if (to > from) frames.push({ cue: c, lit: w, from, to })
    })
  })
  return frames
}

/** Keep-clear bands on the output frame, in either layout mode. PURE. */
function bandsOnFrame(layout: ReelLayout, keepClear: readonly KeepClearBand[]): Array<{ top: number; bottom: number }> {
  if (layout.mode === 'full') return layout.keepClearOnFrame
  const v = layout.video
  return keepClear.map((band) => ({ top: v.y + band.top * v.height, bottom: v.y + band.bottom * v.height }))
}

/**
 * The subtitles' band: the lowest one inside the safe zone that clears the headline, the logo and
 * every face or on-screen text — or null when none does. PURE.
 */
export function subtitleBand(layout: ReelLayout, keepClear: readonly KeepClearBand[] = []): ReelBox | null {
  return clearSubtitleBand([layout.headline?.box, layout.logo].filter((box): box is ReelBox => Boolean(box)), bandsOnFrame(layout, keepClear))
}

/**
 * ENG-1199 — the same, given what to avoid directly: boxes drawn on the frame (headlines, a logo)
 * and bands of the frame (faces, on-screen text), in pixels. A roundup has a headline per story. PURE.
 */
export function clearSubtitleBand(boxes: readonly ReelBox[], bands: ReadonlyArray<{ top: number; bottom: number }>, height: number = SUBTITLE_BAND_HEIGHT): ReelBox | null {
  const avoid = boxes.map((box) => ({ x: box.x, y: box.y - GAP_FROM_OTHERS, width: box.width, height: box.height + 2 * GAP_FROM_OTHERS }))
  for (let y = boxBottom(REEL_SAFE_RECT) - height; y >= REEL_SAFE_RECT.y; y -= 8) {
    const box: ReelBox = { x: REEL_SAFE_RECT.x, y, width: REEL_SAFE_RECT.width, height }
    if (avoid.some((other) => boxesOverlap(box, other))) continue
    if (bands.some((band) => verticalOverlap(box, band) > 0)) continue
    return box
  }
  return null
}

/** One cue as a band-sized transparent PNG, the lit word (if any) in the highlight colour. */
export async function drawSubtitleFrame(cue: SubtitleCue, lit: number | null, recipe: ReelStyleRecipe['subtitles'], colors: ReelBrandColors, band: ReelBox, fontPx: number = SUBTITLE_FONT_PX): Promise<Buffer> {
  const words = cue.words.map((w) => (recipe.case === 'upper' ? w.text.toUpperCase() : w.text))
  // As many lines as the band holds (two, or one where only a one-line band is clear); a cue that
  // needs more is drawn smaller, never cut.
  const maxLines = Math.max(1, Math.min(MAX_LINES, Math.floor((band.height - 2 * PAD) / lineHeightOf(fontPx))))
  let size = fontPx
  let lines = wrapTextToWidth(words.join(' '), TEXT_WIDTH, size, 700)
  while (lines.length > maxLines && size > Math.round(fontPx * MIN_FIT_SCALE)) {
    size -= 2
    lines = wrapTextToWidth(words.join(' '), TEXT_WIDTH, size, 700)
  }
  lines = lines.slice(0, maxLines)
  const LINE_HEIGHT = lineHeightOf(size)
  const highlight = recipeColour(recipe.highlight, colors)
  // Bottom-aligned in the band: one line sits where the second of two would.
  const firstBaseline = band.height - PAD - lines.length * LINE_HEIGHT + Math.round(0.86 * size) + Math.round((LINE_HEIGHT - size) / 2)
  const centreX = band.x + band.width / 2
  let wordIndex = 0
  const items: AbsoluteTextItem[] = []
  lines.forEach((line, i) => {
    const lineWords = line.split(' ').filter(Boolean)
    const runs = lineWords.map((text, k) => ({ text: k < lineWords.length - 1 ? `${text} ` : text, color: lit !== null && wordIndex + k === lit ? highlight : WHITE }))
    wordIndex += lineWords.length
    const baseline = firstBaseline + i * LINE_HEIGHT
    const base = { text: line, x: centreX, boxWidth: band.width, align: 'center' as const, baseline, fontSize: size, fontWeight: 700 }
    // Bare text keeps a dark outline (eight offsets) so it reads over any picture.
    if (recipe.box === 'none') {
      for (const [dx, dy] of [[-3, 0], [3, 0], [0, -3], [0, 3], [-2, -2], [2, -2], [-2, 2], [2, 2]]) {
        items.push({ ...base, x: centreX + dx, baseline: baseline + dy, color: NEAR_BLACK })
      }
    }
    items.push({ ...base, color: WHITE, runs })
  })
  const layer = await renderAbsoluteTextLayer(REEL_FRAME.width, band.height, items)
  const canvas = sharp({ create: { width: REEL_FRAME.width, height: band.height, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
  const layers: sharp.OverlayOptions[] = []
  if (recipe.box === 'box' && layer) {
    // The dark box hugs the text, rounded like the headline's.
    const { data, info } = await sharp(layer).ensureAlpha().extractChannel('alpha').raw().toBuffer({ resolveWithObject: true })
    let minX = info.width; let maxX = -1; let minY = info.height; let maxY = -1
    for (let y = 0; y < info.height; y++) for (let x = 0; x < info.width; x++) {
      if (data[y * info.width + x] > 0) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y) }
    }
    if (maxX >= 0) {
      const x = Math.max(0, minX - 18); const y = Math.max(0, minY - 12)
      const w = Math.min(REEL_FRAME.width - x, maxX - minX + 36); const h = Math.min(band.height - y, maxY - minY + 24)
      layers.push({ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${REEL_FRAME.width}" height="${band.height}"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="14" ry="14" fill="${NEAR_BLACK}" fill-opacity="0.72"/></svg>`), left: 0, top: 0 })
    }
  }
  if (layer) layers.push({ input: layer, left: 0, top: 0 })
  return canvas.composite(layers).png().toBuffer()
}

/**
 * The track: the frames' PNGs and a blank one, written to `workDir`, and the concat list that plays
 * them at their times from the reel's start. Returns the list's path.
 */
export async function writeSubtitleTrack(frames: readonly SubtitleFrame[], pngs: readonly Buffer[], band: ReelBox, durationSeconds: number, workDir: string): Promise<string> {
  const blank = join(workDir, 'sub-blank.png')
  await writeFile(blank, await sharp({ create: { width: REEL_FRAME.width, height: band.height, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer())
  const raw: Array<{ file: string; seconds: number }> = []
  let at = 0
  for (let i = 0; i < frames.length; i++) {
    const frame = frames[i]
    const from = Math.max(at, Math.min(frame.from, durationSeconds))
    const to = Math.min(frame.to, durationSeconds)
    if (to <= from) continue
    if (from > at) raw.push({ file: blank, seconds: from - at })
    const file = join(workDir, `sub-${i}.png`)
    await writeFile(file, pngs[i])
    raw.push({ file, seconds: to - from })
    at = to
  }
  if (at < durationSeconds) raw.push({ file: blank, seconds: durationSeconds - at })
  const entries = mergeShortEntries(raw)
  const quote = (path: string) => `'${path.replace(/'/g, "'\\''")}'`
  const lines = ['ffconcat version 1.0', ...entries.flatMap((e) => [`file ${quote(e.file)}`, `duration ${e.seconds.toFixed(3)}`])]
  // The concat demuxer drops the last entry's duration unless the file is listed once more.
  if (entries.length) lines.push(`file ${quote(entries[entries.length - 1].file)}`)
  const listPath = join(workDir, 'subtitles.ffconcat')
  await writeFile(listPath, `${lines.join('\n')}\n`)
  return listPath
}

/**
 * An image in the concat list lands on a 1/25 s grid: anything shorter than one step would collide
 * with its neighbour's timestamp. It is folded into the entry before it (the first into the next).
 * Exported for tests.
 */
export function mergeShortEntries<T extends { seconds: number }>(entries: readonly T[], minSeconds = 0.04): T[] {
  const out: T[] = []
  let carry = 0
  for (const entry of entries) {
    if (entry.seconds < minSeconds) {
      if (out.length) out[out.length - 1] = { ...out[out.length - 1], seconds: out[out.length - 1].seconds + entry.seconds }
      else carry += entry.seconds
      continue
    }
    out.push({ ...entry, seconds: entry.seconds + carry })
    carry = 0
  }
  return out
}

/** The spans subtitles are on screen (for a cover frame that has none). PURE. */
export function subtitleSpans(cues: readonly SubtitleCue[]): Array<{ from: number; to: number }> {
  return cues.map((cue) => ({ from: cue.start, to: cue.end }))
}

/**
 * ENG-1202 — a reel's transcribed words, kept on its row: in the kept clip's own time, with the span
 * that was transcribed and the kept file they belong to.
 */
export interface SubtitleWordsCache {
  storage_path: string
  from: number
  to: number
  words: SpokenWord[]
}

/** The words to keep: the reel's words moved into the kept clip's time. PURE. */
export function subtitleWordsCache(storagePath: string, windowStart: number, seconds: number, words: readonly SpokenWord[]): SubtitleWordsCache {
  const at = (t: number) => Math.round((t + windowStart) * 1000) / 1000
  return { storage_path: storagePath, from: windowStart, to: windowStart + seconds, words: words.map((w) => ({ text: w.text, start: at(w.start), end: at(w.end) })) }
}

/**
 * The kept words for this window, timed from the reel's start — or null when they cannot be used
 * (another clip, a window reaching past what was transcribed, nothing kept). PURE.
 */
export function cachedSubtitleWords(cache: unknown, storagePath: string | null, windowStart: number, seconds: number): SpokenWord[] | null {
  const c = cache as Partial<SubtitleWordsCache> | null | undefined
  if (!c || !storagePath || c.storage_path !== storagePath || !Array.isArray(c.words)) return null
  if (typeof c.from !== 'number' || typeof c.to !== 'number') return null
  if (windowStart < c.from - 0.05 || windowStart + seconds > c.to + 0.05) return null
  return c.words
    .filter((w) => typeof w?.text === 'string' && typeof w.start === 'number' && typeof w.end === 'number')
    .filter((w) => w.start >= windowStart && w.start < windowStart + seconds)
    .map((w) => ({ text: w.text, start: w.start - windowStart, end: Math.min(seconds, w.end - windowStart) }))
}

export interface TranscribeParams {
  clipPath: string
  startSeconds: number
  durationSeconds: number
  workDir: string
  workspaceId: string
  ownerUserId: string | null
  planItemId: string | null
  /** The ledger row's id: one transcription per reel version and attempt. */
  externalId: string
  /** The watch's language (ISO 639-1), when it named one. */
  language?: string | null
  /** The most this may take, all in (the reel's render must still fit its slot). */
  budgetMs: number
}

export type TranscribeOutcome = { ok: true; words: SpokenWord[]; cost: ReelCostRef } | { ok: false; reason: string; cost?: ReelCostRef }

/**
 * The window's spoken words with their times (fal Whisper, word chunks). The window's audio is cut
 * locally, put in our private bucket for a 10-minute signed link, and deleted after.
 */
export async function transcribeReelWindow(service: SupabaseClient, params: TranscribeParams, deps: { fetchImpl?: typeof fetch } = {}): Promise<TranscribeOutcome> {
  const binary = ffmpegBinaryPath()
  const key = process.env.FAL_KEY
  if (!binary) return { ok: false, reason: 'ffmpeg unavailable' }
  if (!key) return { ok: false, reason: 'FAL_KEY is not configured' }
  assertLiveVendorCallsAllowed('fal')
  const deadline = Date.now() + params.budgetMs
  const left = () => deadline - Date.now()
  // 16 kHz mono WAV: what Whisper hears, and a type the private bucket accepts (it refuses audio/mp4).
  const audioPath = join(params.workDir, 'speech.wav')
  await execFileAsync(binary, ['-hide_banner', '-nostdin', '-y', '-ss', params.startSeconds.toFixed(3), '-t', params.durationSeconds.toFixed(3), '-i', params.clipPath, '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', audioPath], { timeout: Math.max(5_000, Math.min(30_000, left())) })
  const objectPath = `subtitle-audio/${params.workspaceId}/${randomUUID()}.wav`
  const { error: uploadError } = await service.storage.from(AUDIO_BUCKET).upload(objectPath, await readFile(audioPath), { contentType: 'audio/wav', upsert: false })
  if (uploadError) return { ok: false, reason: `audio upload failed: ${uploadError.message}` }
  try {
    const { data: signed, error: signError } = await service.storage.from(AUDIO_BUCKET).createSignedUrl(objectPath, 600)
    if (signError || !signed?.signedUrl) return { ok: false, reason: 'audio link could not be signed' }
    const language = params.language && /^[a-z]{2}$/.test(params.language) ? params.language : null
    const timeoutMs = Math.min(WHISPER_TIMEOUT_MS, left())
    if (timeoutMs < 5_000) return { ok: false, reason: 'no time left to transcribe' }
    let res: Response
    try {
      res = await (deps.fetchImpl ?? fetch)('https://fal.run/fal-ai/whisper', {
        method: 'POST',
        headers: { Authorization: `Key ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ audio_url: signed.signedUrl, task: 'transcribe', chunk_level: 'word', ...(language ? { language } : {}) }),
        signal: AbortSignal.timeout(timeoutMs),
      })
    } catch (error) {
      // A call that may have reached fal is recorded whatever happened to it: it may have been billed.
      return { ok: false, reason: `transcription failed: ${(error as Error).message}`, cost: await recordSubtitleCost(service, params) }
    }
    const cost = await recordSubtitleCost(service, params)
    const body = await res.text().catch(() => '')
    let payload: { chunks?: unknown } | null = null
    try { payload = JSON.parse(body) as { chunks?: unknown } } catch { payload = null }
    // ENG-1317 — the vendor's own words, so a failure says why (staging, 15 Oct: every storyboard heard nothing).
    if (!res.ok || !payload) return { ok: false, reason: `transcription failed: HTTP ${res.status}${body ? ` (${body.replace(/\s+/g, ' ').slice(0, 200)})` : ''}`, cost }
    return { ok: true, words: wordsFromWhisper(payload.chunks, 0, params.durationSeconds), cost }
  } finally {
    await service.storage.from(AUDIO_BUCKET).remove([objectPath]).then(() => undefined, () => undefined)
  }
}

async function recordSubtitleCost(service: SupabaseClient, params: TranscribeParams): Promise<ReelCostRef> {
  const costUsd = Number((params.durationSeconds * WHISPER_USD_PER_AUDIO_SECOND).toFixed(6))
  const { error } = await service.from('workspace_cost_ledger').insert({
    client_workspace_id: params.workspaceId,
    actor_user_id: params.ownerUserId,
    provider: 'fal',
    operation: 'reel_subtitles',
    cost_usd: costUsd,
    external_id: params.externalId,
    plan_item_id: params.planItemId,
    units: { audio_seconds: Number(params.durationSeconds.toFixed(2)) },
    basis: 'rate_table',
  })
  const recorded = !error || error.code === '23505'
  if (!recorded) console.warn('[reel-subtitles] cost ledger write failed:', error?.message)
  return { provider: 'fal', externalId: params.externalId, costUsd, recorded }
}

/** The track for a reel: the cues drawn one by one (the text renderer is not reentrant), then listed. */
export async function buildSubtitleTrack(params: {
  words: readonly SpokenWord[]
  sentenceEnds?: readonly number[]
  recipe: ReelStyleRecipe['subtitles']
  colors: ReelBrandColors
  /** A reel's layout and its clip's keep-clear bands, or (ENG-1199) the boxes and frame bands to avoid. */
  layout?: ReelLayout
  keepClear?: readonly KeepClearBand[]
  avoid?: { boxes: readonly ReelBox[]; bands: ReadonlyArray<{ top: number; bottom: number }> }
  durationSeconds: number
  workDir: string
  /** ENG-1280 — a video style's size and words per cue; it may also fall back to a one-line band. */
  metrics?: SubtitleMetrics
}): Promise<{ listPath: string; y: number; cues: number; spans: Array<{ from: number; to: number }> } | { listPath: null; reason: 'no_words' | 'no_clear_band' }> {
  const fontPx = params.metrics?.fontPx ?? SUBTITLE_FONT_PX
  const cues = subtitleCues(params.words, params.sentenceEnds, params.metrics?.maxCueWords)
  if (cues.length === 0) return { listPath: null, reason: 'no_words' }
  const clear = (height: number) => clearSubtitleBand(params.avoid?.boxes ?? [], params.avoid?.bands ?? [], height)
  // A style's clip can sit low in the frame (the A47 News reel: y 1100–1920, under Instagram's safe
  // area's 1248): where two lines are not clear, one line is (staging, 13 Oct: no subtitles at all).
  const band = params.layout
    ? subtitleBand(params.layout, params.keepClear ?? [])
    : params.metrics
      ? clear(bandHeightOf(fontPx, MAX_LINES)) ?? clear(bandHeightOf(fontPx, 1))
      : clear(SUBTITLE_BAND_HEIGHT)
  if (!band) return { listPath: null, reason: 'no_clear_band' }
  const frames = subtitleFrames(cues, params.recipe.style)
  const pngs: Buffer[] = []
  for (const frame of frames) pngs.push(await drawSubtitleFrame(cues[frame.cue], frame.lit, params.recipe, params.colors, band, fontPx))
  const listPath = await writeSubtitleTrack(frames, pngs, band, params.durationSeconds, params.workDir)
  return { listPath, y: band.y, cues: cues.length, spans: subtitleSpans(cues) }
}
