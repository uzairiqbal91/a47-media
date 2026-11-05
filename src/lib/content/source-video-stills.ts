/**
 * ENG-1820 (4/4) — still frames from the YouTube video a carousel was made from.
 *
 * Aurum, 2 Nov: "pick up images directly from the podcast" got AI stock art and text-only slides,
 * because the photo desk can only search the web and a niche podcast has nothing there. The video
 * itself has the speaker's face and the studio in every second. When the deck's research source is a
 * pasted YouTube video, a short section is cut at the moments its exact quotes were said (part 2 put
 * their timestamps in the source) and a few frames a second apart are read from each section's file
 * where Apify holds it, in one decode pass — no re-encode (review of #2226: six 4K conversions at once
 * would starve the render). ENG-1893 — a slide with three photo panels shows three different stills,
 * so each paid section gives up to {@link FRAMES_PER_SECTION} frames for no extra vendor call.
 * Near-identical frames (a static podcast shot) are dropped. The rest are stored for good
 * beside the slides and join the cited photos the matcher chooses from, so each must still fit its
 * slide to be placed. Each still leaves out the frame's edges, where a channel's logo sits (ENG-1874). A later render of the same run reuses them and pays nothing again.
 *
 * Bounded by a hard deadline (whatever is done by then is used), claimed so two renders at once do not
 * both pay, and never throws: any failure is fewer stills, and the photo desk works as before.
 */
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { SupabaseClient } from '@supabase/supabase-js'

import { normalizeSources, type Source } from '@/lib/content/sources'
import { readShotMap, shotMoments, type ShotMapRecord } from '@/lib/content/video-shot-map'
import { VERBATIM_QUOTES_LABEL, VIDEO_SUMMARY_LABEL } from '@/lib/ingest/youtube-quote-bank-format'

const execFileAsync = promisify(execFile)

/** The most paid sections one deck takes for its stills (each a section run, ~6.5¢ at 4K). */
export const MAX_VIDEO_STILLS = 4
/**
 * ENG-1893 (Andre, 5 Nov: "cut more moments") — the most paid sections a deck whose look stacks
 * several photos per slide takes: one moment per panel. A podcast camera barely moves in a second,
 * so frames of one section are near copies (staging aa35a041: 3 distinct shots for 8 panels). About
 * 6.5¢ a section, so up to ~26¢ more than {@link MAX_VIDEO_STILLS}.
 */
export const MAX_VIDEO_STILLS_FOR_PANELS = 8
/** ENG-1893 — the most sections run at once; the rest start as one ends (staging 149df6c3). */
export const SECTION_CONCURRENCY = 4
/**
 * ENG-1893 — frames read from each section's file, {@link FRAME_STEP_SECONDS} apart, in one decode
 * pass of the file already downloaded: more distinct stills for no further vendor call.
 */
export const FRAMES_PER_SECTION = 3
/** Seconds between the frames read from one section (its file runs ~4 s). */
export const FRAME_STEP_SECONDS = 1
/**
 * ENG-1893 — the most stills one deck returns to the photo desk: twice the sections, not all
 * 12 frames. Every still is a candidate the matcher reads and the assignment's bitmask counts
 * (`assignCarouselImages`, under 31 bits with the cited, web and operator photos), so the extra
 * frames are taken round by round (every section's first frame, then its second…) up to this.
 */
export const MAX_VIDEO_STILL_CANDIDATES = 8
/** Where the stills live: public beside the deck's own slide PNGs, so a later render can reuse them. */
const STILLS_BUCKET = 'A47'
const stillsFolder = (runId: string) => `Graphic/${runId}/video-stills`
const CLAIM_FILE = 'claim.json'
/** Written when an attempt has finished, whatever it got: the run never pays for stills twice. */
const DONE_FILE = 'done.json'
/** A claim older than this with nothing stored is a render that died: the next one may try again. */
const CLAIM_STALE_MS = 10 * 60_000
/** Each section: a few seconds from the quote's start (the section adds its own 8 s margins). */
const STILL_WINDOW_SECONDS = 2
/** A still's section has 1 s either side: a ~4 s file, not a clip's 20 s (staging, 3 Nov: aborted at 110 s). */
const STILL_MARGIN_SECONDS = 1
/** Two frames this alike (of 64 bits) are the same shot. */
const SAME_SHOT_BITS = 6
/**
 * ENG-1874 — the share of each edge a still leaves out. A channel's logo sits in a corner of the frame
 * (prod, 4 Nov: Aurum Story's "AS | DM" bug, top right, from x 85% and down to y 13%), and the photo
 * desk refuses any frame that carries one, so all four stills of a podcast failed as "watermarked".
 * The middle of a studio shot is the speakers; a slide shows a 3:4 window of it anyway.
 */
export const STILL_EDGE_TRIM = { x: 0.16, y: 0.15 } as const
/** The ffmpeg filter for one still: the frame without its edges, at most 1440 px. PURE. */
export function stillFrameFilter(trim: { x: number; y: number } = STILL_EDGE_TRIM): string {
  const keepW = (1 - 2 * trim.x).toFixed(2)
  const keepH = (1 - 2 * trim.y).toFixed(2)
  return `crop=iw*${keepW}:ih*${keepH}:iw*${trim.x.toFixed(2)}:ih*${trim.y.toFixed(2)},scale=1440:1440:force_original_aspect_ratio=decrease`
}

export interface VideoStill {
  imageUrl: string
  /** The video at that moment — the credit's link. */
  sourceUrl: string
  /** "Still from <channel> (YouTube)". */
  sourceName: string
  /**
   * The words the matcher's right-person check reads (it otherwise wants a page that names the face):
   * the video's title, its channel and the speakers its exact quotes name (review of #2226).
   */
  pageText: string
  /**
   * ENG-1907 — the speaker of the exact quote this still was cut at (`[45:22] Gary Ting: "…"`), when
   * the bank names one: the person on screen at that moment, for the right-person check.
   */
  quotedSpeaker?: string
}

/**
 * ENG-1907 — who said the exact quote at `at` seconds, from the source's quote bank: a frame read up to 3 s
 * into its section (`framesInSection`) still belongs to that quote. Undefined when no named quote is there. PURE.
 */
export function speakerAt(excerpt: string, at: number): string | undefined {
  const bankAt = excerpt.indexOf(VERBATIM_QUOTES_LABEL)
  if (bankAt < 0) return undefined
  const summaryAt = excerpt.indexOf(VIDEO_SUMMARY_LABEL)
  const bank = excerpt.slice(bankAt, summaryAt > bankAt ? summaryAt : undefined)
  for (const m of bank.matchAll(/\[(?:(\d{1,2}):)?(\d{1,2}):(\d{2})\] ([^:"\[\]]{2,60}): "/g)) {
    const t = Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3])
    const name = m[4].trim()
    if (at >= t - 1 && at <= t + 3 && name !== '(speaker not named)') return name
  }
  return undefined
}

/** The speakers the source's exact-quote section names: `[45:22] Gary Ting: "…"`. PURE. */
export function quotedSpeakers(excerpt: string): string[] {
  const names = [...excerpt.matchAll(/\[(?:\d{1,2}:)?\d{1,2}:\d{2}\] ([^:"\[\]]{2,60}): "/g)].map((m) => m[1].trim())
  return [...new Set(names.filter((n) => n !== '(speaker not named)'))]
}

const YOUTUBE_HOST = /^(?:www\.|m\.)?(?:youtube\.com|youtu\.be)$/i

function youtubeId(url: string): string | null {
  try {
    const u = new URL(url)
    if (!YOUTUBE_HOST.test(u.hostname)) return null
    if (/youtu\.be$/i.test(u.hostname)) return u.pathname.slice(1).split('/')[0] || null
    if (u.pathname === '/watch') return u.searchParams.get('v')
    const m = /^\/(?:shorts|live|embed)\/([\w-]{6,})/.exec(u.pathname)
    return m ? m[1] : null
  } catch {
    return null
  }
}

/** The deck's pasted YouTube video, when its research source is one (`source_class: video`). PURE. */
export function youtubeVideoSource(sources: readonly Source[]): { url: string; id: string; channel: string | null; title: string | null; excerpt: string } | null {
  for (const s of sources) {
    if (s.source_class !== 'video') continue
    const id = youtubeId(s.final_url ?? s.url) ?? youtubeId(s.url)
    if (!id) continue
    return { url: `https://www.youtube.com/watch?v=${id}`, id, channel: s.source_name?.trim() || null, title: s.title?.trim() || null, excerpt: s.excerpt ?? '' }
  }
  return null
}

const STAMP = /\[(?:(\d{1,2}):)?(\d{1,2}):(\d{2})\]/g
const seconds = (m: RegExpMatchArray) => (Number(m[1] ?? 0) * 3600) + Number(m[2]) * 60 + Number(m[3])

/**
 * The moments to take stills at: the exact quotes' times first (part 2's bank), then the summary's
 * timestamps, spread evenly to `count` and in the order said. Never two within 20 s. PURE.
 *
 * ENG-1893 (Andre, 5 Nov: "spread across video"; staging e553963b — five of eight quote moments fell
 * in the first eight minutes of a podcast, one camera shot, so the stacked panels showed one picture)
 * — with `quoteMoments` below `count`, only that many come from the quotes (one per slide's main
 * photo); the rest are spaced evenly over the video's timeline (its first to last timestamp), where
 * the other camera angles and close-ups are.
 */
export function stillTimes(excerpt: string, count: number, quoteMoments?: number): number[] {
  if (count <= 0) return []
  const summaryAt = excerpt.indexOf(VIDEO_SUMMARY_LABEL)
  const bankAt = excerpt.indexOf(VERBATIM_QUOTES_LABEL)
  const bankText = bankAt < 0 ? '' : excerpt.slice(bankAt, summaryAt > bankAt ? summaryAt : undefined)
  const restText = bankAt < 0 ? excerpt : summaryAt > bankAt ? excerpt.slice(summaryAt) : ''
  const distinct = (list: number[]) => list.filter((t, i) => list.findIndex((u) => Math.abs(u - t) < 20) === i)
  const quotes = distinct([...bankText.matchAll(STAMP)].map(seconds))
  const summary = distinct([...restText.matchAll(STAMP)].map(seconds)).filter((t) => !quotes.some((q) => Math.abs(q - t) < 20))
  const spread = (list: number[], n: number) => (list.length <= n ? list : Array.from({ length: n }, (_, i) => list[Math.round((i * (list.length - 1)) / Math.max(1, n - 1))]))
  const fromQuotes = (n: number) => (quotes.length >= n ? spread(quotes, n) : [...quotes, ...spread(summary, n - quotes.length)])
  if (quoteMoments === undefined || quoteMoments >= count) return [...new Set(fromQuotes(count))].sort((a, b) => a - b)
  const picked = fromQuotes(Math.max(0, quoteMoments))
  const timeline = [...quotes, ...summary]
  if (timeline.length === 0) return []
  const first = Math.min(...timeline)
  const last = Math.max(...timeline)
  const extra = count - picked.length
  for (let i = 0; i < extra; i++) {
    const at = Math.round(first + ((i + 0.5) * (last - first)) / extra)
    // Off a moment already taken, by half a minute either way; a timeline too short for it gives fewer.
    const free = [at, at + 30, at - 30, at + 60, at - 60].find((t) => t >= first && t <= last && !picked.some((p) => Math.abs(p - t) < 20))
    if (free !== undefined) picked.push(free)
  }
  return [...new Set(picked)].sort((a, b) => a - b)
}

/**
 * Where in a section's file its frame is read: two seconds in, the moment just before the quote. The
 * copy is 4K AV1 and a seek decodes from the keyframe at 0, so a late frame costs seconds of 4K decode
 * on one core per still (review of #2226); the speaker is on screen either side of their line. PURE.
 */
export function offsetInSection(at: number): number {
  // The section starts STILL_MARGIN_SECONDS before the quote (or at 0): half a second after that.
  return Math.min(at, STILL_MARGIN_SECONDS) + 0.5
}

/**
 * ENG-1893 — every frame read from a section: the first at {@link offsetInSection}, then one each
 * {@link FRAME_STEP_SECONDS} after, all inside the section's file (it ends STILL_WINDOW_SECONDS +
 * STILL_MARGIN_SECONDS after the quote). Each with the moment of the video it shows. PURE.
 */
export function framesInSection(at: number): Array<{ offset: number; moment: number }> {
  const start = at - Math.min(at, STILL_MARGIN_SECONDS)
  const length = Math.min(at, STILL_MARGIN_SECONDS) + STILL_WINDOW_SECONDS + STILL_MARGIN_SECONDS
  const first = offsetInSection(at)
  return Array.from({ length: FRAMES_PER_SECTION }, (_, k) => first + k * FRAME_STEP_SECONDS)
    .filter((offset) => offset < length)
    .map((offset) => ({ offset, moment: start + offset }))
}

/** ENG-1936 — the most the shot map may take of the stills' window (measured ~10 s: one 3 s actor run, 48 sheets, one vision call). */
export const SHOT_MAP_BUDGET_MS = 30_000

/** ENG-1936 — the people a video's title names: each pair of capitalised words ("Kenn Ricci"). PURE. */
export function titlePeople(title: string | null | undefined): string[] {
  return [...new Set([...(title ?? '').matchAll(/\b([A-Z][a-z'’-]+ [A-Z][a-z'’-]+)\b/g)].map((m) => m[1]))]
}

/** A stored still's path → the moment it shows, from its file name `still-<seconds>.jpg`. PURE. */
function storedSeconds(name: string): number | null {
  const m = /^still-(\d+)\.jpg$/.exec(name)
  return m ? Number(m[1]) : null
}

/** Bits that differ between two 64-character difference hashes ("0"/"1"). PURE. */
export function hashDistance(a: string, b: string): number {
  let bits = Math.abs(a.length - b.length)
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) bits++
  return bits
}

export interface StillDeps {
  /** Run one section; its file's address where the vendor holds it. */
  runSection: typeof import('@/lib/ingest/youtube-moment').runYouTubeSection
  /**
   * JPEG frames at each of `offsets` (seconds, ascending, evenly spaced) into the section file at
   * `fileUrl`: fetched once with the token, read in one decode pass, no re-encode. A frame that could
   * not be read is null in its place.
   */
  grabFrames: (fileUrl: string, offsets: number[], options?: { trim?: { x: number; y: number } }) => Promise<Array<Buffer | null>>
  /** A 64-bit difference hash of the frame, for dropping repeats of one shot. */
  frameHash: (jpeg: Buffer) => Promise<string>
  /** ENG-1936 — the video's shot map (`readShotMap`); a test passes its own. */
  readShotMap?: typeof readShotMap
}

/** The section files' host, read with the account's bearer token like every other reader of them. */
const APIFY_FILE_HOSTS = ['api.apify.com'] as const
const MAX_SECTION_BYTES = 80 * 1024 * 1024

/** ENG-1936 — the stills' vendor and frame readers, shared with the chat's `find_video_stills`. */
export async function videoStillDeps(): Promise<StillDeps> {
  return defaultDeps()
}

async function defaultDeps(): Promise<StillDeps> {
  const [{ runYouTubeSection }, { ffmpegBinaryPath }, { downloadBoundedVideo }, sharp] = await Promise.all([
    import('@/lib/ingest/youtube-moment'),
    import('@/lib/clip-reel/compose-seventy-thirty'),
    import('@/lib/net/download-bounded-video'),
    import('sharp').then((m) => m.default),
  ])
  // One frame grab at a time: each decodes a little 4K AV1 on a one-core function.
  let queue: Promise<unknown> = Promise.resolve()
  const oneAtATime = <T>(task: () => Promise<T>): Promise<T> => {
    const run = queue.then(task, task)
    queue = run.catch(() => null)
    return run
  }
  return {
    runSection: runYouTubeSection,
    grabFrames: async (fileUrl, offsets, options) => {
      const none = offsets.map(() => null)
      const binary = ffmpegBinaryPath()
      if (!binary || offsets.length === 0) return none
      const dir = await mkdtemp(join(tmpdir(), 'video-still-'))
      try {
        // The record is read the way the reel path reads it: bounded, on Apify's host, with the token in
        // a header (never on a command line), into a local file ffmpeg can seek without range requests.
        const token = process.env.APIFY_TOKEN?.trim()
        const section = join(dir, 'section.mp4')
        const got = await downloadBoundedVideo(fileUrl, {
          destPath: section,
          maxBytes: MAX_SECTION_BYTES,
          allowHostSuffixes: APIFY_FILE_HOSTS,
          connectTimeIpCheck: true,
          timeoutMs: 45_000,
          ...(token ? { headers: { authorization: `Bearer ${token}` } } : {}),
        })
        if (!got.ok) return none
        // ENG-1893 — one decode pass from the first offset: `fps` takes one frame each step after it.
        const step = offsets.length > 1 ? offsets[1] - offsets[0] : 1
        return await oneAtATime(async () => {
          await execFileAsync(binary, [
            '-hide_banner', '-nostdin', '-y', '-ss', offsets[0].toFixed(2), '-i', section, '-frames:v', String(offsets.length),
            '-vf', `fps=1/${step},${stillFrameFilter(options?.trim)}`, '-q:v', '3', join(dir, 'frame-%d.jpg'),
          ], { timeout: 45_000, maxBuffer: 8 * 1024 * 1024 })
          return Promise.all(offsets.map((_, k) => readFile(join(dir, `frame-${k + 1}.jpg`)).catch(() => null)))
        })
      } catch {
        return none
      } finally {
        await rm(dir, { recursive: true, force: true }).catch(() => {})
      }
    },
    frameHash: async (jpeg) => {
      const px = await sharp(jpeg).greyscale().resize(9, 8, { fit: 'fill' }).raw().toBuffer()
      let hash = ''
      for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) hash += px[y * 9 + x] > px[y * 9 + x + 1] ? '1' : '0'
      return hash
    },
  }
}

/**
 * The stills for a deck made from a YouTube video: the stored ones when a render already took them,
 * otherwise up to `count` new ones, all done by `deadline` (what is done by then is used). Never throws.
 */
export async function videoStillsForDeck(params: {
  sources: readonly Source[]
  count: number
  runId: string
  workspaceId: string
  serviceClient: SupabaseClient
  deadline: number
  /** An export reads what is stored and never runs anything. */
  storedOnly?: boolean
  /** ENG-1893 — the most sections to pay for ({@link MAX_VIDEO_STILLS} when absent). */
  maxSections?: number
  /** ENG-1893 — how many moments come from the quotes; the rest are spread over the video (`stillTimes`). */
  quoteMoments?: number
  /**
   * ENG-1936 — the rest come from the video's shot map instead (`readShotMap`): one moment of each
   * camera shot of the video's people, so the panels show different shots. Falls back to the spread
   * when the map cannot be read. Off with `VIDEO_SHOT_MAP_DISABLED=1`.
   */
  shotMap?: boolean
  deps?: StillDeps
  now?: () => number
}): Promise<VideoStill[]> {
  const now = params.now ?? Date.now
  const video = youtubeVideoSource(params.sources)
  if (!video || params.count <= 0) return []
  const storage = params.serviceClient.storage.from(STILLS_BUCKET)
  const folder = stillsFolder(params.runId)
  const credit = `Still from ${video.channel ?? 'the video'} (YouTube)`
  const pageText = [video.title, video.channel, ...quotedSpeakers(video.excerpt)].filter(Boolean).join(' — ')
  // The A47 bucket is PRIVATE (staging and prod): a public URL is "Bucket not found", so the matcher
  // measured nothing and placed none (staging, 3 Nov). Signed for the hour the render needs, as the
  // operator's own photos are.
  const still = async (path: string, at: number): Promise<VideoStill | null> => {
    const { data } = await storage.createSignedUrl(path, 3600).catch(() => ({ data: null }))
    if (!data?.signedUrl) return null
    const quotedSpeaker = speakerAt(video.excerpt, at)
    return { imageUrl: data.signedUrl, sourceUrl: `https://youtu.be/${video.id}?t=${Math.round(at)}`, sourceName: credit, pageText, ...(quotedSpeaker ? { quotedSpeaker } : {}) }
  }
  const present = (list: Array<VideoStill | null>) => list.filter((s): s is VideoStill => s !== null)
  try {
    const listed = await storage.list(folder).catch(() => ({ data: null }))
    const files = listed.data ?? []
    const stored = files
      .map((f) => ({ name: f.name, at: storedSeconds(f.name) }))
      .filter((f): f is { name: string; at: number } => f.at !== null)
      .sort((a, b) => a.at - b.at)
    // ENG-1893 — a run stored up to MAX_VIDEO_STILL_CANDIDATES (several frames per section); older ones fewer.
    if (stored.length > 0 || params.storedOnly) return present(await Promise.all(stored.slice(0, MAX_VIDEO_STILL_CANDIDATES).map((f) => still(`${folder}/${f.name}`, f.at))))
    // A finished attempt that got none is not paid for again on every render (review of #2226).
    if (files.some((f) => f.name === DONE_FILE)) return []
    // Another render of this run is taking them now: do not pay twice (review of #2226).
    const claim = files.find((f) => f.name === CLAIM_FILE) as { created_at?: string; updated_at?: string } | undefined
    const claimedAt = claim ? Date.parse(claim.updated_at ?? claim.created_at ?? '') : NaN
    if (claim && !(now() - claimedAt > CLAIM_STALE_MS)) return []

    const sectionCount = Math.min(Math.min(params.maxSections ?? MAX_VIDEO_STILLS, MAX_VIDEO_STILLS_FOR_PANELS), params.count)
    let times = stillTimes(video.excerpt, sectionCount, params.quoteMoments)
    if (times.length === 0) return []
    await storage.upload(`${folder}/${CLAIM_FILE}`, new Blob([JSON.stringify({ at: new Date(now()).toISOString() })], { type: 'application/json' }), { upsert: true }).catch(() => null)
    const deps = params.deps ?? await defaultDeps()
    const sink = { service: params.serviceClient, workspaceId: params.workspaceId, runId: params.runId }
    // ENG-1936 — the panels' moments from the video's shots: one quote moment per slide, then a moment of
    // each camera shot of the video's people the quotes do not already show. Read inside this claim, so a
    // later render (stored stills, or this done file) never maps or pays again.
    let shotMapRecord: ShotMapRecord | undefined
    if (params.shotMap && params.quoteMoments !== undefined && params.quoteMoments < sectionCount && process.env.VIDEO_SHOT_MAP_DISABLED !== '1') {
      const names = [...new Set([...titlePeople(video.title), ...quotedSpeakers(video.excerpt)])]
      const map = await (deps.readShotMap ?? readShotMap)({
        videoId: video.id,
        names,
        // Its own slice: the sections still get the rest of the window.
        deadline: Math.min(params.deadline, now() + SHOT_MAP_BUDGET_MS),
        sink,
        attribution: { runId: params.runId, workspaceId: params.workspaceId },
      })
      shotMapRecord = map.record
      if ('shots' in map) {
        const quoteTimes = stillTimes(video.excerpt, params.quoteMoments)
        const fromShots = shotMoments({ shots: map.shots, frames: map.frames, labels: map.labels, wanted: names, quoteTimes, count: sectionCount })
        if (fromShots.length > quoteTimes.length) times = fromShots
        else shotMapRecord = { ...map.record, reason: 'no shot beyond the quote moments' }
      }
    }

    /** `at`: the moment of the video the frame shows; `round`: its place in its section (0 = first). */
    const frames: Array<{ at: number; round: number; jpeg: Buffer }> = []
    /** ENG-1893 — why a moment gave no frame, for the record (staging 149df6c3: 8 tried, 0 kept, no trace). */
    const failures: Array<{ at: number; reason: string }> = []
    const section = async (at: number) => {
      try {
        // Up to 150 s per run, as the reel path waits (ENG-1836): YouTube can take a minute to hand over a stream.
        const run = await deps.runSection(video.url, { startSeconds: at, endSeconds: at + STILL_WINDOW_SECONDS }, { deadline: params.deadline, waitMs: 150_000, marginSeconds: STILL_MARGIN_SECONDS, sink })
        if (!run.ok) { failures.push({ at, reason: run.reason.slice(0, 160) }); return }
        if (now() > params.deadline) { failures.push({ at, reason: 'past the deadline' }); return }
        const wanted = framesInSection(at)
        const jpegs = await deps.grabFrames(run.fileUrl, wanted.map((frame) => frame.offset))
        wanted.forEach((frame, round) => {
          const jpeg = jpegs[round]
          if (jpeg) frames.push({ at: frame.moment, round, jpeg })
        })
        if (!jpegs.some(Boolean)) failures.push({ at, reason: 'no frame could be read' })
      } catch (error) {
        // ENG-1893 — one moment's failure is that moment's: it never ends the others' wait.
        failures.push({ at, reason: (error instanceof Error ? error.message : String(error)).slice(0, 160) })
      }
    }
    // ENG-1893 — at most SECTION_CONCURRENCY sections at once (8 started together on staging 149df6c3
    // and none came back): the rest start as one ends, all inside the same deadline.
    const queue = [...times]
    const work = Promise.all(Array.from({ length: Math.min(SECTION_CONCURRENCY, queue.length) }, async () => {
      for (let at = queue.shift(); at !== undefined; at = queue.shift()) {
        if (now() > params.deadline) { failures.push({ at, reason: 'not started: past the deadline' }); continue }
        await section(at)
      }
    }))
    // The hard stop: whatever is done by the deadline is used; a section still running is abandoned.
    await Promise.race([work.catch(() => {}), new Promise((resolve) => setTimeout(resolve, Math.max(0, params.deadline - now())))])

    // Every section's first frame before any second one, so the cap keeps each moment; then repeats
    // of one shot (within a section or across) are dropped.
    const kept: Array<{ at: number; jpeg: Buffer; hash: string | null }> = []
    for (const frame of [...frames].sort((a, b) => a.round - b.round || a.at - b.at)) {
      if (kept.length >= MAX_VIDEO_STILL_CANDIDATES) break
      const hash = await deps.frameHash(frame.jpeg).catch(() => null)
      if (hash !== null && kept.some((k) => k.hash !== null && hashDistance(k.hash, hash) <= SAME_SHOT_BITS)) continue
      kept.push({ at: frame.at, jpeg: frame.jpeg, hash })
    }
    kept.sort((a, b) => a.at - b.at)
    const uploaded = await Promise.all(kept.map(async ({ at, jpeg }) => {
      // Whole seconds: a section's frames are a second apart, so each has its own name.
      const path = `${folder}/still-${Math.floor(at)}.jpg`
      const { error } = await storage.upload(path, jpeg, { contentType: 'image/jpeg', upsert: true })
      return error ? null : still(path, Math.floor(at))
    }))
    const stills = present(uploaded)
    if (failures.length > 0) console.warn('[video-stills] moments gave no frame', { runId: params.runId, tried: times.length, kept: stills.length, failures })
    await storage.upload(`${folder}/${DONE_FILE}`, new Blob([JSON.stringify({ stills: stills.length, tried: times.length, ...(failures.length ? { failures } : {}), ...(shotMapRecord ? { shot_map: shotMapRecord, moments: times } : {}) })], { type: 'application/json' }), { upsert: true }).catch(() => null)
    return stills
  } catch (error) {
    console.warn('[video-stills] skipped', { runId: params.runId, error: error instanceof Error ? error.message : String(error) })
    return []
  }
}

/** ENG-1936 step 6 — a stored still's file name, as the "Fix slides" panel sends it back. */
export const DECK_STILL_NAME = /^still-\d{1,6}\.jpg$/

export interface DeckStillChoice {
  /** `still-<seconds>.jpg` in the deck's run folder. */
  name: string
  /** The second of the video it shows. */
  at: number
  /** Signed for the hour: shown in the panel, and placed as it is when chosen. */
  imageUrl: string
  /** The video at that moment — the credit's link. */
  sourceUrl: string
  credit: string
}

/**
 * ENG-1936 step 6 (Andre, 5 Nov: "auto with swap") — the stills this deck's video already gave (stored
 * under the run when it was painted, so choosing one costs nothing), for the reviewer to put on a slide.
 * Empty when the piece has no YouTube video source or no stills were stored. `only` reads one name.
 */
export async function deckStillChoices(params: { serviceClient: SupabaseClient; runId: string; sources: unknown; only?: string }): Promise<DeckStillChoice[]> {
  const video = youtubeVideoSource(normalizeSources(params.sources))
  if (!video) return []
  const storage = params.serviceClient.storage.from(STILLS_BUCKET)
  const folder = stillsFolder(params.runId)
  const listed = await storage.list(folder).catch(() => ({ data: null }))
  const names = (listed.data ?? [])
    .map((f) => ({ name: f.name, at: storedSeconds(f.name) }))
    .filter((f): f is { name: string; at: number } => f.at !== null && (params.only === undefined || f.name === params.only))
    .sort((a, b) => a.at - b.at)
    .slice(0, MAX_VIDEO_STILL_CANDIDATES * 2)
  const credit = `Still from ${video.channel ?? 'the video'} (YouTube)`
  const signed = await Promise.all(names.map(async ({ name, at }) => {
    const { data } = await storage.createSignedUrl(`${folder}/${name}`, 3600).catch(() => ({ data: null }))
    return data?.signedUrl ? { name, at, imageUrl: data.signedUrl, sourceUrl: `https://youtu.be/${video.id}?t=${Math.round(at)}`, credit } : null
  }))
  return signed.filter((still): still is DeckStillChoice => still !== null)
}

/**
 * ENG-1936 step 6 (staging, 5 Nov: a still chosen for slide 2 was already slide 4's, so the repaint
 * refused the duplicate and painted artwork) — the slides of a render that show this still. PURE.
 */
export function slidesShowingStill(renderMetadata: unknown, still: { name: string; sourceUrl: string }): number[] {
  const slides = (renderMetadata as { slides?: unknown } | null)?.slides
  return (Array.isArray(slides) ? slides : []).flatMap((slide) => {
    const row = slide as { position?: unknown; content_asset?: { source_url?: unknown } } | null
    if (typeof row?.position !== 'number') return []
    const text = JSON.stringify(row)
    const shows = row.content_asset?.source_url === still.sourceUrl || text.includes(`/video-stills/${still.name}?`) || text.includes(`/video-stills/${still.name}"`)
    return shows ? [row.position] : []
  })
}

/**
 * ENG-1936 step 6 (staging, 6 Nov: a still chosen for slide 5 could not be placed — its design has no
 * place for a picture) — the slides of a render whose layout holds no picture. PURE.
 */
export function slidesWithoutPicturePlace(renderMetadata: unknown): number[] {
  const slides = (renderMetadata as { slides?: unknown } | null)?.slides
  return (Array.isArray(slides) ? slides : []).flatMap((slide) => {
    const row = slide as { position?: unknown; content_asset?: { reason_code?: unknown } } | null
    return typeof row?.position === 'number' && row.content_asset?.reason_code === 'layout_has_no_picture' ? [row.position] : []
  })
}
