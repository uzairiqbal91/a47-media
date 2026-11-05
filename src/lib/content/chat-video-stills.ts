/**
 * ENG-1936 step 2 — stills from a YouTube video the operator pasted in chat ("give me stills from
 * this video", "6 stills from 12:00–15:00"): up to {@link MAX_CHAT_VIDEO_STILLS} frames, each of a
 * different camera shot where the video has them (the shot map, step 1), each cut crisp from a 4 s
 * section of the video, stored for good with the workspace (Andre, 5 Nov: "keep them").
 *
 * Bounded by a deadline (whatever is done by then is kept) and never throws: the caller charges first
 * and refunds what does not arrive.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import type { CostAttribution } from '@/lib/ai/usage-meter'
import type { CostSink } from '@/lib/clip-reel/fetch-instagram-clip'
import { framesInSection, hashDistance, videoStillDeps, type StillDeps } from '@/lib/content/source-video-stills'
import { groupShots, labelShotsWithVision, rangeMoments, readShotMap, tileStats, type ShotMapRecord } from '@/lib/content/video-shot-map'
import { youtubeVideoId } from '@/lib/ingest/youtube-clips'
import { MAX_CHAT_VIDEO_STILLS } from '@/lib/agent/tool-costs'

/** The private, persistent bucket the deck stills already use; chat stills sit under the workspace. */
export const CHAT_STILLS_BUCKET = 'A47'
/** `chat-stills/<workspaceId>/<ask>/still-<seconds>.jpg` — the workspace prefix is what signing checks. */
export const chatStillsPrefix = (workspaceId: string) => `chat-stills/${workspaceId}/`
const CHAT_STILL_PATH = /^chat-stills\/([0-9a-f-]{36})\/([0-9a-f]{8,64})\/still-(\d{1,6})\.jpg$/
/** Sections run at once (staging 149df6c3: eight started together and none came back). */
const SECTION_CONCURRENCY = 4
/** Two frames this close in their difference hash are one picture (as the deck stills). */
const SAME_PICTURE_BITS = 6
/** Chat stills keep the whole frame: no edge trim (the deck's trim is for a channel's corner logo). */
const NO_TRIM = { x: 0, y: 0 } as const

export interface ChatVideoStill {
  /** `chat-stills/<workspaceId>/<ask>/still-<seconds>.jpg` in {@link CHAT_STILLS_BUCKET}. */
  path: string
  /** The second of the video it shows. */
  at: number
}

/** A stored chat still's path, accepted only under THIS workspace (signing re-checks every path). PURE. */
export function isChatStillPath(path: unknown, workspaceId: string): path is string {
  if (typeof path !== 'string') return false
  const m = CHAT_STILL_PATH.exec(path)
  return m !== null && m[1] === workspaceId
}

export interface ChatVideoStillsResult {
  stills: ChatVideoStill[]
  requested: number
  moments: number[]
  failures: Array<{ at: number; reason: string }>
  shotMap: ShotMapRecord
  /** ENG-1941 — an ask by topic: the part found (seconds, and what is said there), or why not. */
  topic?: { found: true; start: number; end: number; quote: string } | { found: false; reason: string }
}

/* ───────────── ENG-1941 — "the part where they talk about X" ───────────── */

/** The part a topic names runs from a little before its moment to a little after (the speaker on screen). */
export const TOPIC_PAD_BEFORE_SECONDS = 20
export const TOPIC_PAD_AFTER_SECONDS = 40
const TOPIC_TRANSCRIPT_WAIT_MS = 90_000
const TOPIC_PICK_MS = 40_000
const TOPIC_OPERATION = 'chat_video_stills_topic'
export type TimedLine = { start: number; end: number; text: string }
type Moment = { startSeconds: number; endSeconds: number; quote: string }
export type PickPart = (lines: readonly TimedLine[], topic: string, options: { timeoutMs: number; sink?: CostSink }) => Promise<Moment | null>
type TopicOutcome = NonNullable<ChatVideoStillsResult['topic']>

/** Spoken words → timed lines of up to 12 words, a pause of over a second starting a new one. PURE. */
export function linesFromWords(words: ReadonlyArray<{ text: string; start: number; end: number }>): TimedLine[] {
  const lines: TimedLine[] = []
  let current: Array<{ text: string; start: number; end: number }> = []
  const flush = () => {
    if (current.length > 0) lines.push({ start: current[0].start, end: current[current.length - 1].end, text: current.map((w) => w.text).join(' ').replace(/\s+/g, ' ').trim() })
    current = []
  }
  for (const word of words) {
    const last = current[current.length - 1]
    if (current.length >= 12 || (last && word.start - last.end > 1)) flush()
    current.push(word)
  }
  flush()
  return lines.filter((line) => line.text.length > 0)
}

/** The part of the video a found moment stands for, inside [0, lastSecond]. PURE. */
export function topicRange(moment: Pick<Moment, 'startSeconds' | 'endSeconds'>, lastSecond: number): { start: number; end: number } {
  const start = Math.max(0, Math.floor(moment.startSeconds - TOPIC_PAD_BEFORE_SECONDS))
  const end = Math.max(start + 1, Math.min(Math.floor(lastSecond), Math.ceil(moment.endSeconds + TOPIC_PAD_AFTER_SECONDS)))
  return { start, end }
}

/** The part of these lines that `topic` names, or why it was not found. Never throws. */
async function findTopicPart(lines: readonly TimedLine[], topic: string, lastSecond: number, pick: PickPart, sink?: CostSink): Promise<TopicOutcome> {
  if (lines.length === 0) return { found: false, reason: 'nothing is said in the video' }
  const moment = await pick(lines, topic, { timeoutMs: TOPIC_PICK_MS, sink }).catch(() => null)
  if (!moment) return { found: false, reason: 'the transcript never talks about that' }
  return { found: true, ...topicRange(moment, lastSecond), quote: moment.quote.slice(0, 240) }
}

async function defaultPickPart(): Promise<PickPart> {
  const { pickMoment } = await import('@/lib/ingest/youtube-moment')
  return (lines, topic, options) => pickMoment(lines, topic, { ...options, operation: TOPIC_OPERATION, tag: 'chat.video-stills-topic' })
}

export interface ChatVideoStillsDeps extends Pick<StillDeps, 'runSection' | 'grabFrames' | 'frameHash'> {
  readShotMap: typeof readShotMap
  upload: (path: string, jpeg: Buffer) => Promise<boolean>
  /** ENG-1941 — the video's timed transcript (an ask by topic only). */
  readTranscript: (url: string, options: { waitMs: number; sink?: CostSink }) => Promise<{ ok: true; lines: TimedLine[] } | { ok: false; reason: string }>
  pickPart: PickPart
}

/**
 * Up to `count` stills of the video at `url`, from `[startSeconds, endSeconds]` (the whole video when
 * absent), stored under `chat-stills/<workspaceId>/<askKey>/`. Never throws.
 */
export async function findChatVideoStills(params: {
  url: string
  startSeconds?: number
  endSeconds?: number
  count?: number
  /** ENG-1936 — "stills of <person>": named to the shot labels, and their shots come first. */
  person?: string
  /** ENG-1941 — "the part where they talk about X" (no times given): the part is found from the transcript. */
  topic?: string
  workspaceId: string
  /** A hex key for this ask (from its effect's idempotency key): a replay writes the same files. */
  askKey: string
  serviceClient: SupabaseClient
  deadline: number
  sink?: CostSink
  attribution?: CostAttribution
  deps?: Partial<ChatVideoStillsDeps>
  now?: () => number
}): Promise<ChatVideoStillsResult> {
  const now = params.now ?? Date.now
  const count = Math.max(1, Math.min(MAX_CHAT_VIDEO_STILLS, Math.floor(params.count ?? MAX_CHAT_VIDEO_STILLS)))
  const empty = (reason: string, shotMap: ShotMapRecord = { status: 'failed', reason, ms: 0 }): ChatVideoStillsResult => ({ stills: [], requested: count, moments: [], failures: [{ at: params.startSeconds ?? 0, reason }], shotMap })
  const videoId = youtubeVideoId(params.url)
  if (!videoId) return empty('That is not a link to one YouTube video.')
  try {
    const deps: ChatVideoStillsDeps = {
      ...(await videoStillDeps()),
      readShotMap,
      upload: async (path, jpeg) => {
        const { error } = await params.serviceClient.storage.from(CHAT_STILLS_BUCKET).upload(path, jpeg, { contentType: 'image/jpeg', upsert: true })
        return !error
      },
      readTranscript: async (url, options) => {
        const { readYouTubeTranscript } = await import('@/lib/ingest/youtube-moment')
        const read = await readYouTubeTranscript(url, { ...options, operation: TOPIC_OPERATION })
        return read.ok ? { ok: true, lines: read.lines } : { ok: false, reason: read.failed.reason }
      },
      pickPart: await defaultPickPart(),
      ...params.deps,
    }
    // ENG-1941 — the part a topic names, read beside the shot map (its own slice of the time).
    const topic = params.topic?.trim()
    const topicPart: Promise<{ outcome: TopicOutcome; last: number | null } | null> = topic
      ? (async () => {
        const read = await deps.readTranscript(params.url, { waitMs: Math.min(TOPIC_TRANSCRIPT_WAIT_MS, Math.max(10_000, params.deadline - now() - 120_000)), sink: params.sink })
        if (!read.ok) return { outcome: { found: false as const, reason: `its transcript could not be read (${read.reason.slice(0, 120)})` }, last: null }
        const last = read.lines.at(-1)?.end ?? 0
        return { outcome: await findTopicPart(read.lines, topic, last, deps.pickPart, params.sink), last }
      })().catch(() => ({ outcome: { found: false as const, reason: 'its transcript could not be read' }, last: null }))
      : Promise.resolve(null)
    const map = await deps.readShotMap({
      videoId,
      names: params.person ? [params.person] : [],
      deadline: Math.min(params.deadline, now() + 30_000),
      sink: params.sink,
      attribution: params.attribution,
    })
    const lastFrame = 'frames' in map ? Math.max(0, ...map.frames.map((frame) => frame.at)) : null
    const part = await topicPart
    if (part && !part.outcome.found) return { ...empty(`The part about "${topic}" was not found: ${part.outcome.reason}.`, map.record), topic: part.outcome }
    const named = part?.outcome.found ? part.outcome : null
    const start = Math.max(0, Math.floor(named ? named.start : params.startSeconds ?? 0))
    const end = named ? named.end : params.endSeconds !== undefined ? Math.floor(params.endSeconds) : lastFrame
    if (end === null || end <= start) return empty(end === null ? 'The video could not be read to choose moments from.' : 'That range is empty.', map.record)
    const moments = 'shots' in map
      ? rangeMoments({ shots: map.shots, frames: map.frames, labels: map.labels, start, end, count, ...(params.person ? { person: params.person } : {}) })
      : rangeMoments({ shots: [], frames: [], labels: new Map(), start, end, count })

    const failures: Array<{ at: number; reason: string }> = []
    const kept: Array<{ at: number; jpeg: Buffer; hash: string | null }> = []
    const section = async (at: number) => {
      try {
        const run = await deps.runSection(params.url, { startSeconds: at, endSeconds: at + 2 }, { deadline: params.deadline, waitMs: 150_000, marginSeconds: 1, sink: params.sink })
        if (!run.ok) { failures.push({ at, reason: run.reason.slice(0, 160) }); return }
        if (now() > params.deadline) { failures.push({ at, reason: 'past the deadline' }); return }
        const [frame] = framesInSection(at)
        // Staging 5 Nov: two of six sections downloaded but gave no frame (a read that timed out beside
        // three others). The file is already paid for: read it once more, a second later in it.
        const jpeg = (await deps.grabFrames(run.fileUrl, [frame.offset], { trim: NO_TRIM }))[0]
          ?? (await deps.grabFrames(run.fileUrl, [frame.offset + 1], { trim: NO_TRIM }))[0]
        if (!jpeg) { failures.push({ at, reason: 'no frame could be read' }); return }
        const hash = await deps.frameHash(jpeg).catch(() => null)
        if (hash !== null && kept.some((other) => other.hash !== null && hashDistance(other.hash, hash) <= SAME_PICTURE_BITS)) {
          failures.push({ at, reason: 'the same picture as another still' })
          return
        }
        kept.push({ at: frame.moment, jpeg, hash })
      } catch (error) {
        failures.push({ at, reason: (error instanceof Error ? error.message : String(error)).slice(0, 160) })
      }
    }
    const queue = [...moments]
    const work = Promise.all(Array.from({ length: Math.min(SECTION_CONCURRENCY, queue.length) }, async () => {
      for (let at = queue.shift(); at !== undefined; at = queue.shift()) {
        if (now() > params.deadline) { failures.push({ at, reason: 'not started: past the deadline' }); continue }
        await section(at)
      }
    }))
    // The hard stop: what is done by the deadline is used; a section still running is abandoned.
    await Promise.race([work.catch(() => {}), new Promise((resolve) => setTimeout(resolve, Math.max(0, params.deadline - now())))])

    const folder = `${chatStillsPrefix(params.workspaceId)}${params.askKey}`
    const stills = (await Promise.all([...kept].sort((a, b) => a.at - b.at).map(async ({ at, jpeg }) => {
      const second = Math.max(0, Math.floor(at))
      const path = `${folder}/still-${second}.jpg`
      return (await deps.upload(path, jpeg).catch(() => false)) ? { path, at: second } : null
    }))).filter((still): still is ChatVideoStill => still !== null)
    if (failures.length > 0) console.warn('[chat-video-stills] moments gave no still', { videoId, tried: moments.length, kept: stills.length, failures })
    return { stills, requested: count, moments, failures, shotMap: map.record, ...(part ? { topic: part.outcome } : {}) }
  } catch (error) {
    return empty(error instanceof Error ? error.message.slice(0, 160) : 'unknown error')
  }
}

/* ───────────── ENG-1936 step 5 — a TikTok, Instagram, Facebook or X clip ───────────── */

/** One sampled frame a second (spaced out past ten minutes), small: enough to tell shots apart. */
const CLIP_SAMPLE_WIDTH = 320
/** Two clip stills are at least this far apart (a TikTok is often 20–40 s of quick cuts). */
const CLIP_MOMENT_GAP_SECONDS = 3
/** The longest clip sampled at one frame a second. */
const CLIP_DENSE_SECONDS = 600

export interface ClipStillsDeps {
  /** The clip on disk (`acquireSocialVideo`), or why not. */
  acquire: (url: string, destDir: string) => Promise<{ ok: true; path: string; durationSeconds?: number } | { ok: false; reason: string }>
  /** Small frames every `step` seconds from the file, in order (`frame k` is at `k * step`). */
  sample: (path: string, step: number, destDir: string) => Promise<Buffer[]>
  /** One full-size frame at `at` seconds. */
  grab: (path: string, at: number, destDir: string) => Promise<Buffer | null>
  /** A frame's 64-bit difference hash and grey spread. */
  stats: (jpeg: Buffer) => Promise<{ hash: string; stdev: number }>
  frameHash: (jpeg: Buffer) => Promise<string>
  labelShots: typeof labelShotsWithVision
  upload: (path: string, jpeg: Buffer) => Promise<boolean>
  /** ENG-1941 — what is said in the file, word by word (an ask by topic only). */
  transcribe: (path: string, durationSeconds: number, destDir: string) => Promise<{ ok: true; words: Array<{ text: string; start: number; end: number }> } | { ok: false; reason: string }>
  pickPart: PickPart
}

/**
 * Up to `count` stills from a pasted TikTok, Instagram, Facebook or X clip: the clip is downloaded
 * once (the reader `watch_video` uses), sampled on our side into shots, and each still is cut full
 * size from the same file — no further vendor call. Never throws.
 */
export async function findClipStills(params: {
  url: string
  /** ENG-1941 — a video the operator uploaded in chat (`bucket/path`, already checked as this workspace's). */
  upload?: { bucket: string; path: string }
  /** ENG-1941 — "the part where they talk about X": transcribed on our side, then the part found. */
  topic?: string
  /** Who asked (the transcription's ledger row). */
  ownerUserId?: string | null
  startSeconds?: number
  endSeconds?: number
  count?: number
  person?: string
  workspaceId: string
  askKey: string
  serviceClient: SupabaseClient
  deadline: number
  sink?: CostSink
  attribution?: CostAttribution
  deps?: Partial<ClipStillsDeps>
  now?: () => number
}): Promise<ChatVideoStillsResult> {
  const now = params.now ?? Date.now
  const count = Math.max(1, Math.min(MAX_CHAT_VIDEO_STILLS, Math.floor(params.count ?? MAX_CHAT_VIDEO_STILLS)))
  const record = (status: 'mapped' | 'failed', extra: Partial<ShotMapRecord> = {}): ShotMapRecord => ({ status, ms: 0, ...extra })
  const empty = (reason: string): ChatVideoStillsResult => ({ stills: [], requested: count, moments: [], failures: [{ at: params.startSeconds ?? 0, reason }], shotMap: record('failed', { reason }) })
  const { mkdtemp, rm } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const dir = await mkdtemp(join(tmpdir(), 'a47-clip-stills-'))
  try {
    const deps: ClipStillsDeps = { ...(await defaultClipDeps(params)), ...params.deps }
    const clip = await deps.acquire(params.url, dir)
    if (!clip.ok) return empty(clip.reason)
    // ENG-1941 — the part a topic names, heard from the file itself (it starts beside the sampling).
    const topic = params.topic?.trim()
    const topicPart: Promise<TopicOutcome | null> = topic
      ? (async () => {
        const length = clip.durationSeconds ?? 0
        if (length <= 0) return { found: false as const, reason: 'the clip\'s length could not be read' }
        const heard = await deps.transcribe(clip.path, length, dir)
        if (!heard.ok) return { found: false as const, reason: `it could not be heard (${heard.reason.slice(0, 120)})` }
        return findTopicPart(linesFromWords(heard.words), topic, length, deps.pickPart, params.sink)
      })().catch(() => ({ found: false as const, reason: 'it could not be heard' }))
      : Promise.resolve(null)
    // One frame a second up to ten minutes, then spaced so a long upload is never over ~600 frames.
    const step = Math.max(1, Math.ceil((clip.durationSeconds ?? 0) / CLIP_DENSE_SECONDS))
    const samples = await deps.sample(clip.path, step, dir)
    if (samples.length === 0) return empty('The clip could not be read.')
    const frames = await Promise.all(samples.map(async (jpeg, index) => {
      const stats = await deps.stats(jpeg).catch(() => null)
      return { index, at: index * step, hash: stats?.hash ?? '', flat: !stats || stats.stdev < 20 }
    }))
    const found = groupShots(frames)
    // A handheld single take (staging probe, 5 Nov: 59 one-second samples, 59 "shots") has no cuts to
    // choose between: its moments are spread evenly over the range instead of bunching at the start.
    const oneTake = found.length > frames.length / 2
    const shots = oneTake ? [] : found
    // Who each shot shows (and which are graphics), on the shots' middle frames.
    const labelled = shots.slice(0, 14)
    const labels = new Map<number, { people: string[]; graphic: boolean }>()
    if (labelled.length > 0 && params.deadline - now() > 60_000) {
      const answer = await deps.labelShots(labelled.map((shot) => ({ jpeg: samples[shot.representative] })), params.person ? [params.person] : [], params.attribution).catch(() => null)
      answer?.forEach((label, s) => labels.set(s, label))
    }
    const last = (samples.length - 1) * step
    const part = await topicPart
    if (part && !part.found) return { ...empty(`The part about "${topic}" was not found: ${part.reason}.`), topic: part }
    const named = part?.found ? part : null
    const start = Math.max(0, Math.floor(named ? named.start : params.startSeconds ?? 0))
    const end = Math.min(last, named ? named.end : params.endSeconds !== undefined ? Math.floor(params.endSeconds) : last)
    if (end <= start) return empty('That range is not in the clip.')
    // Cut from the file on our side, so moments need not be a download apart — only different shots.
    const moments = rangeMoments({ shots, frames, labels, start, end, count, gapSeconds: CLIP_MOMENT_GAP_SECONDS, ...(params.person ? { person: params.person } : {}) })

    const failures: Array<{ at: number; reason: string }> = []
    const kept: Array<{ at: number; jpeg: Buffer; hash: string | null }> = []
    for (const at of moments) {
      if (now() > params.deadline) { failures.push({ at, reason: 'past the deadline' }); continue }
      const jpeg = await deps.grab(clip.path, at, dir).catch(() => null)
      if (!jpeg) { failures.push({ at, reason: 'no frame could be read' }); continue }
      const hash = await deps.frameHash(jpeg).catch(() => null)
      if (hash !== null && kept.some((other) => other.hash !== null && hashDistance(other.hash, hash) <= SAME_PICTURE_BITS)) {
        failures.push({ at, reason: 'the same picture as another still' })
        continue
      }
      kept.push({ at, jpeg, hash })
    }
    const folder = `${chatStillsPrefix(params.workspaceId)}${params.askKey}`
    const stills = (await Promise.all(kept.map(async ({ at, jpeg }) => {
      const second = Math.max(0, Math.floor(at))
      const path = `${folder}/still-${second}.jpg`
      return (await deps.upload(path, jpeg).catch(() => false)) ? { path, at: second } : null
    }))).filter((still): still is ChatVideoStill => still !== null)
    return { stills, requested: count, moments, failures, shotMap: record('mapped', { frames: frames.length, shots: found.length, labelled: labels.size, ...(oneTake ? { reason: 'one take: moments spread evenly' } : {}) }), ...(part ? { topic: part } : {}) }
  } catch (error) {
    return empty(error instanceof Error ? error.message.slice(0, 160) : 'unknown error')
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {})
  }
}

async function defaultClipDeps(params: { serviceClient: SupabaseClient; sink?: CostSink; upload?: { bucket: string; path: string }; workspaceId: string; askKey: string; ownerUserId?: string | null }): Promise<ClipStillsDeps> {
  const [{ classifyWatchUrl, acquireSocialVideo }, { MAX_SOURCE_VIDEO_BYTES }, { ffmpegBinaryPath }, sharp, { execFile }, { promisify }, { mkdir, readdir, readFile }, { join }] = await Promise.all([
    import('@/lib/ingest/social-post-media'),
    import('@/lib/agent/watch-video'),
    import('@/lib/clip-reel/compose-seventy-thirty'),
    import('sharp').then((m) => m.default),
    import('node:child_process'),
    import('node:util'),
    import('node:fs/promises'),
    import('node:path'),
  ])
  const exec = promisify(execFile)
  const stills = await videoStillDeps()
  return {
    acquire: async (url, destDir) => {
      // ENG-1941 — the operator's own upload: read from its bucket, nothing fetched from the web.
      if (params.upload) {
        const { data, error } = await params.serviceClient.storage.from(params.upload.bucket).download(params.upload.path)
        if (error || !data) return { ok: false, reason: 'The uploaded video could not be read from storage.' }
        const bytes = Buffer.from(await data.arrayBuffer())
        if (bytes.length === 0 || bytes.length > MAX_SOURCE_VIDEO_BYTES) return { ok: false, reason: 'The uploaded video is empty or too large.' }
        const file = join(destDir, 'upload.mp4')
        await (await import('node:fs/promises')).writeFile(file, bytes)
        const { probeMedia } = await import('@/lib/clip-reel/compose-seventy-thirty')
        const probed = await probeMedia(file).catch(() => null)
        return { ok: true, path: file, ...(probed?.durationSeconds ? { durationSeconds: probed.durationSeconds } : {}) }
      }
      const target = classifyWatchUrl(url)
      if (!target.ok || target.platform === 'youtube') return { ok: false, reason: 'That is not a TikTok, Instagram, Facebook or X video link.' }
      const got = await acquireSocialVideo(target, { destDir, maxBytes: MAX_SOURCE_VIDEO_BYTES, sink: params.sink })
      return got.ok ? { ok: true, path: got.path, ...(got.durationSeconds ? { durationSeconds: got.durationSeconds } : {}) } : { ok: false, reason: got.reason.slice(0, 160) }
    },
    sample: async (path, step, destDir) => {
      const binary = ffmpegBinaryPath()
      if (!binary) return []
      const out = join(destDir, 'samples')
      await mkdir(out, { recursive: true })
      await exec(binary, ['-hide_banner', '-nostdin', '-y', '-i', path, '-an', '-vf', `fps=1/${step},scale=${CLIP_SAMPLE_WIDTH}:-2`, '-q:v', '5', join(out, 'f-%05d.jpg')], { timeout: 120_000, maxBuffer: 8 * 1024 * 1024 })
      const names = (await readdir(out)).filter((name) => name.endsWith('.jpg')).sort()
      return Promise.all(names.map((name) => readFile(join(out, name))))
    },
    grab: async (path, at, destDir) => {
      const binary = ffmpegBinaryPath()
      if (!binary) return null
      const file = join(destDir, `still-${Math.floor(at)}.jpg`)
      await exec(binary, ['-hide_banner', '-nostdin', '-y', '-ss', at.toFixed(2), '-i', path, '-frames:v', '1', '-q:v', '2', file], { timeout: 30_000, maxBuffer: 8 * 1024 * 1024 })
      return readFile(file).catch(() => null)
    },
    stats: async (jpeg) => {
      const { data, info } = await sharp(jpeg).greyscale().raw().toBuffer({ resolveWithObject: true })
      return tileStats(data, info.width, 0, 0, info.width, info.height)
    },
    frameHash: stills.frameHash,
    labelShots: labelShotsWithVision,
    transcribe: async (path, durationSeconds, destDir) => {
      const { transcribeReelWindow } = await import('@/lib/clip-reel/reel-subtitles')
      const heard = await transcribeReelWindow(params.serviceClient, {
        clipPath: path, startSeconds: 0, durationSeconds, workDir: destDir, workspaceId: params.workspaceId,
        ownerUserId: params.ownerUserId ?? null, planItemId: null, externalId: `chat-stills-topic:${params.askKey}`, budgetMs: 90_000,
      })
      return heard.ok ? { ok: true, words: heard.words.map((w) => ({ text: w.text, start: w.start, end: w.end })) } : { ok: false, reason: heard.reason }
    },
    pickPart: await defaultPickPart(),
    upload: async (path, jpeg) => {
      const { error } = await params.serviceClient.storage.from(CHAT_STILLS_BUCKET).upload(path, jpeg, { contentType: 'image/jpeg', upsert: true })
      return !error
    },
  }
}
