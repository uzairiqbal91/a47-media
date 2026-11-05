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
}

export interface ChatVideoStillsDeps extends Pick<StillDeps, 'runSection' | 'grabFrames' | 'frameHash'> {
  readShotMap: typeof readShotMap
  upload: (path: string, jpeg: Buffer) => Promise<boolean>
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
      ...params.deps,
    }
    const map = await deps.readShotMap({
      videoId,
      names: params.person ? [params.person] : [],
      deadline: Math.min(params.deadline, now() + 30_000),
      sink: params.sink,
      attribution: params.attribution,
    })
    const lastFrame = 'frames' in map ? Math.max(0, ...map.frames.map((frame) => frame.at)) : null
    const start = Math.max(0, Math.floor(params.startSeconds ?? 0))
    const end = params.endSeconds !== undefined ? Math.floor(params.endSeconds) : lastFrame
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
    return { stills, requested: count, moments, failures, shotMap: map.record }
  } catch (error) {
    return empty(error instanceof Error ? error.message.slice(0, 160) : 'unknown error')
  }
}

/* ───────────── ENG-1936 step 5 — a TikTok, Instagram, Facebook or X clip ───────────── */

/** One sampled frame a second (one every two past ten minutes), small: enough to tell shots apart. */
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
}

/**
 * Up to `count` stills from a pasted TikTok, Instagram, Facebook or X clip: the clip is downloaded
 * once (the reader `watch_video` uses), sampled on our side into shots, and each still is cut full
 * size from the same file — no further vendor call. Never throws.
 */
export async function findClipStills(params: {
  url: string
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
    const step = (clip.durationSeconds ?? 0) > CLIP_DENSE_SECONDS ? 2 : 1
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
    const start = Math.max(0, Math.floor(params.startSeconds ?? 0))
    const end = Math.min(last, params.endSeconds !== undefined ? Math.floor(params.endSeconds) : last)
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
    return { stills, requested: count, moments, failures, shotMap: record('mapped', { frames: frames.length, shots: found.length, labelled: labels.size, ...(oneTake ? { reason: 'one take: moments spread evenly' } : {}) }) }
  } catch (error) {
    return empty(error instanceof Error ? error.message.slice(0, 160) : 'unknown error')
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {})
  }
}

async function defaultClipDeps(params: { serviceClient: SupabaseClient; sink?: CostSink }): Promise<ClipStillsDeps> {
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
    upload: async (path, jpeg) => {
      const { error } = await params.serviceClient.storage.from(CHAT_STILLS_BUCKET).upload(path, jpeg, { contentType: 'image/jpeg', upsert: true })
      return !error
    },
  }
}
