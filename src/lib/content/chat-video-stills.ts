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
import { rangeMoments, readShotMap, type ShotMapRecord } from '@/lib/content/video-shot-map'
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
