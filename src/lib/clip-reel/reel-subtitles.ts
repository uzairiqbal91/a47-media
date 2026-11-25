/**
 * ENG-1180 (A10) — subtitles of what people SAY in a reel, burned in (Instagram ignores subtitle
 * files on Reels), in the brand's learned style: a few words at a time, or the same with the word
 * being spoken lit up.
 *
 * Only when the style shows subtitles and the clip has speech, and never over a clip that already
 * carries its creator's burned-in captions. Words and timings come from Whisper (word-level) on the
 * window's own audio: fal's, then OpenRouter's, then ElevenLabs Scribe v2 (ENG-1317). The cues sit in one band inside the safe zone, clear of the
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
import { ledgerLinkColumns } from '@/lib/costs/record-vendor-cost'
import sharp from 'sharp'

import { GEMINI_FLASH_MODEL, callOpenRouterWithFinishReason, parseAIResponse } from '@/lib/ai/openrouter'
import { recordOpenRouterCost } from '@/lib/ai/openrouter-cost-ledger'
import { renderAbsoluteTextLayer, type AbsoluteTextItem } from '@/lib/content/overlay-text-layer'
import { CONTENT_LANGUAGE_NAMES } from '@/lib/i18n/content-languages'
import { paragraphLines } from '@/lib/content/rtl-text'
import { wrapTextToWidth } from '@/lib/content/text-metrics'
import { assertLiveVendorCallsAllowed } from '@/lib/ops/preview-vendor-safety'
import type { KeepClearBand, ReelLayout } from './brand-reel-layout'
import { ffmpegBinaryPath } from './compose-seventy-thirty'
import { recipeColour, type ReelBrandColors } from './render-brand-reel-overlay'
import type { ReelStyleRecipe } from './reel-style-recipe'
import { REEL_FRAME, REEL_SAFE_RECT, boxBottom, boxesOverlap, verticalOverlap, type ReelBox } from './reel-safe-zone'
import { hasOwnSubtitles, showsBurnedInWords, type ReelCostRef, type TimedBand } from './reel-watch'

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
/**
 * ENG-1317 — OpenRouter's Whisper large-v3, asked for Together (measured 15 Oct on one 20 s clip: Together
 * 72 words, like Scribe's 70; DeepInfra 56, a sentence dropped; Groq 4 garbled words). OpenRouter does
 * not always keep to the provider asked for, so its answer is checked (`garbledWords`) and it is second.
 */
const OPENROUTER_WHISPER_MODEL = 'openai/whisper-large-v3'
const OPENROUTER_WHISPER_PROVIDERS = ['together']
const OPENROUTER_USD_PER_AUDIO_SECOND = 0.000025
/** The audio is sent inline: 16 kHz mono WAV is ~1.9 MB a minute, so longer windows go to fal's signed link. */
const OPENROUTER_MAX_AUDIO_SECONDS = 480
const OPENROUTER_TIMEOUT_MS = 60_000
/** ElevenLabs Scribe v2 list price, $0.22 an audio hour (the plan's credits; recorded for the cap). */
const SCRIBE_USD_PER_AUDIO_SECOND = 0.22 / 3600
const SCRIBE_TIMEOUT_MS = 120_000

/**
 * Does this clip have speech to subtitle, with nothing burned in already? ENG-1504 — a song's lyrics
 * are not speech: a clip whose words are sung gets none. PURE.
 */
export function subtitleSkipReason(analysis: {
  language?: string | null
  spoken_words?: string | null
  sung?: boolean
  clutter?: Array<{ kind: string } & TimedBand>
  subtitles?: TimedBand[] | null
} | null | undefined, window: { startSeconds: number; endSeconds: number }): 'no_speech' | 'already_captioned' | null {
  if (!analysis || !analysis.language || analysis.language.trim().toLowerCase() === 'none' || !(analysis.spoken_words ?? '').trim() || analysis.sung) return 'no_speech'
  return showsBurnedInWords(analysis, window) ? 'already_captioned' : null
}

/**
 * ENG-1199 — a montage (or roundup) of several clips: subtitled when any clip has speech, and never
 * when a clip still shows captions burned in (ones its crop took off do not count). ENG-1294: a clip
 * with its own subtitles keeps them and ours are left off over it only (`ownSubtitleSpans`); ours are
 * off altogether only when no clip with speech is left for them. PURE.
 */
export function joinedSubtitleSkipReason(clips: ReadonlyArray<{
  analysis: { language?: string | null; spoken_words?: string | null; sung?: boolean; clutter?: Array<{ kind: string; top: number; bottom: number; from_seconds?: number | null; to_seconds?: number | null }>; subtitles?: TimedBand[] | null } | null | undefined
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
  const bidi = paragraphLines(lines)
  lines.forEach((line, i) => {
    const lineWords = line.split(' ').filter(Boolean)
    const runs = lineWords.map((text, k) => ({ text: k < lineWords.length - 1 ? `${text} ` : text, color: lit !== null && wordIndex + k === lit ? highlight : WHITE }))
    wordIndex += lineWords.length
    const baseline = firstBaseline + i * LINE_HEIGHT
    const base = { text: line, ...bidi[i], x: centreX, boxWidth: band.width, align: 'center' as const, baseline, fontSize: size, fontWeight: 700 }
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
  /**
   * The words are subtitles: shown in the brand's language (`client_workspaces.content_language`),
   * translated when the speech is in another (Andre, 15 Oct); a brand with none set sees them as spoken.
   * Never for a transcript whose words must match the audio (clean edges, moment picks).
   */
  forSubtitles?: boolean
  /** The most this may take, all in (the reel's render must still fit its slot). */
  budgetMs: number
}

export type TranscribeOutcome = { ok: true; words: SpokenWord[]; costs: ReelCostRef[] } | { ok: false; reason: string; costs: ReelCostRef[] }

type Heard = { ok: true; chunks: unknown; costs: ReelCostRef[] } | { ok: false; reason: string; costs: ReelCostRef[] }
type Ask = { service: SupabaseClient; params: TranscribeParams; audioPath: string; language: string | null; timeoutMs: number; fetchImpl: typeof fetch }

/**
 * The window's spoken words with their times. ENG-1317 (Andre, 15 Oct: fal locked us out for a top-up
 * and every reel lost its subtitles) — fal's Whisper first, Whisper through OpenRouter second, then
 * ElevenLabs Scribe v2. The window's audio is cut locally once; fal reads it from our private bucket
 * through a 10-minute signed link, deleted after.
 */
export async function transcribeReelWindow(service: SupabaseClient, params: TranscribeParams, deps: { fetchImpl?: typeof fetch } = {}): Promise<TranscribeOutcome> {
  const binary = ffmpegBinaryPath()
  if (!binary) return { ok: false, reason: 'ffmpeg unavailable', costs: [] }
  const deadline = Date.now() + params.budgetMs
  const left = () => deadline - Date.now()
  if (left() < 5_000) return { ok: false, reason: 'no time left to transcribe', costs: [] }
  // 16 kHz mono WAV: what Whisper hears, and a type the private bucket accepts (it refuses audio/mp4).
  const audioPath = join(params.workDir, 'speech.wav')
  await execFileAsync(binary, ['-hide_banner', '-nostdin', '-y', '-ss', params.startSeconds.toFixed(3), '-t', params.durationSeconds.toFixed(3), '-i', params.clipPath, '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', audioPath], { timeout: Math.max(5_000, Math.min(30_000, left())) })
  const language = params.language && /^[a-z]{2}$/.test(params.language) ? params.language : null
  const vendors: Array<{ name: string; cap: number; ask: (ask: Ask) => Promise<Heard> }> = [
    { name: 'fal', cap: WHISPER_TIMEOUT_MS, ask: askFal },
    { name: 'openrouter', cap: OPENROUTER_TIMEOUT_MS, ask: askOpenRouter },
    { name: 'elevenlabs', cap: SCRIBE_TIMEOUT_MS, ask: askScribe },
  ]
  const costs: ReelCostRef[] = []
  const reasons: string[] = []
  for (const [i, vendor] of vendors.entries()) {
    // Each but the last keeps half of what is left for the ones after it.
    // Whole milliseconds: AbortSignal.timeout refuses a fraction ("59999.5" broke the fallback in a test).
    const timeoutMs = Math.floor(Math.min(vendor.cap, i === vendors.length - 1 ? left() : left() / 2))
    if (timeoutMs < 5_000) { reasons.push(`${vendor.name}: no time left`); break }
    let heard: Heard
    try {
      assertLiveVendorCallsAllowed(vendor.name)
      heard = await vendor.ask({ service, params, audioPath, language, timeoutMs, fetchImpl: deps.fetchImpl ?? fetch })
    } catch (error) {
      heard = { ok: false, reason: (error as Error).message, costs: [] }
    }
    costs.push(...heard.costs)
    if (heard.ok) {
      if (reasons.length) console.warn('[reel-subtitles] transcribed by a fallback', { vendor: vendor.name, skipped: reasons })
      const words = wordsFromWhisper(heard.chunks, 0, params.durationSeconds)
      const brandLanguage = params.forSubtitles && words.length ? await contentLanguageOf(service, params.workspaceId) : null
      if (!brandLanguage) return { ok: true, words, costs }
      const shown = await wordsInLanguage(service, words, brandLanguage, { workspaceId: params.workspaceId, actorUserId: params.ownerUserId, planItemId: params.planItemId, timeoutMs: Math.floor(Math.min(25_000, left())) })
      return { ok: true, words: shown.words, costs: [...costs, ...shown.costs] }
    }
    reasons.push(`${vendor.name}: ${heard.reason}`)
  }
  return { ok: false, reason: `transcription failed: ${reasons.join('; ')}`.slice(0, 900), costs }
}

/** The brand's main language (ISO 639-1), or null when none is set or it cannot be read. */
export async function contentLanguageOf(service: SupabaseClient, workspaceId: string): Promise<string | null> {
  const { data } = await service.from('client_workspaces').select('content_language').eq('id', workspaceId).maybeSingle()
    .then((r) => r, () => ({ data: null }))
  const language = (data as { content_language?: unknown } | null)?.content_language
  return typeof language === 'string' && /^[a-z]{2}$/.test(language) ? language : null
}

/** A line of speech: a finished sentence, a pause, or twelve words ends it. PURE. */
export function speechLines(words: readonly SpokenWord[]): Array<{ start: number; end: number; text: string }> {
  const lines: Array<{ start: number; end: number; text: string }> = []
  let current: SpokenWord[] = []
  const close = () => {
    if (current.length) lines.push({ start: current[0].start, end: current[current.length - 1].end, text: current.map((w) => w.text.trim()).join(' ') })
    current = []
  }
  for (const [i, word] of words.entries()) {
    if (current.length && word.start - words[i - 1].end > 0.7) close()
    current.push(word)
    if (/[.!?…。！？]["')\]]*$/.test(word.text.trim()) || current.length >= 12) close()
  }
  close()
  return lines
}

/** A translated line's words, spread over the line's own time by their length. PURE. */
export function spreadLine(text: string, start: number, end: number): SpokenWord[] {
  const parts = text.split(/\s+/).filter(Boolean)
  const total = parts.reduce((n, p) => n + p.length + 1, 0)
  let at = start
  return parts.map((part) => {
    const span = ((end - start) * (part.length + 1)) / total
    const word = { text: part, start: at, end: at + span }
    at += span
    return word
  })
}

/**
 * The words in the brand's language (Andre, 15 Oct: a Malay talk in an English brand's reel showed
 * Malay subtitles). Lines already in it are kept as heard, times and all; others are translated line by
 * line, each line's words spread over its own time. Never fails: the words as heard when it cannot.
 */
export async function wordsInLanguage(
  service: SupabaseClient,
  words: SpokenWord[],
  language: string,
  ctx: { workspaceId: string; actorUserId: string | null; planItemId?: string | null; timeoutMs: number; call?: typeof callOpenRouterWithFinishReason },
): Promise<{ words: SpokenWord[]; costs: ReelCostRef[] }> {
  const name = CONTENT_LANGUAGE_NAMES[language]
  if (!name || ctx.timeoutMs < 5_000) return { words, costs: [] }
  const lines = speechLines(words)
  try {
    const completion = await (ctx.call ?? callOpenRouterWithFinishReason)(
      [
        `You turn a video's spoken subtitles into ${name}.`,
        `If the lines are already in ${name}, answer {"already": true}.`,
        `Otherwise translate each line into short, natural spoken ${name}, keeping names as said, and answer {"already": false, "lines": ["…", …]} with exactly ${lines.length} lines, in order.`,
        'Answer JSON only.',
      ].join('\n'),
      lines.map((l, i) => `${i + 1}. ${l.text}`).join('\n'),
      { model: GEMINI_FLASH_MODEL, temperature: 0, maxTokens: 2_000, responseFormat: { type: 'json_object' }, timeout: ctx.timeoutMs, maxRetries: 0, tag: 'reel.subtitles-translate', workspaceId: ctx.workspaceId },
    )
    const recorded = await recordOpenRouterCost(service, { workspaceId: ctx.workspaceId, actorUserId: ctx.actorUserId, operation: 'reel_subtitles_translate', completion, planItemId: ctx.planItemId ?? null }).catch(() => ({ recorded: false as const }))
    const costs: ReelCostRef[] = [{ provider: 'openrouter', externalId: completion.requestId ?? null, costUsd: completion.costUsd ?? null, recorded: recorded.recorded }]
    const reply = completion.finishReason === 'stop' ? parseAIResponse(completion.content) as { already?: unknown; lines?: unknown } | null : null
    if (!reply || reply.already === true) return { words, costs }
    const said = Array.isArray(reply.lines) ? reply.lines.filter((l): l is string => typeof l === 'string') : []
    if (said.length !== lines.length) {
      console.warn('[reel-subtitles] translation did not fit the lines; subtitles as heard', { language, lines: lines.length, got: said.length })
      return { words, costs }
    }
    return { words: lines.flatMap((line, i) => spreadLine(said[i], line.start, line.end)), costs }
  } catch (error) {
    console.warn('[reel-subtitles] translation failed; subtitles as heard', { language, error: (error as Error).message })
    return { words, costs: [] }
  }
}

/**
 * ENG-1317 — a garbled Whisper answer (staging check, 15 Oct: "The President President Trump", four
 * words inside 0.08 s of a 20 s clip): most words a blink long, or one word said again and again. PURE.
 */
export function garbledWords(words: readonly SpokenWord[]): boolean {
  if (words.length < 3) return false
  const blinks = words.filter((w) => w.end - w.start < 0.04).length
  const norm = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
  const repeats = words.filter((w, i) => i > 0 && norm(w.text) !== '' && norm(w.text) === norm(words[i - 1].text)).length
  return blinks / words.length > 0.5 || repeats / words.length > 0.25
}

/** A vendor's reply, in its own words, for the reason a failure gives. */
async function failure(res: Response): Promise<string> {
  const body = await res.text().catch(() => '')
  return `HTTP ${res.status}${body ? ` (${body.replace(/\s+/g, ' ').slice(0, 200)})` : ''}`
}

/** Whisper large-v3 through OpenRouter, the audio inline. Billed only when it answers (its reported cost). */
async function askOpenRouter({ service, params, audioPath, language, timeoutMs, fetchImpl }: Ask): Promise<Heard> {
  const key = process.env.OPENROUTER_API_KEY
  if (!key) return { ok: false, reason: 'OPENROUTER_API_KEY is not configured', costs: [] }
  if (params.durationSeconds > OPENROUTER_MAX_AUDIO_SECONDS) return { ok: false, reason: 'too long to send inline', costs: [] }
  let res: Response
  try {
    res = await fetchImpl('https://openrouter.ai/api/v1/audio/transcriptions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: OPENROUTER_WHISPER_MODEL,
        input_audio: { data: (await readFile(audioPath)).toString('base64'), format: 'wav' },
        response_format: 'verbose_json',
        timestamp_granularities: ['word'],
        ...(language ? { language } : {}),
        provider: { order: OPENROUTER_WHISPER_PROVIDERS, allow_fallbacks: false },
      }),
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch (error) {
    // It may have reached the provider and been billed: recorded at the rate.
    return { ok: false, reason: (error as Error).message, costs: [await recordSubtitleCost(service, params, 'openrouter', params.durationSeconds * OPENROUTER_USD_PER_AUDIO_SECOND, 'rate_table')] }
  }
  if (!res.ok) return { ok: false, reason: await failure(res), costs: [] }
  const payload = await res.json().catch(() => null) as { words?: unknown; usage?: { cost?: unknown } } | null
  const reported = typeof payload?.usage?.cost === 'number' ? payload.usage.cost : null
  const costs = [await recordSubtitleCost(service, params, 'openrouter', reported ?? params.durationSeconds * OPENROUTER_USD_PER_AUDIO_SECOND, reported == null ? 'rate_table' : 'reported')]
  if (!payload || !Array.isArray(payload.words)) return { ok: false, reason: 'no word timings in the reply', costs }
  const chunks = (payload.words as Array<{ word?: unknown; start?: unknown; end?: unknown }>).map((w) => ({ text: w.word, timestamp: [w.start, w.end] }))
  // The raw times: wordsFromWhisper stretches every word to 0.05 s, which would hide the blinks.
  const raw = (payload.words as Array<{ word?: unknown; start?: unknown; end?: unknown }>).map((w) => ({ text: String(w.word ?? ''), start: Number(w.start), end: Number(w.end) }))
  if (garbledWords(raw)) return { ok: false, reason: 'garbled words', costs }
  return { ok: true, chunks, costs }
}

/** fal's Whisper (word chunks), reading the audio from our private bucket. */
async function askFal({ service, params, audioPath, language, timeoutMs, fetchImpl }: Ask): Promise<Heard> {
  const key = process.env.FAL_KEY
  if (!key) return { ok: false, reason: 'FAL_KEY is not configured', costs: [] }
  const objectPath = `subtitle-audio/${params.workspaceId}/${randomUUID()}.wav`
  const { error: uploadError } = await service.storage.from(AUDIO_BUCKET).upload(objectPath, await readFile(audioPath), { contentType: 'audio/wav', upsert: false })
  if (uploadError) return { ok: false, reason: `audio upload failed: ${uploadError.message}`, costs: [] }
  try {
    const { data: signed, error: signError } = await service.storage.from(AUDIO_BUCKET).createSignedUrl(objectPath, 600)
    if (signError || !signed?.signedUrl) return { ok: false, reason: 'audio link could not be signed', costs: [] }
    let res: Response
    try {
      res = await fetchImpl('https://fal.run/fal-ai/whisper', {
        method: 'POST',
        headers: { Authorization: `Key ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ audio_url: signed.signedUrl, task: 'transcribe', chunk_level: 'word', ...(language ? { language } : {}) }),
        signal: AbortSignal.timeout(timeoutMs),
      })
    } catch (error) {
      // A call that may have reached fal is recorded whatever happened to it: it may have been billed.
      return { ok: false, reason: (error as Error).message, costs: [await recordSubtitleCost(service, params, 'fal', params.durationSeconds * WHISPER_USD_PER_AUDIO_SECOND, 'rate_table')] }
    }
    const costs = [await recordSubtitleCost(service, params, 'fal', params.durationSeconds * WHISPER_USD_PER_AUDIO_SECOND, 'rate_table')]
    // ENG-1317 — the vendor's own words, so a failure says why (staging, 15 Oct: "User is locked. Reason: TOP_UP").
    if (!res.ok) return { ok: false, reason: await failure(res), costs }
    const payload = await res.json().catch(() => null) as { chunks?: unknown } | null
    if (!payload) return { ok: false, reason: 'unreadable reply', costs }
    return { ok: true, chunks: payload.chunks, costs }
  } finally {
    await service.storage.from(AUDIO_BUCKET).remove([objectPath]).then(() => undefined, () => undefined)
  }
}

/** ElevenLabs Scribe v2, the audio uploaded. The last resort: its own monthly plan, not a prepaid balance. */
async function askScribe({ service, params, audioPath, language, timeoutMs, fetchImpl }: Ask): Promise<Heard> {
  const key = process.env.ELEVENLABS_API_KEY
  if (!key) return { ok: false, reason: 'ELEVENLABS_API_KEY is not configured', costs: [] }
  const form = new FormData()
  form.append('model_id', 'scribe_v2')
  form.append('timestamps_granularity', 'word')
  form.append('tag_audio_events', 'false')
  if (language) form.append('language_code', language)
  form.append('file', new Blob([new Uint8Array(await readFile(audioPath))], { type: 'audio/wav' }), 'speech.wav')
  const rate = params.durationSeconds * SCRIBE_USD_PER_AUDIO_SECOND
  let res: Response
  try {
    res = await fetchImpl('https://api.elevenlabs.io/v1/speech-to-text', { method: 'POST', headers: { 'xi-api-key': key }, body: form, signal: AbortSignal.timeout(timeoutMs) })
  } catch (error) {
    return { ok: false, reason: (error as Error).message, costs: [await recordSubtitleCost(service, params, 'elevenlabs', rate, 'rate_table')] }
  }
  if (!res.ok) return { ok: false, reason: await failure(res), costs: [] }
  const costs = [await recordSubtitleCost(service, params, 'elevenlabs', rate, 'rate_table')]
  const payload = await res.json().catch(() => null) as { words?: unknown } | null
  if (!payload || !Array.isArray(payload.words)) return { ok: false, reason: 'no word timings in the reply', costs }
  const words = (payload.words as Array<{ text?: unknown; start?: unknown; end?: unknown; type?: unknown }>).filter((w) => w.type == null || w.type === 'word')
  return { ok: true, chunks: words.map((w) => ({ text: w.text, timestamp: [w.start, w.end] })), costs }
}

async function recordSubtitleCost(service: SupabaseClient, params: TranscribeParams, provider: ReelCostRef['provider'], usd: number, basis: 'rate_table' | 'reported'): Promise<ReelCostRef> {
  const costUsd = Number(usd.toFixed(6))
  const { error } = await service.from('workspace_cost_ledger').insert({
    client_workspace_id: params.workspaceId,
    actor_user_id: params.ownerUserId,
    provider,
    operation: 'reel_subtitles',
    cost_usd: costUsd,
    external_id: params.externalId,
    ...ledgerLinkColumns(params),
    units: { audio_seconds: Number(params.durationSeconds.toFixed(2)) },
    basis,
  })
  const recorded = !error || error.code === '23505'
  if (!recorded) console.warn('[reel-subtitles] cost ledger write failed:', error?.message)
  return { provider, externalId: params.externalId, costUsd, recorded }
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
  avoid?: {
    boxes: readonly ReelBox[]
    bands: ReadonlyArray<{ top: number; bottom: number }>
    /** ENG-1338 — bands shown only for a while (the track's seconds): a cue said then stays off them. */
    timed?: ReadonlyArray<{ top: number; bottom: number; from: number; to: number }>
  }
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
  const placed = params.layout ? cues.map(() => band) : cueBands(cues, band, params.avoid?.boxes ?? [], params.avoid?.bands ?? [], params.avoid?.timed ?? [])
  if (!placed.some(Boolean)) return { listPath: null, reason: 'no_clear_band' }
  // The track covers every band a cue sits in; each cue is drawn in its own band within it.
  const used = placed.filter((b): b is ReelBox => Boolean(b))
  const top = Math.min(...used.map((b) => b.y))
  const track: ReelBox = { ...band, y: top, height: Math.max(...used.map((b) => b.y + b.height)) - top }
  const frames = subtitleFrames(cues, params.recipe.style).filter((frame) => placed[frame.cue])
  const pngs: Buffer[] = []
  for (const frame of frames) {
    const own = placed[frame.cue]!
    const png = await drawSubtitleFrame(cues[frame.cue], frame.lit, params.recipe, params.colors, own, fontPx)
    pngs.push(own.y === track.y && own.height === track.height ? png : await sharp(png).extend({ top: own.y - track.y, bottom: track.y + track.height - own.y - own.height, background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer())
  }
  const listPath = await writeSubtitleTrack(frames, pngs, track, params.durationSeconds, params.workDir)
  return { listPath, y: track.y, cues: used.length, spans: subtitleSpans(cues.filter((_, i) => placed[i])) }
}

/**
 * ENG-1338 — each cue's band: the track's own, unless a band of the clip's own words shown only for a
 * while (a one-second headline card) is on screen during the cue and in the way. Then the lowest band
 * clear of it and of everything else, the same height; none: the cue is left out while it shows
 * (Andre's ticket: "move them clear of it, or leave them off while that text is on screen"). PURE.
 */
export function cueBands(
  cues: readonly SubtitleCue[],
  band: ReelBox,
  boxes: readonly ReelBox[],
  bands: ReadonlyArray<{ top: number; bottom: number }>,
  timed: ReadonlyArray<{ top: number; bottom: number; from: number; to: number }>,
): Array<ReelBox | null> {
  return cues.map((cue) => {
    const showing = timed.filter((t) => t.from < cue.end && t.to > cue.start)
    if (!showing.some((t) => verticalOverlap(band, t) > 0)) return band
    return clearSubtitleBand(boxes, [...bands, ...showing], band.height)
  })
}
