/**
 * ENG-1382 (Andre, 18 Oct: Option A) — a highlight reel of a LONG pasted X video (a full event, over
 * the 5-minute clip limit) is cut to its best moment, the way a long YouTube video is (ENG-1282): the
 * speech is transcribed, a small model picks 20–40 seconds from it, and only that part is fetched in
 * full quality.
 *
 * X has no transcript and no paid downloader; everything is fetched free from X's own CDN:
 *  - the speech: the post's SMALLEST mp4 (456×270, ~45 MB for the 21-minute Tesla Roadster event),
 *    whole, transcribed in 8-minute parts side by side by the reel's own speech-to-text chain
 *    (`transcribeReelWindow`: fal Whisper → OpenRouter Whisper → ElevenLabs Scribe);
 *  - the moment: the post's HLS playlist lists 3-second parts (video and sound apart), so only the
 *    parts around the moment are downloaded at the best quality (≤1080p), joined and muxed locally
 *    (measured 18 Oct: 15 parts of the 1080p event = 12 MB, muxed with `-c copy` in under a second).
 *
 * Every hop is bounded like the rest of the X download: playlists by size, time and host, every part
 * by the `video.twimg.com` allowlist, a streaming byte cap and no redirects.
 */
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { appendFile, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'

import type { SupabaseClient } from '@supabase/supabase-js'

import { ffmpegBinaryPath, probeMedia } from '@/lib/clip-reel/compose-seventy-thirty'
import type { CostSink } from '@/lib/clip-reel/fetch-instagram-clip'
import type { ReelCostRef } from '@/lib/clip-reel/reel-watch'
import type { SpokenWord, TranscribeOutcome, TranscribeParams } from '@/lib/clip-reel/reel-subtitles'
import { downloadBoundedVideo } from '@/lib/net/download-bounded-video'
import { safeFetch } from '@/lib/net/safe-fetch'
import { hostMatchesSuffixes } from '@/lib/net/social-hosts'

import { X_VIDEO_HOST_SUFFIXES, readCapped, type XVideo } from './x-video'
import { SECTION_MARGIN_SECONDS, pickMoment, type TranscriptLine, type YouTubeMoment } from './youtube-moment'

export const X_MOMENT_OPERATION = 'styled_x_moment'
/**
 * The longest X video cut to a moment. Its smallest copy must fit the download cap (an hour at
 * 256 kbps is ~130 MB of 200) and its speech is transcribed in at most 8 parts at once.
 */
export const X_LONG_MAX_SECONDS = 60 * 60
/** OpenRouter's Whisper takes audio inline up to 8 minutes: every part can fall back through all three vendors. */
const TRANSCRIPT_PART_SECONDS = 480
const PLAYLIST_TIMEOUT_MS = 15_000
const PLAYLIST_MAX_BYTES = 1024 * 1024
const PARTS_AT_ONCE = 6

/** Time each step needs before it starts. */
const SMALL_COPY_NEEDS_MS = 20_000
const TRANSCRIBE_NEEDS_MS = 120_000
const PICK_NEEDS_MS = 15_000
const SECTION_NEEDS_MS = 30_000
/**
 * The least a long X video's moment needs, start to file (the caller's gate). With the watch after it,
 * more than an ordinary hunt slot: a long X video waits for a slot of its own (420 s), as long YouTube does.
 */
export const X_MOMENT_MIN_MS = SMALL_COPY_NEEDS_MS + TRANSCRIBE_NEEDS_MS + PICK_NEEDS_MS + SECTION_NEEDS_MS

const minutes = (seconds: number) => Math.max(1, Math.round(seconds / 60))

/**
 * Why a pasted X video of this length cannot be used, in the operator's words, or null when it can (a
 * clip, or a long video whose moment can be cut). Names the real length and the limit. PURE.
 */
export function longXRefusal(seconds: number, options: { clipMaxSeconds: number; momentsOn: boolean }): string | null {
  if (seconds <= options.clipMaxSeconds) return null
  if (!options.momentsOn) return `this video is ${minutes(seconds)} minutes long; only clips up to ${minutes(options.clipMaxSeconds)} minutes can be used.`
  if (seconds > X_LONG_MAX_SECONDS) return `this video is ${minutes(seconds)} minutes long; only videos up to ${minutes(X_LONG_MAX_SECONDS)} minutes can be cut to their best moment.`
  return null
}

/** The transcript's parts: where each starts and how long it is. PURE. */
export function transcriptParts(durationSeconds: number, partSeconds = TRANSCRIPT_PART_SECONDS): Array<{ start: number; seconds: number }> {
  const parts: Array<{ start: number; seconds: number }> = []
  for (let start = 0; start < durationSeconds - 0.5; start += partSeconds) parts.push({ start, seconds: Math.min(partSeconds, durationSeconds - start) })
  return parts
}

export interface HlsVariant { uri: string; width: number; height: number; bandwidth: number; audioGroup: string | null }
export interface HlsSegment { uri: string; start: number; end: number }

/** A playlist line's attributes (`KEY=value,KEY="quoted, value"`). PURE. */
function attributes(line: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const m of line.matchAll(/([A-Z0-9-]+)=("([^"]*)"|[^,]*)/g)) out[m[1]] = m[3] ?? m[2]
  return out
}

const resolve = (uri: string, base: string) => new URL(uri, base).toString()

/** The master playlist's video variants and sound tracks (by group), every address made absolute. PURE. */
export function parseMasterPlaylist(text: string, baseUrl: string): { variants: HlsVariant[]; audio: Record<string, string> } {
  const lines = text.split(/\r?\n/).map((l) => l.trim())
  const audio: Record<string, string> = {}
  const variants: HlsVariant[] = []
  for (const [i, line] of lines.entries()) {
    if (line.startsWith('#EXT-X-MEDIA:')) {
      const a = attributes(line.slice('#EXT-X-MEDIA:'.length))
      if (a.TYPE === 'AUDIO' && a['GROUP-ID'] && a.URI) audio[a['GROUP-ID']] = resolve(a.URI, baseUrl)
    } else if (line.startsWith('#EXT-X-STREAM-INF:')) {
      const a = attributes(line.slice('#EXT-X-STREAM-INF:'.length))
      const uri = lines.slice(i + 1).find((l) => l && !l.startsWith('#'))
      const [width, height] = (a.RESOLUTION ?? '').split('x').map(Number)
      if (uri && width > 0 && height > 0) variants.push({ uri: resolve(uri, baseUrl), width, height, bandwidth: Number(a.BANDWIDTH) || 0, audioGroup: a.AUDIO ?? null })
    }
  }
  return { variants, audio }
}

/** The sharpest variant whose short edge is at most 1080 (a 4K copy only slows every later step). PURE. */
export function bestVariant(variants: readonly HlsVariant[]): HlsVariant | null {
  const fit = variants.filter((v) => Math.min(v.width, v.height) <= 1080)
  return [...(fit.length ? fit : variants)].sort((a, b) => b.width * b.height - a.width * a.height || b.bandwidth - a.bandwidth)[0] ?? null
}

/** A media playlist's init part and its timed parts, every address made absolute. PURE. */
export function parseMediaPlaylist(text: string, baseUrl: string): { init: string | null; segments: HlsSegment[] } {
  let init: string | null = null
  const segments: HlsSegment[] = []
  let at = 0
  let pending: number | null = null
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (line.startsWith('#EXT-X-MAP:')) {
      const uri = attributes(line.slice('#EXT-X-MAP:'.length)).URI
      if (uri) init = resolve(uri, baseUrl)
    } else if (line.startsWith('#EXTINF:')) {
      const seconds = Number.parseFloat(line.slice('#EXTINF:'.length))
      pending = Number.isFinite(seconds) && seconds > 0 ? seconds : null
    } else if (line && !line.startsWith('#') && pending !== null) {
      segments.push({ uri: resolve(line, baseUrl), start: at, end: at + pending })
      at += pending
      pending = null
    }
  }
  return { init, segments }
}

/** The parts that cover `from`–`to`, in order. PURE. */
export function segmentsCovering(segments: readonly HlsSegment[], from: number, to: number): HlsSegment[] {
  return segments.filter((s) => s.end > from && s.start < to)
}

/** Whisper's words for each part (timed from that part's start) → the whole video's speech lines. PURE. */
export function transcriptFromParts(parts: ReadonlyArray<{ start: number; words: readonly SpokenWord[] }>, toLines: (words: readonly SpokenWord[]) => TranscriptLine[]): TranscriptLine[] {
  const words = parts.flatMap((p) => p.words.map((w) => ({ text: w.text, start: w.start + p.start, end: w.end + p.start }))).sort((a, b) => a.start - b.start)
  return toLines(words).filter((l) => l.text.trim() && l.end > l.start)
}

const execFileAsync = promisify(execFile)

type Fail = { ok: false; code: 'unavailable' | 'unsupported_post' | 'too_large' | 'vendor_error'; reason: string; costRefs: ReelCostRef[] }
export type XMomentResult =
  | { ok: true; path: string; bytes: number; durationSeconds: number; moment: YouTubeMoment; sectionStartSeconds: number; costRefs: ReelCostRef[] }
  | Fail

type Deps = {
  download?: typeof downloadBoundedVideo
  fetchText?: (url: string) => Promise<string | null>
  transcribe?: (service: SupabaseClient, params: TranscribeParams) => Promise<TranscribeOutcome>
  toLines?: (words: readonly SpokenWord[]) => TranscriptLine[]
  call?: Parameters<typeof pickMoment>[2]['call']
  mux?: (videoPath: string, audioPath: string | null, outPath: string, timeoutMs: number) => Promise<void>
  probe?: (path: string) => Promise<{ width: number | null; height: number | null; hasAudio?: boolean } | null>
}

/** A playlist from X's CDN: its host checked first, no redirects, bounded by time and size. Null on any failure. */
async function fetchPlaylist(url: string): Promise<string | null> {
  if (!hostMatchesSuffixes(url, X_VIDEO_HOST_SUFFIXES, { httpsOnly: true })) return null
  try {
    const res = await safeFetch(url, { signal: AbortSignal.timeout(PLAYLIST_TIMEOUT_MS) }, { maxRedirects: 0, connectTimeIpCheck: true })
    if (!res.ok) { await res.body?.cancel().catch(() => undefined); return null }
    return await readCapped(res, PLAYLIST_MAX_BYTES)
  } catch {
    return null
  }
}

/** The video (and its separate sound, when there is one) joined into one MP4, its timeline from 0, nothing encoded again. */
async function muxCopy(videoPath: string, audioPath: string | null, outPath: string, timeoutMs: number): Promise<void> {
  const binary = ffmpegBinaryPath()
  if (!binary) throw new Error('ffmpeg is not available')
  const inputs = audioPath ? ['-i', videoPath, '-i', audioPath, '-map', '0:v:0', '-map', '1:a:0'] : ['-i', videoPath, '-map', '0:v:0', '-map', '0:a:0?']
  await execFileAsync(binary, ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', ...inputs, '-c', 'copy', '-movflags', '+faststart', outPath], { timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024 })
}

/**
 * Download only the best moment of a long X video. `story` is what the operator asked and the post's
 * own words. Ends by `waitMs`. Never throws: every way out is "no clip", with the reason.
 */
export async function downloadXMoment(video: XVideo, story: string, options: {
  destPath: string
  /** A directory of the caller's, removed by it: the work files go in a folder inside, removed here. */
  workDir: string
  maxBytes: number
  sink?: CostSink
  waitMs?: number
  deps?: Deps
}): Promise<XMomentResult> {
  const costRefs: ReelCostRef[] = []
  const fail = (code: Fail['code'], reason: string): Fail => ({ ok: false, code, reason, costRefs })
  const seconds = video.durationSeconds
  if (seconds == null) return fail('unavailable', 'X did not say how long the video is, so its moment cannot be found.')
  if (seconds > X_LONG_MAX_SECONDS) return fail('unsupported_post', `This video is ${minutes(seconds)} minutes long; only videos up to ${minutes(X_LONG_MAX_SECONDS)} minutes can be cut to their best moment.`)
  if (!video.hlsUrl || !video.smallestVideoUrl) return fail('unavailable', 'X offers no copy of this video that can be cut to a moment.')
  const workspaceId = options.sink?.workspaceId
  if (!workspaceId) return fail('vendor_error', 'Its speech cannot be read without a workspace to record the cost.')
  const service = options.sink!.service as SupabaseClient
  const deadline = Date.now() + Math.max(60_000, Math.min(300_000, options.waitMs ?? 240_000))
  const left = () => deadline - Date.now()
  if (left() < X_MOMENT_MIN_MS - SMALL_COPY_NEEDS_MS) return fail('vendor_error', 'There was no time left to find its moment.')
  const dir = join(options.workDir, `x-moment-${randomUUID().slice(0, 8)}`)
  await mkdir(dir, { recursive: true })
  const download = options.deps?.download ?? downloadBoundedVideo
  try {
    // 1. The speech, from the smallest copy (the whole video).
    // 1.25: the sound and the container ride on top of the listed video bitrate.
    const estimate = ((video.smallestBitrate ?? 0) / 8) * seconds * 1.25
    if (estimate > options.maxBytes) return fail('too_large', `This video is ${minutes(seconds)} minutes long; even its smallest copy is too large to read.`)
    const small = await download(video.smallestVideoUrl, {
      destPath: join(dir, 'small.mp4'),
      maxBytes: options.maxBytes,
      allowHostSuffixes: X_VIDEO_HOST_SUFFIXES,
      connectTimeIpCheck: true,
      timeoutMs: Math.max(10_000, Math.min(90_000, left() - TRANSCRIBE_NEEDS_MS - PICK_NEEDS_MS - SECTION_NEEDS_MS)),
    })
    if (!small.ok) return fail(/limit/i.test(small.reason) ? 'too_large' : 'vendor_error', `Its speech could not be read: ${small.reason}`)
    const transcribe = options.deps?.transcribe ?? (async (s: SupabaseClient, p: TranscribeParams) => (await import('@/lib/clip-reel/reel-subtitles')).transcribeReelWindow(s, p))
    const toLines = options.deps?.toLines ?? (await import('@/lib/clip-reel/reel-subtitles')).speechLines
    // One ledger row per part and run (the ledger keys on it).
    const runKey = `x-moment:${randomUUID()}`
    const budgetMs = Math.max(30_000, Math.min(150_000, left() - PICK_NEEDS_MS - SECTION_NEEDS_MS))
    const heard = await Promise.all(transcriptParts(seconds).map(async (part, i) => {
      const partDir = join(dir, `speech-${i}`)
      await mkdir(partDir, { recursive: true })
      const outcome = await transcribe(service, {
        clipPath: small.path, startSeconds: part.start, durationSeconds: part.seconds, workDir: partDir,
        workspaceId, ownerUserId: options.sink?.actorUserId ?? null, planItemId: options.sink?.planItemId ?? null,
        externalId: `${runKey}:${i}`, budgetMs,
      }).catch((error: unknown) => ({ ok: false as const, reason: (error as Error).message, costs: [] as ReelCostRef[] }))
      costRefs.push(...outcome.costs)
      return { start: part.start, outcome }
    }))
    // The small copy and the parts' audio are done with: freed before the moment's parts land (/tmp is small).
    await rm(small.path, { force: true }).catch(() => undefined)
    await Promise.all(heard.map((_, i) => rm(join(dir, `speech-${i}`), { recursive: true, force: true }).catch(() => undefined)))
    const lines = transcriptFromParts(heard.flatMap((h) => (h.outcome.ok ? [{ start: h.start, words: h.outcome.words }] : [])), toLines)
    if (lines.length < 3) {
      const why = heard.find((h) => !h.outcome.ok)
      return fail('unavailable', why && !why.outcome.ok ? `Its speech could not be transcribed to find the moment (${why.outcome.reason.slice(0, 160)}).` : 'It has too little speech to find the moment in.')
    }

    // 2. The moment, checked against the transcript.
    const moment = await pickMoment(lines, story, {
      timeoutMs: left() - SECTION_NEEDS_MS, sink: options.sink, call: options.deps?.call, highlight: true, operation: X_MOMENT_OPERATION, tag: 'styled.x-moment',
    })
    if (!moment) return fail('unavailable', 'No moment in its speech could be picked for a highlight.')

    // 3. Only that part, at the best quality, from the post's HLS parts.
    if (left() < SECTION_NEEDS_MS / 2) return fail('vendor_error', 'There was no time left to download its moment.')
    const fetchText = options.deps?.fetchText ?? fetchPlaylist
    const master = await fetchText(video.hlsUrl)
    const parsed = master ? parseMasterPlaylist(master, video.hlsUrl) : null
    const variant = parsed ? bestVariant(parsed.variants) : null
    if (!parsed || !variant) return fail('vendor_error', 'Its moment could not be downloaded: X\'s playlist could not be read.')
    const audioUrl = variant.audioGroup ? parsed.audio[variant.audioGroup] ?? null : null
    const [videoList, audioList] = await Promise.all([fetchText(variant.uri), audioUrl ? fetchText(audioUrl) : Promise.resolve(null)])
    const videoMedia = videoList ? parseMediaPlaylist(videoList, variant.uri) : null
    const audioMedia = audioList && audioUrl ? parseMediaPlaylist(audioList, audioUrl) : null
    if (!videoMedia?.segments.length || (audioUrl && !audioMedia?.segments.length)) return fail('vendor_error', 'Its moment could not be downloaded: X\'s playlist could not be read.')
    const from = Math.max(0, moment.startSeconds - SECTION_MARGIN_SECONDS)
    const to = moment.endSeconds + SECTION_MARGIN_SECONDS
    const videoParts = segmentsCovering(videoMedia.segments, from, to)
    if (!videoParts.length) return fail('vendor_error', 'Its moment could not be downloaded: the playlist does not reach it.')
    const sectionStart = videoParts[0].start
    const sectionEnd = videoParts[videoParts.length - 1].end
    const audioParts = audioMedia ? segmentsCovering(audioMedia.segments, sectionStart + 0.01, sectionEnd - 0.01) : []
    if (audioMedia && !audioParts.length) return fail('vendor_error', 'Its moment could not be downloaded: the playlist has no sound for it.')

    let total = 0
    const fetchJoined = async (name: string, init: string | null, parts: readonly HlsSegment[]): Promise<string | null> => {
      const urls = [...(init ? [init] : []), ...parts.map((p) => p.uri)]
      const files: string[] = new Array(urls.length)
      let failed: string | null = null
      for (let i = 0; i < urls.length && !failed; i += PARTS_AT_ONCE) {
        await Promise.all(urls.slice(i, i + PARTS_AT_ONCE).map(async (url, k) => {
          const got = await download(url, {
            destPath: join(dir, `${name}-${String(i + k).padStart(4, '0')}.m4s`),
            maxBytes: Math.max(1, options.maxBytes - total),
            allowHostSuffixes: X_VIDEO_HOST_SUFFIXES,
            connectTimeIpCheck: true,
            timeoutMs: Math.max(5_000, Math.min(30_000, left())),
            acceptTypes: ['video/', 'audio/', 'application/octet-stream'],
          })
          if (!got.ok) { failed ??= got.reason; return }
          total += got.bytes
          files[i + k] = got.path
        }))
        if (total > options.maxBytes) failed ??= 'the moment is larger than the download limit'
      }
      if (failed) return null
      const joined = join(dir, `${name}.mp4`)
      await writeFile(joined, Buffer.alloc(0))
      for (const file of files) await appendFile(joined, await readFile(file))
      return joined
    }
    const videoPath = await fetchJoined('video', videoMedia.init, videoParts)
    const audioPath = audioMedia ? await fetchJoined('audio', audioMedia.init, audioParts) : null
    if (!videoPath || (audioMedia && !audioPath)) return fail('vendor_error', 'Its moment could not be downloaded: a part of it did not arrive.')
    try {
      await (options.deps?.mux ?? muxCopy)(videoPath, audioPath, options.destPath, Math.max(10_000, Math.min(60_000, left())))
    } catch (error) {
      console.error('[x-moment] mux failed', { error: (error as Error).message?.slice(0, 500) })
      return fail('vendor_error', 'Its moment could not be put together from its parts.')
    }
    const probed = await (options.deps?.probe ?? ((path: string) => probeMedia(path).catch(() => null)))(options.destPath)
    if (!probed?.width || !probed.height || probed.hasAudio === false) return fail('vendor_error', 'Its moment came back broken (no picture or no sound).')
    return {
      ok: true,
      path: options.destPath,
      bytes: (await stat(options.destPath)).size,
      durationSeconds: sectionEnd - sectionStart,
      moment,
      sectionStartSeconds: sectionStart,
      costRefs,
    }
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
}
