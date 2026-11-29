/**
 * ENG-1282 (Q5) — a clip from a LONG YouTube video (an interview, a keynote): its transcript says
 * where the story is told, a small model picks those 20–40 seconds, and only that part is downloaded.
 * The whole-video downloader charges for every second (a 60-minute keynote: about $1.60), so long
 * videos were skipped.
 *
 * Measured 13 Oct (ENG-1282 comment):
 *  - transcript (`starvibe/youtube-video-transcript`): timed lines `{start, end, text}`, ~0.5¢;
 *  - section (`utils/youtube-video-downloader`, `timeframe`): an exact 36 s cut of a 1h43m keynote
 *    for 2.3¢ (the cost follows the clip). A US residential proxy works; "480" can be missing (no JS
 *    runtime in the actor), so 1080 is asked first and "best" after. One run in four hung: each is
 *    bounded and a hang is "no clip".
 *
 * Measured 15 Oct: every set quality (1080, 720, 480, 360) now comes back with no file ("No supported
 * JavaScript runtime… Requested format is not available"); "best" still works — a 30 s section of a
 * 4K talk was a 6.5 MB 4K AV1 file, 43 s and 6¢. So "best" is asked first (1080 after, should it come
 * back), and its copy is turned into ≤1080p H.264 once, here.
 *
 * Every run and model call is recorded in the cost ledger under its own operation name.
 */
import { execFile } from 'node:child_process'
import { rename, rm, stat } from 'node:fs/promises'
import { promisify } from 'node:util'

import type { SupabaseClient } from '@supabase/supabase-js'

import { GEMINI_VIDEO_CUT_MODEL, GEMINI_VIDEO_MODEL, callOpenRouterWithFinishReason, parseAIResponse } from '@/lib/ai/openrouter'
import { recordOpenRouterCost } from '@/lib/ai/openrouter-cost-ledger'
import { isDeadModelPinError } from '@/lib/agent/watch-video'
import { ffmpegBinaryPath, probeMedia } from '@/lib/clip-reel/compose-seventy-thirty'
import type { CostSink } from '@/lib/clip-reel/fetch-instagram-clip'
import { recordApifyCost } from '@/lib/clip-reel/fetch-instagram-clip'
import { downloadBoundedVideo } from '@/lib/net/download-bounded-video'
import { reportOpsAlert } from '@/lib/ops/report-ops-alert'

import { fetchDatasetItems, fetchRunLog, isApifyConfigured, runActorBounded } from './apify'
import { youtubeVideoId, type YouTubeDownload } from './youtube-clips'
export { YOUTUBE_LONG_MAX_SECONDS } from './youtube-clips'

export const YOUTUBE_TRANSCRIPT_ACTOR = 'starvibe/youtube-video-transcript'
/**
 * ENG-1967 (prod, 7 Nov 2026 from ~01:50 UTC) — the transcript actor answered SUCCEEDED with
 * `status: "error"`, `error_category: "all_proxies_exhausted"` and an empty transcript for hours, so every
 * YouTube reel and trailer failed at planning ("It has no transcript…"). A second transcript actor is
 * asked when the first gives no usable transcript (~1¢ a run, measured 7 Nov: 2,410 lines for a 71-min
 * podcast the first actor could not read).
 */
export const YOUTUBE_TRANSCRIPT_FALLBACK_ACTOR = 'pintostudio/youtube-transcript-scraper'
/** The fallback actor takes one of these language codes; anything else is asked in English. */
const FALLBACK_TRANSCRIPT_LANGUAGES = new Set(['en', 'ms', 'id', 'ar', 'fr', 'de', 'es', 'pt', 'it', 'ja', 'ko', 'zh', 'ru', 'hi', 'ta', 'ur', 'tr', 'vi', 'th', 'nl'])
/** What the operator reads when the transcript services are down rather than the video having none. */
export const TRANSCRIPT_SERVICE_DOWN_REASON = "YouTube's transcript service isn't answering right now, so its moments couldn't be found. Try again in a few minutes."
export const YOUTUBE_SECTION_ACTOR = 'utils/youtube-video-downloader'
/** The section downloader's build, measured 13 Oct. */
export const YOUTUBE_SECTION_BUILD = '0.0.14'
export const YOUTUBE_TRANSCRIPT_OPERATION = 'styled_youtube_transcript'
export const YOUTUBE_MOMENT_OPERATION = 'styled_youtube_moment'
export const YOUTUBE_SECTION_OPERATION = 'styled_youtube_section'
const MOMENT_MIN_SECONDS = 15
const MOMENT_MAX_SECONDS = 45
/**
 * Asked either side of the moment: a stream cut lands on a keyframe; the watch step trims exactly.
 * ENG-1317 — room for the moment's first and last sentences to be whole (the transcript's line times
 * are rounded to whole seconds, and a sentence may run on past them).
 */
export const SECTION_MARGIN_SECONDS = 8
const TRANSCRIPT_MAX_CHARS = 60_000
const APIFY_FILE_HOSTS = ['api.apify.com'] as const

/**
 * ENG-1836 — the most one section run may be charged. A CEILING, not the price: the actor bills per
 * started minute of the section (4K 6.5¢/min), so a 1–2 minute part still costs 6.5–13¢. It must stay
 * above the actor's own `minimalMaxTotalChargeUsd`, which it raised from under 0.25 to 0.33–0.34 on
 * 2 Nov 2026 16:15 UTC — and every long-YouTube reel then failed with "Maximum cost per run is less
 * than the allowed minimum of $0.34" (Aurum, 3 Nov 00:04 MYT).
 *
 * ENG-1922 — on 5 Nov 2026 00:38 UTC it raised that minimum to $5.00 (prices unchanged: 4K is still
 * 6.5¢ per started minute), and every video still and long-YouTube reel failed to start. Andre's call
 * (5 Nov): the cap is $5, with no extra guard.
 */
export const YOUTUBE_SECTION_MAX_CHARGE_USD = 5
/**
 * ENG-1836 — the most one section run is waited for. Staging, 2 Nov: two runs of a 4K podcast section
 * were aborted at the old 90 s while still downloading (YouTube took 13–59 s just to hand over the
 * stream), and 2 Nov's successful runs took 16–169 s. Still bounded by the caller's deadline, less the
 * download and shrink it reserves after the run, so a slot never runs longer than before.
 */
export const SECTION_RUN_MAX_WAIT_MS = 150_000
/**
 * The highest floor a refused run is retried at without anyone deciding to (the next price change).
 * ENG-1922 — the same $5 Andre allowed: a minimum above it needs a new decision.
 */
export const CHARGE_FLOOR_RETRY_MAX_USD = 5

/** "…less than the allowed minimum of $0.34" → 0.34; anything else → null. PURE. */
export function chargeMinimumFrom(error: unknown): number | null {
  const message = error instanceof Error ? error.message : String(error ?? '')
  const m = /allowed minimum of \$\s*(\d+(?:\.\d+)?)/i.exec(message)
  const floor = m ? Number(m[1]) : NaN
  return Number.isFinite(floor) && floor > 0 ? floor : null
}

/**
 * ENG-1836 — start a run at `cap`; if Apify refuses it because the actor's minimum is above `cap`, start
 * it ONCE more at that minimum, when it is at most {@link CHARGE_FLOOR_RETRY_MAX_USD}. A refused start
 * is never charged, so the retry cannot pay twice. Anything else throws as before.
 */
export async function startWithChargeFloor<T>(start: (cap: number) => Promise<T>, cap: number): Promise<T> {
  try {
    return await start(cap)
  } catch (error) {
    const floor = chargeMinimumFrom(error)
    if (floor === null || floor <= cap || floor > CHARGE_FLOOR_RETRY_MAX_USD) throw error
    console.warn(`[youtube-moment] the section actor's minimum charge is now $${floor} (cap $${cap}); retrying at it`)
    return start(Math.ceil(floor * 100) / 100)
  }
}

export interface TranscriptLine { start: number; end: number; text: string }
export interface YouTubeMoment { startSeconds: number; endSeconds: number; quote: string }

/** The transcript actor's rows → timed lines, in order. PURE. */
export function transcriptLines(items: readonly unknown[]): TranscriptLine[] {
  const row = items[0] as { transcript?: unknown } | undefined
  const raw = Array.isArray(row?.transcript) ? row!.transcript as unknown[] : []
  return raw.flatMap((part) => {
    const p = part as { start?: unknown; end?: unknown; duration?: unknown; text?: unknown }
    const start = Number(p.start)
    const end = Number.isFinite(Number(p.end)) ? Number(p.end) : start + Number(p.duration)
    const text = typeof p.text === 'string' ? p.text.replace(/\s+/g, ' ').trim() : ''
    // "♪ ♪", "[Music]", "(Applause)" say nothing: a moment is never picked from them.
    const noise = /^[\s♪]*([[(](music|applause|laughter|cheering)[\])])?[\s♪]*$/i.test(text)
    return Number.isFinite(start) && Number.isFinite(end) && end > start && text && !noise ? [{ start, end, text }] : []
  })
}

/** ENG-1967 — the fallback actor's rows (`[{ data: [{ start, dur, text }] }]`, times as strings) → timed lines. PURE. */
export function fallbackTranscriptLines(items: readonly unknown[]): TranscriptLine[] {
  const row = items[0] as { data?: unknown } | undefined
  const raw = Array.isArray(row?.data) ? row!.data as unknown[] : []
  return transcriptLines([{ transcript: raw.map((part) => {
    const p = part as { start?: unknown; dur?: unknown; text?: unknown }
    return { start: p.start, duration: p.dur, text: p.text }
  }) }])
}

/** ENG-1967 — the first actor's row says the service itself failed (not that the video has no captions). PURE. */
export function transcriptServiceFailed(items: readonly unknown[]): boolean {
  const row = items[0] as { status?: unknown; error_category?: unknown } | undefined
  return row?.status === 'error' && typeof row.error_category === 'string' && !/no_transcript|transcript_disabled|not_available|language_not_available/i.test(row.error_category)
}

/** Seconds, as the model answers in them (an "m:ss" past an hour was misread, review of #1654). */
const stamp = (s: number) => `${Math.round(s)}s`

/**
 * ENG-1878 — the words of an operator's ask that say nothing about where its story is said: the ask
 * itself ("make a reel from the moment in this podcast where they talk about…") and the commonest words.
 */
const ASK_FILLER = new Set([
  'the', 'and', 'for', 'with', 'from', 'this', 'that', 'they', 'them', 'their', 'there', 'have', 'has', 'had', 'are', 'was', 'were',
  'about', 'where', 'when', 'what', 'which', 'who', 'how', 'into', 'out', 'its', 'our', 'you', 'your', 'will', 'just', 'some',
  'make', 'made', 'reel', 'video', 'clip', 'short', 'moment', 'moments', 'part', 'podcast', 'episode', 'interview', 'talk', 'talks',
  'say', 'says', 'said', 'second', 'seconds', 'minute', 'minutes', 'one', 'please',
])

/**
 * ENG-1878 — a word's stem, so "competition" finds "competitors" and "claiming" finds "claim": its first
 * six letters, or the whole of a shorter word less a plural "s". Digits are kept whole. PURE.
 */
export function wordStem(word: string): string {
  if (/^\p{N}+$/u.test(word)) return word
  if (word.length > 6) return word.slice(0, 6)
  return word.length > 3 && word.endsWith('s') ? word.slice(0, -1) : word
}

/**
 * The lines the model reads: all of them when they fit; else the parts that best tell the story,
 * wherever they are. A line scores by the story's words it says, a rare word (and a two-word phrase
 * of the story, "apple intelligence") far above a common one ("apple", "iphone"); the best lines and
 * two minutes around each are kept, in time order (staging, 13 Oct: a keynote's first hour filled the
 * budget and the moment, at 66 min, was never read). PURE.
 */
export function linesToRead(lines: readonly TranscriptLine[], story: string): TranscriptLine[] {
  const size = (ls: readonly TranscriptLine[]) => ls.reduce((n, l) => n + l.text.length + 10, 0)
  if (size(lines) <= TRANSCRIPT_MAX_CHARS) return [...lines]
  // ENG-1878 (prod, 4 Nov: "founders claiming they have no competition" — the speaker said "80% companies
  // will say, I have no competitors"; no exact word in common, and "they", "have", "the" filled the
  // budget, so the moment was never read) — words are matched by their stem, and the ask's own filler
  // ("the podcast moment about…") counts for nothing.
  const stems = (t: string) => ` ${(t.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).map(wordStem).join(' ')} `
  const storyStems = (story.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []).filter((w) => !ASK_FILLER.has(w)).map(wordStem)
  const words = Array.from(new Set(storyStems))
  const phrases = Array.from(new Set(storyStems.slice(1).map((w, i) => `${storyStems[i]} ${w}`)))
  const said = lines.map((l) => stems(l.text))
  // A word said in fewer lines tells more about where the story is.
  const weight = (term: string) => Math.log((lines.length + 1) / (1 + said.filter((t) => t.includes(` ${term} `)).length))
  const weights = new Map([...words, ...phrases].map((term) => [term, weight(term) * (term.includes(' ') ? 3 : 1)]))
  const scored = said.map((text, i) => ({ i, score: [...weights].reduce((sum, [term, w]) => sum + (text.includes(` ${term} `) ? Math.max(0, w) : 0), 0) }))
    .filter((x) => x.score > 0).sort((a, b) => b.score - a.score)
  const keep = new Set<number>()
  let chars = 0
  for (const { i } of scored) {
    const around = lines.map((l, k) => ({ l, k })).filter(({ l }) => Math.abs(l.start - lines[i].start) <= 60 && !keep.has(lines.indexOf(l)))
    const extra = around.reduce((n, { l }) => n + l.text.length + 10, 0)
    if (chars + extra > TRANSCRIPT_MAX_CHARS) continue
    for (const { k } of around) keep.add(k)
    chars += extra
  }
  const picked = lines.filter((_, k) => keep.has(k))
  return picked.length ? picked : linesFromStart(lines)
}

function linesFromStart(lines: readonly TranscriptLine[]): TranscriptLine[] {
  const picked: TranscriptLine[] = []
  let chars = 0
  for (const line of lines) {
    if (chars + line.text.length + 10 > TRANSCRIPT_MAX_CHARS) break
    picked.push(line)
    chars += line.text.length + 10
  }
  return picked
}

/**
 * The model's ask: the timed transcript and the story. ENG-1382 — `highlight`: a video the operator
 * pasted whole (a full event on X), whose best moment is wanted; the ask and the post's words guide it. PURE.
 */
export function momentPrompt(lines: readonly TranscriptLine[], story: string, options: { highlight?: boolean } = {}): { system: string; user: string } {
  const transcript = linesToRead(lines, story).map((line) => `[${stamp(line.start)}] ${line.text}\n`).join('')
  if (options.highlight) {
    return {
      system: [
        'You pick the strongest moment of a long video (a full event, a keynote, an interview) that an editor pasted, for a short highlight video.',
        `Pick ${MOMENT_MIN_SECONDS + 5}–${MOMENT_MAX_SECONDS - 5} seconds: the reveal, the key announcement or claim, the most striking line — not an intro, a countdown, small talk, a sponsor read or applause. If the ask or the post names a part, pick from that part.`,
        'The transcript may be in any language: pick by what is said.',
        'Answer JSON only: {"start": seconds, "end": seconds, "quote": "words said inside that window, copied exactly from the transcript, in its own language"}.',
        'If nothing in the transcript is worth a highlight, answer {"start": null, "end": null, "quote": ""}.',
      ].join('\n'),
      user: `The ask and the post's own words: "${story.slice(0, 600)}"\n\nThe transcript (each line starts with its time in seconds; "…" between parts left out):\n${transcript}`,
    }
  }
  return {
    system: [
      'You pick the moment of a long video (an interview, a keynote, a talk) that tells one news story, for a short news video.',
      `Pick ${MOMENT_MIN_SECONDS + 5}–${MOMENT_MAX_SECONDS - 5} seconds where the story itself is said or shown: the announcement, the claim, the answer — not an intro, a joke, a sponsor read or applause.`,
      'The transcript may be in any language (Malay, Arabic…): pick by what is said, whatever the language of the story.',
      'Answer JSON only: {"start": seconds, "end": seconds, "quote": "words said inside that window, copied exactly from the transcript, in its own language"}.',
      'If the transcript never tells this story, answer {"start": null, "end": null, "quote": ""}.',
    ].join('\n'),
    user: `The story: "${story.slice(0, 300)}"\n\nThe transcript (each line starts with its time in seconds; "…" between parts left out):\n${transcript}`,
  }
}

/**
 * The model's moment, only when it holds: a window of a usable length inside the transcript whose
 * quote is really said in it (a moment it made up is no moment). PURE.
 */
export function readMoment(raw: unknown, lines: readonly TranscriptLine[]): YouTubeMoment | null {
  const reply = raw as { start?: unknown; end?: unknown; quote?: unknown } | null
  const start = Number(reply?.start)
  const end = Number(reply?.end)
  const quote = typeof reply?.quote === 'string' ? reply.quote.trim() : ''
  if (!Number.isFinite(start) || !Number.isFinite(end) || !quote) return null
  const seconds = end - start
  if (start < 0 || seconds < MOMENT_MIN_SECONDS || seconds > MOMENT_MAX_SECONDS) return null
  const last = lines[lines.length - 1]
  if (!last || end > last.end + 5) return null
  const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, ' ').replace(/\s+/g, ' ').trim()
  const said = norm(lines.filter((l) => l.end > start - 2 && l.start < end + 2).map((l) => l.text).join(' '))
  const words = norm(quote).split(' ').filter(Boolean)
  // At least the first six words of the quote (and never fewer than three), in order, are said inside the window.
  if (words.length < 3 || !said.includes(words.slice(0, Math.min(6, words.length)).join(' '))) return null
  return { startSeconds: Math.round(start), endSeconds: Math.round(end), quote: quote.slice(0, 300) }
}

/** Where a section asked for a window starts in the video (the margin before it, never below 0). PURE. */
export function sectionStartSeconds(window: Pick<YouTubeMoment, 'startSeconds'>): number {
  return Math.max(0, window.startSeconds - SECTION_MARGIN_SECONDS)
}

/** "HH:MM:SS-HH:MM:SS" for the downloader, with the margin either side. PURE. */
export function sectionTimeframe(moment: Pick<YouTubeMoment, 'startSeconds' | 'endSeconds'>, marginSeconds = SECTION_MARGIN_SECONDS): string {
  const hms = (s: number) => [Math.floor(s / 3600), Math.floor((s % 3600) / 60), Math.floor(s % 60)].map((n) => String(n).padStart(2, '0')).join(':')
  return `${hms(Math.max(0, moment.startSeconds - marginSeconds))}-${hms(moment.endSeconds + marginSeconds)}`
}

/** Time each step needs before it starts (measured: a 36 s section ran 42 s; its file lands in ~5 s). */
const DOWNLOAD_NEEDS_MS = 10_000
/**
 * A "best" copy can be 4K AV1, decoded again at every later step: one pass to 1080p H.264 instead.
 * Measured 15 Oct with the functions' own Linux build (dav1d) on ONE core: a 30 s 4K section takes
 * 27 s just to decode, 55 s to convert at "ultrafast" (86 s at "veryfast"); on staging a 41 s section
 * was cut off after ~80 s. The reel worker runs with 3009 MB (~1.7 cores, vercel.json) for it.
 */
const SHRINK_NEEDS_MS = 60_000
const SECTION_NEEDS_MS = 55_000 + DOWNLOAD_NEEDS_MS + SHRINK_NEEDS_MS
/** A copy whose short edge is under this is tried again while there is time (a 360p fallback looks blurred). */
const GOOD_SHORT_EDGE = 720
const PICK_NEEDS_MS = 15_000
const TRANSCRIPT_MIN_WAIT_MS = 20_000
/** The least a long video's moment needs, start to file (the caller's gate). */
export const YOUTUBE_MOMENT_MIN_MS = TRANSCRIPT_MIN_WAIT_MS + PICK_NEEDS_MS + SECTION_NEEDS_MS

async function escalate(sink: CostSink | undefined, run: { runId: string; status: string; costUsd: number | null }, step: string): Promise<YouTubeDownload> {
  if (sink) {
    await reportOpsAlert(sink.service as SupabaseClient, {
      kind: 'youtube_download_indeterminate',
      dedupeKey: run.runId,
      message: `A YouTube ${step} run for a long video ended in an unknown state (${run.status}); its cost may be higher than recorded.`,
      context: { runId: run.runId, status: run.status, workspaceId: sink.workspaceId, step },
    }).catch(() => undefined)
  }
  return { ok: false, code: 'vendor_error', reason: `The YouTube ${step} ended in an unknown state.`, runId: run.runId, costUsd: run.costUsd }
}

/** Whether a downloaded copy is turned into 1080p H.264 first: bigger than 1080p, or AV1. PURE. */
export function needsShrink(probed: { videoCodec: string | null; width: number | null; height: number | null }): boolean {
  if (probed.width == null || probed.height == null) return false
  return probed.videoCodec === 'av1' || Math.max(probed.width, probed.height) > 1920 || Math.min(probed.width, probed.height) > 1080
}

/** ffmpeg's arguments for that pass: the long edge at most 1920, the short at most 1080, never upscaled. PURE. */
export function shrinkArgs(input: string, output: string): string[] {
  const fit = "scale=w='if(gte(iw,ih),min(1920,iw),min(1080,iw))':h='if(gte(iw,ih),min(1080,ih),min(1920,ih))':force_original_aspect_ratio=decrease:force_divisible_by=2:flags=fast_bilinear"
  // No pixel format is forced: a 10-bit HDR source stays 10-bit and tagged, for the later steps' tone mapping.
  // The fastest settings: every later step encodes again, so this copy only needs to be clean, not small.
  return ['-hide_banner', '-loglevel', 'error', '-y', '-i', input, '-vf', fit, '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '18', '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', output]
}

const execFileAsync = promisify(execFile)

export type Shrunk = { ok: true; bytes: number } | { ok: false; reason: string }

/** `force` (ENG-1340): converted whatever it is, e.g. a copy that came in another container (MKV). */
export async function shrinkSection(path: string, timeoutMs: number, options: { force?: boolean } = {}): Promise<Shrunk> {
  const probed = await probeMedia(path).catch(() => null)
  // A copy that must change container is never passed on unread (ENG-1340 review).
  if (!probed && options.force) return { ok: false, reason: 'its copy could not be read to convert it' }
  if (!probed || (!options.force && !needsShrink(probed))) return { ok: true, bytes: (await stat(path)).size }
  const binary = ffmpegBinaryPath()
  if (!binary) return { ok: false, reason: 'ffmpeg is not available to convert it' }
  const out = `${path}.1080.mp4`
  // Only the container is wrong (H.264 at 1080p or less): copied into an MP4, not encoded again.
  const remux = !needsShrink(probed) && probed.videoCodec === 'h264'
  const args = remux ? ['-hide_banner', '-loglevel', 'error', '-y', '-i', path, '-c:v', 'copy', '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', out] : shrinkArgs(path, out)
  const startedAt = Date.now()
  const run = async (argv: string[], ms: number) => {
    await execFileAsync(binary, argv, { timeout: ms, maxBuffer: 4 * 1024 * 1024 })
    await rename(out, path)
    return { ok: true as const, bytes: (await stat(path)).size }
  }
  try {
    return await run(args, timeoutMs)
  } catch (error) {
    await rm(out, { force: true }).catch(() => undefined)
    const failed = error as { killed?: boolean; stderr?: string }
    console.error('[youtube-moment] shrink failed', { probed, remux, killed: failed.killed, stderr: failed.stderr?.slice(-1500) })
    const big = Math.max(probed.width ?? 0, probed.height ?? 0) > 1920
    if (failed.killed) return { ok: false, reason: `converting its ${big ? '4K ' : ''}copy took too long` }
    // ENG-1340 (staging, 16 Oct) — a VP9 MKV section failed in x264 with "Invalid argument" on the
    // functions' build: once more with every frame made plain 8-bit 4:2:0 at a constant rate, its
    // timestamps rebuilt, while the time allows.
    const leftMs = timeoutMs - (Date.now() - startedAt)
    if (leftMs < 20_000) return { ok: false, reason: 'its copy could not be converted' }
    try {
      return await run(safeShrinkArgs(path, out), leftMs)
    } catch (again) {
      await rm(out, { force: true }).catch(() => undefined)
      const second = again as { killed?: boolean; stderr?: string }
      console.error('[youtube-moment] shrink failed again', { killed: second.killed, stderr: second.stderr?.slice(-1500) })
      return { ok: false, reason: second.killed ? `converting its ${big ? '4K ' : ''}copy took too long` : 'its copy could not be converted' }
    }
  }
}

/**
 * ENG-1340 — the second, plainest conversion: timestamps rebuilt, 8-bit 4:2:0 frames at a constant
 * rate, a deep muxing queue, the sound resampled to stay in step. An HDR copy loses its 10 bits here;
 * the later steps tone-map what they get. PURE.
 */
export function safeShrinkArgs(input: string, output: string): string[] {
  const fit = "scale=w='if(gte(iw,ih),min(1920,iw),min(1080,iw))':h='if(gte(iw,ih),min(1080,ih),min(1920,ih))':force_original_aspect_ratio=decrease:force_divisible_by=2:flags=bicubic,format=yuv420p"
  return ['-hide_banner', '-loglevel', 'error', '-y', '-fflags', '+genpts', '-i', input, '-vf', fit, '-fps_mode', 'cfr', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '18', '-af', 'aresample=async=1', '-c:a', 'aac', '-b:a', '160k', '-max_muxing_queue_size', '4096', '-movflags', '+faststart', output]
}

/** ENG-1340 — does one frame of the copy's video actually decode? False on any doubt. */
export async function decodesPicture(path: string): Promise<boolean> {
  const binary = ffmpegBinaryPath()
  if (!binary) return false
  try {
    const { stderr } = await execFileAsync(binary, ['-hide_banner', '-v', 'error', '-i', path, '-map', '0:v:0', '-frames:v', '1', '-f', 'null', '-'], { timeout: 20_000, maxBuffer: 1024 * 1024 })
    return !/after EOF|Invalid data|could not find codec/i.test(String(stderr ?? ''))
  } catch {
    return false
  }
}

type Deps = { decodesPicture?: (path: string) => Promise<boolean>; runActor?: typeof runActorBounded; readDataset?: typeof fetchDatasetItems; call?: typeof callOpenRouterWithFinishReason; download?: typeof downloadBoundedVideo; shrink?: (path: string, timeoutMs: number, options?: { force?: boolean }) => Promise<Shrunk>; probe?: (path: string) => Promise<{ width: number | null; height: number | null; hasAudio?: boolean } | null> }

/**
 * ENG-1340 — how each section request is asked. "best" as MP4 first; once a copy comes back with SOUND
 * ONLY (staging, 16 Oct: an AsiaOne video, three "best" copies, each 52 s of audio and no picture) the
 * same request is not repeated: the second way asks for the copy in MKV, which keeps whatever video
 * stream YouTube gave beside the sound (an MP4 cannot hold every one), then in WebM. Never a set
 * quality (15 Oct: every one came back with no file). `triesSinceSoundOnly` counts from that copy. PURE.
 */
export function sectionRequests(triesSinceSoundOnly: number | null): { videoQuality: 'best'; outputFormat: 'mp4' | 'mkv' | 'webm' } {
  if (triesSinceSoundOnly === null) return { videoQuality: 'best', outputFormat: 'mp4' }
  return { videoQuality: 'best', outputFormat: triesSinceSoundOnly <= 1 ? 'mkv' : 'webm' }
}

/** ENG-1340 — the operator's words when YouTube gave only sound: what came back, and what was tried. */
export const SOUND_ONLY_REASON = 'YouTube gave us only the sound for that part of the video, with no picture, from two ways of downloading it'
/** ENG-1340 — sound only, and the second way brought nothing usable at all. */
export const SOUND_ONLY_THEN_NOTHING_REASON = 'YouTube gave us only the sound for that part of the video, with no picture, and a second way of downloading it brought nothing usable'

/** The least the transcript step is given (and the most it waits). */
export const YOUTUBE_TRANSCRIPT_WAIT_MS = { min: TRANSCRIPT_MIN_WAIT_MS, max: 60_000 } as const
/** The least one section needs, run to file (download, shrink). */
export const YOUTUBE_SECTION_NEEDS_MS = SECTION_NEEDS_MS

type TranscriptRead =
  | {
      ok: true
      lines: TranscriptLine[]
      /** ENG-1930 — the language of the track that was read (ISO 639-1), when the row names it. */
      language?: string | null
      /** ENG-1930 — the language the video is spoken in, as {@link spokenLanguage} tells it; null when unclear. */
      spoken?: string | null
    }
  | { ok: false; failed: YouTubeDownload & { ok: false } }

/**
 * ENG-1326 — a YouTube video's timed transcript, in its own language (staging, 15 Oct: a KiniTV talk
 * has only Malay auto-captions; asking for English got "language_not_available"). Never throws.
 */
export async function readYouTubeTranscript(url: string, options: { waitMs: number; sink?: CostSink; deps?: Pick<Deps, 'runActor' | 'readDataset'>; operation?: string }): Promise<TranscriptRead> {
  const operation = options.operation ?? YOUTUBE_TRANSCRIPT_OPERATION
  const id = youtubeVideoId(url)
  if (!id) return { ok: false, failed: { ok: false, code: 'unavailable', reason: 'That is not a link to one YouTube video.' } }
  const runActor = options.deps?.runActor ?? runActorBounded
  if (!isApifyConfigured() && !options.deps?.runActor) return { ok: false, failed: { ok: false, code: 'vendor_error', reason: 'Video fetching is not configured (APIFY_TOKEN is unset).' } }
  const readDataset = options.deps?.readDataset ?? fetchDatasetItems
  const watchUrl = `https://www.youtube.com/watch?v=${id}`
  const until = Date.now() + options.waitMs
  const left = () => until - Date.now()
  const run = await runActor(YOUTUBE_TRANSCRIPT_ACTOR, { youtube_url: watchUrl }, { timeoutSecs: 70, waitMs: Math.min(YOUTUBE_TRANSCRIPT_WAIT_MS.max, options.waitMs), maxChargeUsd: 0.02, memoryMbytes: 512 })
    .catch((error: unknown) => {
      console.error('[youtube-moment] transcript run did not start', { url: watchUrl, error: error instanceof Error ? error.message : String(error) })
      return null
    })
  if (run) await recordApifyCost(options.sink, run, operation)
  if (run?.indeterminate) return { ok: false, failed: await escalate(options.sink, run, 'transcript') as YouTubeDownload & { ok: false } }
  // ENG-1967 — when the first actor gives no usable transcript, a second one is asked before giving up.
  const fallback = async (firstItems: unknown[], firstRan: boolean): Promise<TranscriptRead> => {
    const serviceDown = !firstRan || transcriptServiceFailed(firstItems)
    if (left() > 15_000) {
      const title = (firstItems[0] as { title?: unknown } | undefined)?.title
      const guess = typeof title === 'string' ? titleLanguage(title) : null
      const targetLanguage = guess && FALLBACK_TRANSCRIPT_LANGUAGES.has(guess) ? guess : 'en'
      const second = await runActor(YOUTUBE_TRANSCRIPT_FALLBACK_ACTOR, { videoUrl: watchUrl, targetLanguage }, { timeoutSecs: 70, waitMs: Math.min(YOUTUBE_TRANSCRIPT_WAIT_MS.max, left() - 5_000), maxChargeUsd: 0.05, memoryMbytes: 512 })
        .catch((error: unknown) => {
          console.error('[youtube-moment] fallback transcript run did not start', { url: watchUrl, error: error instanceof Error ? error.message : String(error) })
          return null
        })
      if (second) await recordApifyCost(options.sink, second, operation)
      if (second?.indeterminate) return { ok: false, failed: await escalate(options.sink, second, 'transcript') as YouTubeDownload & { ok: false } }
      if (second?.datasetId && second.status === 'SUCCEEDED') {
        const read = await readDataset(second.datasetId).catch(() => [] as unknown[])
        const lines = fallbackTranscriptLines(read)
        console.warn('[youtube-moment] transcript from the fallback actor', { url: watchUrl, lines: lines.length, firstServiceDown: serviceDown })
        if (lines.length >= 3) return { ok: true, lines }
      }
    }
    if (serviceDown) return { ok: false, failed: { ok: false, code: 'vendor_error', reason: TRANSCRIPT_SERVICE_DOWN_REASON } }
    return { ok: false, failed: { ok: false, code: 'unavailable', reason: 'It has no transcript to find the moment in.' } }
  }
  if (!run?.datasetId || run.status !== 'SUCCEEDED') return fallback([], false)
  let items = await readDataset(run.datasetId).catch(() => [] as unknown[])
  // Staging, 16 Oct — a video YouTube dubs into many languages lists its tracks A–Z, and the actor
  // takes the first: Karpathy's English keynote was read in Arabic. The track in the language of the
  // video's own title is asked for instead, when it is there (one more run, ~0.5¢).
  const wanted = spokenTrack(items[0])
  if (wanted && left() > 25_000) {
    const again = await runActor(YOUTUBE_TRANSCRIPT_ACTOR, { youtube_url: watchUrl, language: wanted }, { timeoutSecs: 70, waitMs: Math.min(YOUTUBE_TRANSCRIPT_WAIT_MS.max, left() - 5_000), maxChargeUsd: 0.02, memoryMbytes: 512 })
      .catch(() => null)
    if (again) await recordApifyCost(options.sink, again, operation)
    if (again?.datasetId && again.status === 'SUCCEEDED' && !again.indeterminate) {
      const read = await readDataset(again.datasetId).catch(() => [] as unknown[])
      if (transcriptLines(read).length >= 3) items = read
    }
  }
  const lines = transcriptLines(items)
  if (lines.length < 3) return fallback(items, true)
  return { ok: true, lines, language: trackLanguage(items[0]), spoken: spokenLanguage(items[0]) }
}

/** Common words of the title languages told apart (Latin script). */
const TITLE_WORDS: Record<string, readonly string[]> = {
  en: ['the', 'and', 'of', 'to', 'in', 'is', 'how', 'with', 'for', 'a', 'on', 'your', 'what', 'why', 'again', 'building', 'company'],
  ms: ['dan', 'yang', 'di', 'ke', 'dengan', 'untuk', 'ini', 'itu', 'hubungan', 'perjalanan', 'hidup', 'kes', 'kerajaan', 'rakyat', 'tidak', 'bersama'],
  id: ['dan', 'yang', 'di', 'ke', 'dengan', 'untuk', 'ini', 'itu', 'tidak', 'bagaimana', 'kenapa', 'pemerintah', 'masyarakat'],
}
/** Scripts that name their language outright. */
const TITLE_SCRIPTS: Array<[RegExp, string]> = [[/\p{Script=Arabic}/u, 'ar'], [/\p{Script=Han}/u, 'zh'], [/\p{Script=Hiragana}|\p{Script=Katakana}/u, 'ja'], [/\p{Script=Hangul}/u, 'ko'], [/\p{Script=Tamil}/u, 'ta'], [/\p{Script=Devanagari}/u, 'hi'], [/\p{Script=Thai}/u, 'th']]
const LANGUAGE_NAMES: Record<string, string> = {
  en: 'English', ms: 'Malay', id: 'Indonesian', ar: 'Arabic', zh: 'Chinese', ja: 'Japanese', ko: 'Korean', ta: 'Tamil', hi: 'Hindi', th: 'Thai',
  // ENG-1930 — only to name an auto-generated track's language; the title is never read as these.
  fr: 'French', es: 'Spanish', de: 'German', pt: 'Portuguese', it: 'Italian', ru: 'Russian', tr: 'Turkish', vi: 'Vietnamese', nl: 'Dutch', ur: 'Urdu', bn: 'Bengali',
}

/** The language a title is written in (ISO 639-1), when it is clear; else null. PURE. */
export function titleLanguage(title: string): string | null {
  for (const [script, code] of TITLE_SCRIPTS) if (script.test(title)) return code
  const words = title.toLowerCase().match(/[a-z]+/g) ?? []
  const scores = Object.entries(TITLE_WORDS).map(([code, list]) => [code, words.filter((w) => list.includes(w)).length] as const).sort((a, b) => b[1] - a[1])
  // Malay and Indonesian share most words: a tie between them is Malay (the brands' market).
  const [best, second] = scores
  if (!best || best[1] === 0) return null
  if (second && second[1] === best[1] && !(best[0] === 'ms' && second[0] === 'id') && !(best[0] === 'id' && second[0] === 'ms')) return null
  return best[0] === 'id' && second?.[0] === 'ms' && second[1] === best[1] ? 'ms' : best[0]
}

/**
 * The track to ask for instead of the actor's pick: the language the video is spoken in
 * ({@link spokenLanguage}), when the actor read another. Null: keep what was read. PURE.
 */
export function spokenTrack(row: unknown): string | null {
  const wanted = spokenLanguage(row)
  return wanted && trackLanguage(row) !== wanted ? wanted : null
}

/** The language code of the track a row holds (`en-US` → `en`), or null. PURE. */
export function trackLanguage(row: unknown): string | null {
  const language = (row as { language?: unknown } | null)?.language
  return typeof language === 'string' && language.trim() ? language.trim().toLowerCase().split(/[-_]/)[0] : null
}

const AUTO_TRACK = /\(auto-generated\)\s*$/i

/** Whether a track name ("English - English", "Portuguese (Brazil)") is in that language; never "Malayalam" for Malay. PURE. */
function isTrackIn(track: string, code: string): boolean {
  const name = LANGUAGE_NAMES[code]
  return Boolean(name) && track.startsWith(name) && !/^\p{L}/u.test(track.slice(name.length))
}

/**
 * ENG-1930 — the language a video is SPOKEN in, from its transcript row; null when it cannot be told.
 * The actor reads the first track A–Z by itself (Steve Jobs' Stanford speech, English, came back in
 * Arabic: 9 tracks, ENG-1935), so its pick says nothing. In order:
 *  1. the title's language, when the video has a track in it (a Malay podcast's one auto track can be
 *     English: the 16 Oct Tun Daim case);
 *  2. the language of its ONE auto-generated track: YouTube makes that track from the audio. Several
 *     auto tracks are machine dubs (Karpathy, 16 Oct), and say nothing.
 * An English track is not a fallback. A French video that also has an English translation would
 * otherwise be quoted in English. Unknown stays unknown, and the actor's own track is kept.
 * PURE.
 */
export function spokenLanguage(row: unknown): string | null {
  const r = (row ?? {}) as { title?: unknown; available_languages?: unknown }
  const tracks = Array.isArray(r.available_languages) ? r.available_languages.filter((t): t is string => typeof t === 'string') : []
  const has = (code: string) => tracks.some((t) => isTrackIn(t, code))
  const titled = typeof r.title === 'string' ? titleLanguage(r.title) : null
  if (titled && has(titled)) return titled
  const auto = tracks.filter((t) => AUTO_TRACK.test(t))
  if (auto.length === 1) {
    const named = Object.keys(LANGUAGE_NAMES).find((code) => isTrackIn(auto[0], code))
    if (named) return named
  }
  return null
}

/**
 * ENG-1326 — download one part of a YouTube video (the window and a margin either side), as "best",
 * up to three times, its copy shrunk to ≤1080p H.264. Ends by `deadline`. Never throws.
 */
export async function downloadYouTubeSection(url: string, window: Pick<YouTubeMoment, 'startSeconds' | 'endSeconds'>, options: {
  destPath: string
  maxBytes: number
  /** Epoch ms: nothing is started that cannot finish by then. */
  deadline: number
  sink?: CostSink
  deps?: Deps
}): Promise<YouTubeDownload> {
  const id = youtubeVideoId(url)
  if (!id) return { ok: false, code: 'unavailable', reason: 'That is not a link to one YouTube video.' }
  const runActor = options.deps?.runActor ?? runActorBounded
  if (!isApifyConfigured() && !options.deps?.runActor) return { ok: false, code: 'vendor_error', reason: 'Video fetching is not configured (APIFY_TOKEN is unset).' }
  const readDataset = options.deps?.readDataset ?? fetchDatasetItems
  const left = () => options.deadline - Date.now()
  const watchUrl = `https://www.youtube.com/watch?v=${id}`
  // Only that part, as "best", up to three times (15 Oct: every set quality came back with no file;
  // "best" still works). The actor bills platform usage, which `maxChargeUsd` does not cap: the run's
  // time and the section's length bound it (a 4K 30 s section: 6¢).
  // Staging, 15 Oct — "best" is not always the best: when YouTube blocks the actor's first client it
  // falls back to one that offers only 360p (a KiniTV talk came back 640×360; a second run got its
  // 720p), and a run can end with no file. So a copy under 720p, or none, is tried again while there is
  // time, and the better copy kept.
  // Why a section could not be had, said plainly (staging, 13 Oct: a start that failed was swallowed).
  let why = left() < SECTION_NEEDS_MS ? 'there was no time left to download it' : ''
  const probe = options.deps?.probe ?? ((path: string) => probeMedia(path).catch(() => null))
  let kept: { path: string; shortEdge: number; runId: string; costUsd: number | null; outputFormat: 'mp4' | 'mkv' | 'webm' } | null = null
  // Never a set quality: on 15 Oct every one (1080 to 360) came back with no file, on every video tried.
  /** ENG-1340 — the attempt that first came back with sound only, and whether another way did too. */
  let soundOnlyAt: number | null = null
  let soundOnlyAgain = false
  let triedAnotherWay = false
  for (let attempt = 0; attempt < 3; attempt++) {
    if (left() < SECTION_NEEDS_MS) { why ||= 'there was no time left to download it'; break }
    const asked = sectionRequests(soundOnlyAt === null ? null : attempt - soundOnlyAt)
    const quality = asked.videoQuality
    if (asked.outputFormat !== 'mp4') triedAnotherWay = true
    const run = await startWithChargeFloor((cap) => runActor(YOUTUBE_SECTION_ACTOR, {
      url: watchUrl, videoQuality: quality, outputFormat: asked.outputFormat, timeframe: sectionTimeframe(window),
      proxyConfiguration: { useApifyProxy: true, apifyProxyGroups: ['RESIDENTIAL'], apifyProxyCountry: 'US' },
    }, { timeoutSecs: Math.ceil(SECTION_RUN_MAX_WAIT_MS / 1000) + 10, waitMs: Math.min(SECTION_RUN_MAX_WAIT_MS, left() - DOWNLOAD_NEEDS_MS - SHRINK_NEEDS_MS), maxChargeUsd: cap, memoryMbytes: 1024, build: YOUTUBE_SECTION_BUILD }), YOUTUBE_SECTION_MAX_CHARGE_USD).catch((error: unknown) => {
      why = `the download could not start (${error instanceof Error ? error.message.slice(0, 160) : 'unknown error'})`
      console.error('[youtube-moment] section run did not start', { url: watchUrl, quality, error: error instanceof Error ? error.message : String(error) })
      return null
    })
    if (!run) continue
    await recordApifyCost(options.sink, run, YOUTUBE_SECTION_OPERATION)
    // An unknown end is escalated, never retried blindly (critical invariants).
    if (run.indeterminate) return escalate(options.sink, run, 'section')
    const label = asked.outputFormat === 'mp4' ? 'best-quality' : `best-quality ${asked.outputFormat.toUpperCase()}`
    if (run.status !== 'SUCCEEDED' || !run.datasetId) { why = `the ${label} download ${run.status.toLowerCase()}`; continue }
    const row = (await readDataset(run.datasetId).catch(() => [] as unknown[]))[0] as { downloadUrl?: unknown } | undefined
    const fileUrl = typeof row?.downloadUrl === 'string' ? row.downloadUrl : null
    if (!fileUrl) { why = `YouTube had no ${label} copy of that part`; continue }
    const token = process.env.APIFY_TOKEN?.trim()
    const tryPath = `${options.destPath}.try${attempt}.${asked.outputFormat}`
    const download = await (options.deps?.download ?? downloadBoundedVideo)(fileUrl, {
      destPath: tryPath,
      maxBytes: options.maxBytes,
      allowHostSuffixes: APIFY_FILE_HOSTS,
      connectTimeIpCheck: true,
      timeoutMs: Math.max(10_000, Math.min(60_000, left() - SHRINK_NEEDS_MS)),
      ...(token ? { headers: { authorization: `Bearer ${token}` } } : {}),
      // An MKV or WebM record may be served as Matroska, WebM or plain bytes; the probe below decides.
      ...(asked.outputFormat === 'mp4' ? {} : { acceptTypes: ['video/', 'application/octet-stream', 'application/x-matroska', 'audio/webm', 'audio/x-matroska'] }),
    })
    if (!download.ok) {
      if (kept) break
      return { ok: false, code: /limit/i.test(download.reason) ? 'too_large' : 'vendor_error', reason: download.reason, runId: run.runId, costUsd: run.costUsd }
    }
    const probedRaw = await probe(tryPath)
    // ENG-1340 (staging, 16 Oct) — an MKV copy can carry an EMPTY video track: its header says
    // 1920x1080 VP9, but not one frame decodes ("Cannot determine format of input 0:0 after EOF"). That
    // is sound only too: one frame is decoded before the copy counts as having a picture.
    const probed = probedRaw?.width && asked.outputFormat !== 'mp4' && !(await (options.deps?.decodesPicture ?? decodesPicture)(tryPath))
      ? { ...probedRaw, width: null, height: null }
      : probedRaw
    // Staging, 15 Oct — a run can end SUCCEEDED with a cut-off file (no moov atom: its ffmpeg died), and
    // a copy with no sound is no clip either: both are no copy, tried again.
    if (!probed?.width || !probed?.height || probed.hasAudio === false) {
      await rm(tryPath, { force: true }).catch(() => undefined)
      // ENG-1340 — sound and no picture is not "broken": said as it is, and asked for another way.
      const noPicture = probed !== null && !probed.width && probed.hasAudio !== false
      if (noPicture && soundOnlyAt !== null) soundOnlyAgain = true
      if (noPicture && soundOnlyAt === null) soundOnlyAt = attempt
      why = noPicture ? 'YouTube gave us only the sound for that part of the video, with no picture'
        : probed?.width ? `the ${label} copy came back with no sound` : `the ${label} copy came back broken`
      console.warn('[youtube-moment] unusable copy, trying again', { url: watchUrl, attempt, asked, probed, soundOnly: noPicture })
      continue
    }
    const shortEdge = Math.min(probed.width, probed.height)
    if (!kept || shortEdge > kept.shortEdge) {
      if (kept) await rm(kept.path, { force: true }).catch(() => undefined)
      kept = { path: tryPath, shortEdge, runId: run.runId, costUsd: run.costUsd, outputFormat: asked.outputFormat }
    } else await rm(tryPath, { force: true }).catch(() => undefined)
    if (kept.shortEdge >= GOOD_SHORT_EDGE) break
    why = `only a ${kept.shortEdge}p copy came back`
    console.warn('[youtube-moment] low copy, trying again', { url: watchUrl, attempt, shortEdge })
  }
  if (kept) {
    await rename(kept.path, options.destPath)
    // Bounded by the caller's slot: a 4K copy that cannot be converted in time is "no clip", said plainly.
    // An MKV or WebM copy (ENG-1340) is always made an MP4 for the later steps and the bucket.
    const shrinkMs = Math.max(30_000, Math.min(150_000, left()))
    const shrink = options.deps?.shrink ?? shrinkSection
    const shrunk = kept.outputFormat === 'mp4' ? await shrink(options.destPath, shrinkMs) : await shrink(options.destPath, shrinkMs, { force: true })
    if (!shrunk.ok) return { ok: false, code: 'vendor_error', reason: `Its moment could not be used: ${shrunk.reason}.`, runId: kept.runId, costUsd: kept.costUsd }
    const seconds = window.endSeconds - sectionStartSeconds(window) + SECTION_MARGIN_SECONDS
    return { ok: true, path: options.destPath, bytes: shrunk.bytes, durationSeconds: seconds, runId: kept.runId, costUsd: kept.costUsd }
  }
  // ENG-1340 — sound only is what the operator hears, whatever a later way then did.
  if (soundOnlyAt !== null) {
    why = soundOnlyAgain ? SOUND_ONLY_REASON : triedAnotherWay ? SOUND_ONLY_THEN_NOTHING_REASON
      : 'YouTube gave us only the sound for that part of the video, with no picture, and there was no time to try another way'
  }
  console.error('[youtube-moment] no section', { url: watchUrl, window, why })
  return { ok: false, code: 'vendor_error', reason: `Its moment could not be downloaded: ${why || 'no copy came back'}.` }
}

/**
 * A long video's moment, picked by a small model from its timed transcript and checked against it
 * (`readMoment`); null when none holds. Recorded in the ledger. Never throws. Shared by long YouTube
 * and (ENG-1382, `highlight`) long X videos.
 */
/**
 * ENG-1834 — the window the operator named outright ("the part from 45:21 to 45:41", "1:02:03–1:02:30"),
 * read from THEIR words: 3–60 s, else null. PURE. Never read from a story: "trading halted from 9:30 to
 * 10:15" is a clock range (review of #2230). The chat tool carries an operator's window to the
 * downloader as a {@link cutMarker}, which no news story contains.
 */
export function explicitWindow(text: string): Pick<YouTubeMoment, 'startSeconds' | 'endSeconds'> | null {
  const t = String.raw`(\d{1,2}(?::\d{2}){1,2})`
  const m = new RegExp(String.raw`${t}\s*(?:–|—|-|to|until|till)\s*${t}`, 'i').exec(text)
  if (!m) return null
  const secs = (s: string) => s.split(':').map(Number).reduce((acc, n) => acc * 60 + n, 0)
  const startSeconds = secs(m[1])
  const endSeconds = secs(m[2])
  const length = endSeconds - startSeconds
  return length >= 3 && length <= 60 ? { startSeconds, endSeconds } : null
}

const hms = (n: number) => (n >= 3600 ? `${Math.floor(n / 3600)}:${String(Math.floor((n % 3600) / 60)).padStart(2, '0')}` : `${Math.floor(n / 60)}`) + `:${String(n % 60).padStart(2, '0')}`
/** ENG-1834 — an operator's window, as the chat tool writes it onto the moment's words. PURE. */
export function cutMarker(window: Pick<YouTubeMoment, 'startSeconds' | 'endSeconds'>): string {
  return `[cut ${hms(window.startSeconds)}–${hms(window.endSeconds)}]`
}
/** ENG-1834 — the operator's window the chat tool put on these words, or null. PURE. */
export function cutWindowIn(story: string): Pick<YouTubeMoment, 'startSeconds' | 'endSeconds'> | null {
  const m = /\[cut ([^\]]+)\]/.exec(story)
  return m ? explicitWindow(m[1]) : null
}

/** ENG-1834 — a named window as a moment, when it is inside the video: its words are the captions in it. PURE. */
export function momentInWindow(lines: readonly TranscriptLine[], window: Pick<YouTubeMoment, 'startSeconds' | 'endSeconds'>): YouTubeMoment | null {
  const last = lines.at(-1)
  if (!last || window.endSeconds > last.end + 5) return null
  const said = lines.filter((l) => l.end > window.startSeconds && l.start < window.endSeconds).map((l) => l.text).join(' ').replace(/\s+/g, ' ').trim()
  if (!said) return null
  return { startSeconds: window.startSeconds, endSeconds: window.endSeconds, quote: said.split(' ').slice(0, 40).join(' ') }
}

export async function pickMoment(lines: readonly TranscriptLine[], story: string, options: {
  timeoutMs: number
  sink?: CostSink
  call?: typeof callOpenRouterWithFinishReason
  highlight?: boolean
  operation?: string
  tag?: string
}): Promise<YouTubeMoment | null> {
  const ask = momentPrompt(lines, story, { highlight: options.highlight })
  const until = Date.now() + options.timeoutMs
  // ENG-2476 — picked on Hydrogen (as the cuts, ENG-2464/2467). Should OpenRouter stop serving it (no
  // provider, as Neon on our organisation), the pick is asked of Argon once, when there is time.
  let model = GEMINI_VIDEO_CUT_MODEL
  for (;;) {
    try {
      const completion = await (options.call ?? callOpenRouterWithFinishReason)(ask.system, ask.user, {
        model, temperature: 0, maxTokens: 1_500, responseFormat: { type: 'json_object' },
        // Hydrogen thinks by default: kept low, as every other Hydrogen ask, so 1,500 tokens hold the answer.
        ...(model === GEMINI_VIDEO_CUT_MODEL ? { reasoning: { effort: 'low' as const } } : {}),
        timeout: Math.max(10_000, Math.min(45_000, until - Date.now())), maxRetries: 1, tag: options.tag ?? 'styled.youtube-moment',
      })
      if (options.sink?.workspaceId) await recordOpenRouterCost(options.sink.service as SupabaseClient, { workspaceId: options.sink.workspaceId, actorUserId: options.sink.actorUserId, operation: options.operation ?? YOUTUBE_MOMENT_OPERATION, completion }).catch(() => undefined)
      return completion.finishReason === 'stop' ? readMoment(parseAIResponse(completion.content), lines) : null
    } catch (error) {
      if (model === GEMINI_VIDEO_MODEL || !isDeadModelPinError(error instanceof Error ? error.message : String(error))) return null
      if (until - Date.now() < MOMENT_FALLBACK_NEEDS_MS) return null
      console.warn(`[youtube-moment] ${model} has no provider; asking ${GEMINI_VIDEO_MODEL} instead`)
      model = GEMINI_VIDEO_MODEL
    }
  }
}

/** ENG-2476 — the time a re-ask of Argon needs, after Hydrogen could not be served (it had up to 45 s). */
const MOMENT_FALLBACK_NEEDS_MS = 30_000

/**
 * ENG-1878 — why no moment was found, and how much of a long transcript was read for it (the parts
 * that say the story's words, two minutes around each). PURE.
 */
export function noMomentReason(lines: readonly TranscriptLine[], story: string): string {
  const read = linesToRead(lines, story)
  if (read.length >= lines.length || lines.length === 0) return 'Its transcript never tells this story.'
  const minutes = (ls: readonly TranscriptLine[]) => ls.reduce((n, l) => n + (l.end - l.start), 0) / 60
  const total = Math.max(1, Math.round((lines[lines.length - 1].end - lines[0].start) / 60))
  return `Its transcript never tells this story in the parts read: about ${Math.max(1, Math.round(minutes(read)))} of its ${total} minutes, where the story's words are said. Name the part to cut, for example "22:40 to 23:10".`
}

/**
 * Download only the moment of a long YouTube video that tells `story`. Never throws: the transcript,
 * the pick or the download failing is "no clip", with the reason.
 */
export async function downloadYouTubeMoment(url: string, story: string, options: {
  destPath: string
  maxBytes: number
  sink?: CostSink
  /** The whole thing (transcript, pick, download) ends by then: the caller's slot outlasts it. */
  waitMs?: number
  deps?: Deps
}): Promise<YouTubeDownload & { moment?: YouTubeMoment }> {
  const id = youtubeVideoId(url)
  if (!id) return { ok: false, code: 'unavailable', reason: 'That is not a link to one YouTube video.' }
  if (!isApifyConfigured() && !options.deps?.runActor) return { ok: false, code: 'vendor_error', reason: 'Video fetching is not configured (APIFY_TOKEN is unset).' }
  // Up to 300 s: a long video's own slot (420 s) leaves about that before its watch, room for a second try.
  const deadline = Date.now() + Math.max(60_000, Math.min(300_000, options.waitMs ?? 220_000))
  const left = () => deadline - Date.now()

  // Nothing paid is started without the time to finish it (review of #1654: a run started with no
  // wait left is aborted at once, billed and useless). The transcript keeps room for a pick and a cut.
  if (left() - SECTION_NEEDS_MS - PICK_NEEDS_MS < TRANSCRIPT_MIN_WAIT_MS) return { ok: false, code: 'vendor_error', reason: 'There was no time left to find its moment.' }

  // 1. The transcript, with its times.
  const transcript = await readYouTubeTranscript(url, { waitMs: left() - SECTION_NEEDS_MS - PICK_NEEDS_MS, sink: options.sink, deps: options.deps })
  if (!transcript.ok) return transcript.failed
  const { lines } = transcript

  // 2. The moment, from a small model; checked against the transcript.
  // ENG-1834 — a window the operator named is the cut; only an unnamed one is picked by the model.
  const named = cutWindowIn(story)
  const moment = (named ? momentInWindow(lines, named) : null)
    ?? await pickMoment(lines, story, { timeoutMs: left() - SECTION_NEEDS_MS, sink: options.sink, call: options.deps?.call })
  if (!moment) return { ok: false, code: 'unavailable', reason: noMomentReason(lines, story) }

  // 3. Only that part.
  const section = await downloadYouTubeSection(url, moment, { destPath: options.destPath, maxBytes: options.maxBytes, deadline, sink: options.sink, deps: options.deps })
  return section.ok ? { ...section, moment } : section
}

export const YOUTUBE_PROBE_OPERATION = 'styled_youtube_cut_check'

/**
 * ENG-1330 (Andre, 16 Oct: "check, then refuse plainly") — whether a YouTube video can be cut into parts
 * affordably: 3 seconds of it, waited for briefly. Staging, 16 Oct: Kalanick's a16z interview (1080p)
 * could not deliver even 3 seconds in 65 s and cost 84¢ — the section downloader pulls far more than the
 * part for some videos — while 4K talks cut for a few cents. `cuttable: false` only when the check did
 * not finish in time; any other failure tells nothing (null). Never throws.
 */
/**
 * How long a stopped run spent downloading, from its log: the "Downloading video" line to the stop. Null
 * when it never started downloading (the video was still being found). PURE.
 */
export function downloadSeconds(log: string | null): number | null {
  if (!log) return null
  const at = (line: string | undefined) => (line ? Date.parse(line.slice(0, 24)) : NaN)
  const lines = log.split('\n')
  const started = at(lines.find((l) => /Downloading video/.test(l)))
  const stopped = at([...lines].reverse().find((l) => /aborted|timed out|TIMED-OUT/i.test(l)) ?? lines.filter((l) => /^\d{4}-/.test(l)).at(-1))
  return Number.isFinite(started) && Number.isFinite(stopped) && stopped >= started ? (stopped - started) / 1000 : null
}

/**
 * Downloading 3 seconds for this long means the downloader pulls far more than the part (Kalanick: 66 s).
 * Andre, 16 Oct: refuse only clear cases — the same Karpathy keynote took 3 s once and 40 s an hour later
 * (under 1¢ both times), and was wrongly refused twice at 20 s.
 */
const SLOW_DOWNLOAD_SECONDS = 60

export async function checkYouTubeCuttable(url: string, options: { waitMs: number; sink?: CostSink; deps?: Pick<Deps, 'runActor'> & { readLog?: typeof fetchRunLog } }): Promise<{ cuttable: boolean | null; runId?: string; costUsd?: number | null }> {
  const id = youtubeVideoId(url)
  if (!id) return { cuttable: null }
  const runActor = options.deps?.runActor ?? runActorBounded
  if (!isApifyConfigured() && !options.deps?.runActor) return { cuttable: null }
  // Three seconds a minute in: a part this small is ready within seconds of the video being found.
  const run = await startWithChargeFloor((cap) => runActor(YOUTUBE_SECTION_ACTOR, {
    url: `https://www.youtube.com/watch?v=${id}`, videoQuality: 'best', outputFormat: 'mp4', timeframe: '00:01:00-00:01:03',
    proxyConfiguration: { useApifyProxy: true, apifyProxyGroups: ['RESIDENTIAL'], apifyProxyCountry: 'US' },
  }, { timeoutSecs: Math.ceil(options.waitMs / 1000) + 10, waitMs: options.waitMs, maxChargeUsd: cap, memoryMbytes: 1024, build: YOUTUBE_SECTION_BUILD }), YOUTUBE_SECTION_MAX_CHARGE_USD).catch(() => null)
  if (!run) return { cuttable: null }
  await recordApifyCost(options.sink, run, YOUTUBE_PROBE_OPERATION)
  const paid = { runId: run.runId, costUsd: run.costUsd }
  if (run.status === 'SUCCEEDED') return { cuttable: true, ...paid }
  if (!(run.indeterminate || /ABORT|TIMED/i.test(run.status))) return { cuttable: null, ...paid }
  // Stopped for time. Only a DOWNLOAD that ran long says the video cannot be cut affordably; YouTube can
  // also be slow to find the video (staging, 16 Oct: Karpathy's keynote took 42 s to be found, its 3 s
  // had just begun, and it was refused though it cuts in seconds). Not told: the usual cut goes ahead.
  const downloading = downloadSeconds(await (options.deps?.readLog ?? fetchRunLog)(run.runId).catch(() => null))
  return { cuttable: downloading !== null && downloading >= SLOW_DOWNLOAD_SECONDS ? false : null, ...paid }
}

/** ENG-1909 — what a section run stopped at our wait says: a time-bound reason the caller retries. */
export const SECTION_TOOK_TOO_LONG = 'Its moment could not be downloaded: the download took too long.'

/**
 * ENG-1909 — a run the bounded runner stopped that then settled ABORTED or TIMED-OUT: a known end (no
 * file, cost on the record), not an unknown one. A run still going, or one whose status could not be
 * read, stays unknown and is escalated. PURE.
 */
export function sectionRanOutOfTime(run: { status: string; indeterminate?: boolean }): boolean {
  return Boolean(run.indeterminate) && /^(ABORTED|TIMED-OUT)$/.test(run.status)
}

/**
 * ENG-1333 R4 — one part of a YouTube video, made by the section downloader but NOT fetched here: its
 * file's address, for a Vercel Sandbox to fetch and shrink beside the others. Asked again once when a run
 * ends with no file. Never throws.
 */
export async function runYouTubeSection(url: string, window: Pick<YouTubeMoment, 'startSeconds' | 'endSeconds'>, options: {
  /** Epoch ms: no run is started that cannot be waited for by then. */
  deadline: number
  /** How long one run is waited for (90 s; parts made side by side each download slower). */
  waitMs?: number
  /**
   * ENG-1820 — the margin either side of the window (8 s for a clip, whose edges are moved later). A
   * still needs none: four 20 s 4K sections side by side were still downloading at 110 s (staging, 3
   * Nov), so a still's section is cut with 1 s.
   */
  marginSeconds?: number
  sink?: CostSink
  deps?: Pick<Deps, 'runActor' | 'readDataset'>
}): Promise<{ ok: true; fileUrl: string; runId: string; costUsd: number | null } | (YouTubeDownload & { ok: false })> {
  const id = youtubeVideoId(url)
  if (!id) return { ok: false, code: 'unavailable', reason: 'That is not a link to one YouTube video.' }
  const runActor = options.deps?.runActor ?? runActorBounded
  if (!isApifyConfigured() && !options.deps?.runActor) return { ok: false, code: 'vendor_error', reason: 'Video fetching is not configured (APIFY_TOKEN is unset).' }
  const readDataset = options.deps?.readDataset ?? fetchDatasetItems
  const left = () => options.deadline - Date.now()
  let why = 'no copy came back'
  for (let attempt = 0; attempt < 2; attempt++) {
    if (left() < 40_000) { why = 'there was no time left to download it'; break }
    const run = await startWithChargeFloor((cap) => runActor(YOUTUBE_SECTION_ACTOR, {
      url: `https://www.youtube.com/watch?v=${id}`, videoQuality: 'best', outputFormat: 'mp4', timeframe: sectionTimeframe(window, options.marginSeconds),
      proxyConfiguration: { useApifyProxy: true, apifyProxyGroups: ['RESIDENTIAL'], apifyProxyCountry: 'US' },
    }, { timeoutSecs: Math.ceil((options.waitMs ?? 90_000) / 1000) + 10, waitMs: Math.min(options.waitMs ?? 90_000, left()), maxChargeUsd: cap, memoryMbytes: 1024, build: YOUTUBE_SECTION_BUILD }), YOUTUBE_SECTION_MAX_CHARGE_USD).catch(() => null)
    if (!run) { why = 'the download could not start'; continue }
    await recordApifyCost(options.sink, run, YOUTUBE_SECTION_OPERATION)
    // ENG-1909 (prod, 6 Nov: reel 2796ef74 failed for good with "0 of 6 moments") — a run we stopped at
    // our wait and that then SETTLED as aborted or timed out has a known end: no file, its cost recorded.
    // It ran out of time, as a slow part does, so the caller tries it again in a later slot.
    if (sectionRanOutOfTime(run)) return { ok: false, code: 'vendor_error', reason: SECTION_TOOK_TOO_LONG, runId: run.runId, costUsd: run.costUsd }
    // An unknown end is escalated, never retried blindly (critical invariants).
    if (run.indeterminate) return escalate(options.sink, run, 'section') as Promise<YouTubeDownload & { ok: false }>
    if (run.status !== 'SUCCEEDED' || !run.datasetId) { why = `the download ${run.status.toLowerCase()}`; continue }
    const row = (await readDataset(run.datasetId).catch(() => [] as unknown[]))[0] as { downloadUrl?: unknown } | undefined
    // Only the downloader's own file address is ever fetched with its token (review of #1764).
    const fileUrl = typeof row?.downloadUrl === 'string' ? row.downloadUrl : null
    if (fileUrl && /^https:\/\/api\.apify\.com\//.test(fileUrl)) return { ok: true, fileUrl, runId: run.runId, costUsd: run.costUsd }
    why = fileUrl ? 'its copy came from an unexpected address' : 'YouTube had no copy of that part'
  }
  return { ok: false, code: 'vendor_error', reason: `Its moment could not be downloaded: ${why}.` }
}
