/**
 * ENG-1936 step 1 — a map of a YouTube video's camera shots, so a carousel's stills show DIFFERENT
 * shots (staging 72f3a426, 5 Nov: a 71-minute podcast gave three shots of its guest from quote-timed
 * moments, and every panel of a slide repeated one picture).
 *
 * YouTube keeps a storyboard for every video: a frame every few seconds at up to 320×180, in sheets on
 * its image host. Those sheets load from our servers, but their signed index does not (YouTube asks a
 * server to sign in), so a video-details actor reads it for us (~0.07¢, a few seconds). The frames are
 * grouped into shots by their difference hash; a camera setup comes back at several separate times
 * in a video, while an ad, a title card or B-roll is one block, so only recurring shots count. One
 * vision call names who each shot shows and which are graphics, and the deck takes moments of the
 * shots of its people. The crisp frames are then cut at those moments as before
 * (`videoStillsForDeck`); the matcher, the subject gate and the photo desk judge them as any still.
 *
 * Never throws: any failure is "no map", and the stills fall back to the quote moments.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import { callOpenRouterVisionWithFinishReason, GEMINI_FLASH_MODEL, parseAIResponse } from '@/lib/ai/openrouter'
import type { CostAttribution } from '@/lib/ai/usage-meter'
import type { CostSink } from '@/lib/clip-reel/fetch-instagram-clip'

/** The video-details actor whose output carries the storyboard's signed sheet addresses (126k runs / 30 days, 5 Nov). */
export const SHOT_MAP_ACTOR = 'thenetaji/youtube-video-details-scraper'
/** Pinned: a community actor changes under us otherwise (ENG-1282). Measured 5 Nov. */
export const SHOT_MAP_BUILD = '1.1.9'
/** The ledger's operation for the actor run (not `styled_youtube_storyboard`, which is the reel moment plan). */
export const SHOT_MAP_OPERATION = 'styled_youtube_shot_map'
/** One run costs ~$0.0007; the cap stops a price change from costing more than this (ENG-1836, ENG-1922). */
export const SHOT_MAP_MAX_CHARGE_USD = 0.02
export const SHOT_MAP_TAG = 'content.video-shot-map'
/** Two frames this many bits apart (of 64) or fewer are one shot (tuned on staging's 71-minute podcast: 11 setups). */
export const SHOT_HASH_BITS = 12
/** A frame this flat (grey standard deviation) is a fade or a black card, never a shot. */
const FLAT_FRAME_STDEV = 20
/** Two appearances of a shot this many frames apart are separate appearances (a cut away and back). */
const APPEARANCE_GAP_FRAMES = 3
/** A quote moment shows the shot of a storyboard frame at most this far from it (frames are ~10 s apart). */
const QUOTE_SHOT_MAX_GAP_SECONDS = 15
/** The most shots shown to the vision call (one image each). */
export const MAX_LABELLED_SHOTS = 14
const SHEET_HOST = 'i.ytimg.com'

export interface StoryboardLevel {
  width: number
  height: number
  count: number
  columns: number
  rows: number
  /** Milliseconds between frames; 0 = spread over the video. */
  intervalMs: number
  urls: string[]
}

/** The actor's `storyboards` → the sharpest level at most 320 wide whose sheets are all on YouTube's image host. PURE. */
export function storyboardLevel(item: unknown): StoryboardLevel | null {
  const levels = Array.isArray((item as { storyboards?: unknown })?.storyboards) ? (item as { storyboards: unknown[] }).storyboards : []
  const read = levels.flatMap((raw) => {
    const level = raw as Record<string, unknown>
    const urls = Array.isArray(level.url) ? level.url.filter((u): u is string => typeof u === 'string') : []
    const n = (key: string) => Number(level[key])
    const parsed = { width: n('width'), height: n('height'), count: n('thumbsCount'), columns: n('columns'), rows: n('rows'), intervalMs: n('interval'), urls }
    const valid = [parsed.width, parsed.height, parsed.count, parsed.columns, parsed.rows].every((v) => Number.isFinite(v) && v > 0)
      && Number.isFinite(parsed.intervalMs) && parsed.intervalMs >= 0
      && urls.length > 0 && urls.every(isSheetUrl)
    return valid && parsed.width <= 320 ? [parsed] : []
  })
  return read.sort((a, b) => b.width - a.width)[0] ?? null
}

/** Only YouTube's image host, over https (the actor's output is never trusted as an address). PURE. */
export function isSheetUrl(url: string): boolean {
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'https:' && parsed.hostname === SHEET_HOST
  } catch {
    return false
  }
}

/** The second of the video frame `index` shows (an interval of 0 spreads the frames over the video). PURE. */
export function frameSeconds(level: Pick<StoryboardLevel, 'intervalMs' | 'count'>, index: number, durationSeconds: number): number {
  const step = level.intervalMs > 0 ? level.intervalMs / 1000 : durationSeconds / Math.max(1, level.count)
  return Math.round(index * step)
}

export interface ShotFrame {
  index: number
  at: number
  hash: string
  /** A fade or a black card: never a shot. */
  flat: boolean
}

export interface Shot {
  /** Its frames' indexes, in order. */
  frames: number[]
  /** Separate appearances: a camera setup comes back; an ad or a title card is one block. */
  appearances: number
  /** The middle frame of its longest appearance: a cut a few seconds off still lands on it. */
  representative: number
}

function hashBits(a: string, b: string): number {
  let bits = Math.abs(a.length - b.length)
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) bits++
  return bits
}

/** Frames → shots: each frame joins the first shot within {@link SHOT_HASH_BITS}; largest first. PURE. */
export function groupShots(frames: readonly ShotFrame[], threshold = SHOT_HASH_BITS): Shot[] {
  const groups: Array<{ hash: string; frames: number[] }> = []
  for (const frame of frames) {
    if (frame.flat) continue
    const group = groups.find((g) => hashBits(g.hash, frame.hash) <= threshold)
    if (group) group.frames.push(frame.index)
    else groups.push({ hash: frame.hash, frames: [frame.index] })
  }
  return groups.map((group) => {
    let appearances = 1
    let longest = [group.frames[0]]
    let current = [group.frames[0]]
    for (let k = 1; k < group.frames.length; k++) {
      if (group.frames[k] - group.frames[k - 1] > APPEARANCE_GAP_FRAMES) { appearances++; current = [group.frames[k]] } else current.push(group.frames[k])
      if (current.length > longest.length) longest = [...current]
    }
    return { frames: group.frames, appearances, representative: longest[Math.floor(longest.length / 2)] }
  }).sort((a, b) => b.frames.length - a.frames.length || a.frames[0] - b.frames[0])
}

/** Who a shot shows, by the vision call: the named people it shows, or none; and whether it is a graphic. */
export interface ShotLabel {
  people: string[]
  graphic: boolean
}

/**
 * The moments to cut, `count` of them: one per quote moment given (`quoteTimes`, kept as they are,
 * the slides' own lines), then the representative moment of each recurring shot not already among
 * them — the people's shots first (`wanted`, in their order), then shots of anyone else, never a
 * graphic — 20 s from every other. PURE.
 */
export function shotMoments(params: {
  shots: readonly Shot[]
  frames: readonly ShotFrame[]
  labels: ReadonlyMap<number, ShotLabel>
  /** The deck's people, most wanted first (the video title's people). */
  wanted: readonly string[]
  quoteTimes: readonly number[]
  count: number
}): number[] {
  const atOf = new Map(params.frames.map((frame) => [frame.index, frame.at]))
  const shotOfFrame = new Map(params.shots.flatMap((shot, s) => shot.frames.map((index) => [index, s] as const)))
  // The shot each quote moment lands in: the frame nearest it, when one is close enough to tell.
  const nearestShot = (at: number) => {
    let best: { s: number; gap: number } | null = null
    for (const frame of params.frames) {
      const s = shotOfFrame.get(frame.index)
      if (s === undefined) continue
      const gap = Math.abs(frame.at - at)
      if (gap <= QUOTE_SHOT_MAX_GAP_SECONDS && (!best || gap < best.gap)) best = { s, gap }
    }
    return best?.s
  }
  const picked = [...params.quoteTimes].slice(0, params.count)
  const covered = new Set(picked.map(nearestShot).filter((s): s is number => s !== undefined))
  const recurring = params.shots.map((shot, s) => ({ shot, s })).filter(({ shot, s }) => shot.appearances >= 2 && params.labels.get(s)?.graphic !== true)
  const rank = (s: number) => {
    const people = params.labels.get(s)?.people ?? []
    const first = params.wanted.findIndex((name) => people.some((person) => sameName(person, name)))
    return first >= 0 ? first : params.wanted.length + (people.length > 0 ? 0 : 1)
  }
  const order = recurring.filter(({ s }) => !covered.has(s)).sort((a, b) => rank(a.s) - rank(b.s) || b.shot.frames.length - a.shot.frames.length)
  for (const { shot } of order) {
    if (picked.length >= params.count) break
    const at = atOf.get(shot.representative)
    if (at === undefined || picked.some((other) => Math.abs(other - at) < 20)) continue
    picked.push(at)
  }
  return [...new Set(picked)].sort((a, b) => a - b)
}

/**
 * ENG-1936 step 2 — `count` moments inside [start, end] (seconds), each of a different camera shot:
 * the shot map's frames in the range, one per shot (the middle of its longest run there), the shots
 * most on screen first, never a graphic or a flat frame, 15 s apart. Short of shots, the rest are
 * spread evenly over the range (other moments of the same shots). PURE.
 */
export function rangeMoments(params: {
  shots: readonly Shot[]
  frames: readonly ShotFrame[]
  labels: ReadonlyMap<number, ShotLabel>
  start: number
  end: number
  count: number
  /** ENG-1936 — "stills of <person>": that person's shots first; others only when there are too few. */
  person?: string
  /** Seconds kept between two moments (default {@link RANGE_MOMENT_GAP_SECONDS}); a short clip cut on our side takes less. */
  gapSeconds?: number
}): number[] {
  const gap = params.gapSeconds ?? RANGE_MOMENT_GAP_SECONDS
  const start = Math.max(0, params.start)
  const end = Math.max(start, params.end)
  const shotOfFrame = new Map(params.shots.flatMap((shot, s) => shot.frames.map((index) => [index, s] as const)))
  const inRange = params.frames.filter((frame) => !frame.flat && frame.at >= start && frame.at <= end)
  const byShot = new Map<number, ShotFrame[]>()
  for (const frame of inRange) {
    const s = shotOfFrame.get(frame.index)
    if (s === undefined || params.labels.get(s)?.graphic === true) continue
    byShot.set(s, [...(byShot.get(s) ?? []), frame])
  }
  const middleOfLongestRun = (frames: ShotFrame[]): number => {
    let longest = [frames[0]]
    let current = [frames[0]]
    for (let k = 1; k < frames.length; k++) {
      if (frames[k].index - frames[k - 1].index > APPEARANCE_GAP_FRAMES) current = [frames[k]]
      else current.push(frames[k])
      if (current.length > longest.length) longest = [...current]
    }
    return longest[Math.floor(longest.length / 2)].at
  }
  const picked: number[] = []
  const far = (at: number) => picked.every((other) => Math.abs(other - at) >= gap)
  const showsPerson = (s: number) => (params.person ? (params.labels.get(s)?.people ?? []).some((name) => sameName(name, params.person!)) : true)
  const ordered = [...byShot.entries()].sort(([sa, a], [sb, b]) => Number(showsPerson(sb)) - Number(showsPerson(sa)) || b.length - a.length || a[0].at - b[0].at)
  for (const [, frames] of ordered) {
    if (picked.length >= params.count) break
    const at = middleOfLongestRun(frames)
    if (far(at)) picked.push(at)
  }
  // Fewer shots than wanted: other moments, spread evenly over the range (nudged off a moment taken).
  for (let k = 0; picked.length < params.count && k < params.count; k++) {
    const at = Math.round(start + ((k + 0.5) * (end - start)) / params.count)
    const free = [at, at + gap, at - gap].find((t) => t >= start && t <= end && far(t))
    if (free !== undefined) picked.push(free)
  }
  return [...new Set(picked)].sort((a, b) => a - b).slice(0, params.count)
}

/** Two moments a range picker takes are at least this far apart (a section is ~4 s). */
const RANGE_MOMENT_GAP_SECONDS = 15

/** "Kenn Ricci" and "Ricci", either way round, case aside. PURE. */
function sameName(a: string, b: string): boolean {
  const tokens = (s: string) => s.toLowerCase().split(/[^a-z0-9'’-]+/).filter((t) => t.length > 1)
  const x = tokens(a)
  const y = tokens(b)
  return x.length > 0 && y.length > 0 && (x.every((t) => y.includes(t)) || y.every((t) => x.includes(t)))
}

export interface ShotMap {
  frames: ShotFrame[]
  shots: Shot[]
  labels: Map<number, ShotLabel>
  record: ShotMapRecord
}

/** What the map did, for the stills' `done.json`. */
export interface ShotMapRecord {
  status: 'mapped' | 'failed'
  reason?: string
  actor_run_id?: string
  cost_usd?: number | null
  frames?: number
  shots?: number
  recurring?: number
  labelled?: number
  ms: number
}

export interface ShotMapDeps {
  runActor: typeof import('@/lib/ingest/apify').runActorBounded
  readDataset: typeof import('@/lib/ingest/apify').fetchDatasetItems
  recordCost: (sink: CostSink | undefined, run: { runId: string; costUsd: number | null }, operation: string) => Promise<void>
  /** Escalate a run that ended in an unknown state (critical invariants: never retried, never "failed"). */
  escalate: (sink: CostSink | undefined, run: { runId: string; status: string; costUsd: number | null }) => Promise<void>
  /** One storyboard sheet's bytes (YouTube's image host only), or null. */
  fetchSheet: (url: string) => Promise<Buffer | null>
  /** The sheet's first `frames` frames, decoded once: each one's 64-bit difference hash and flatness. */
  sliceSheet: (sheet: Buffer, level: StoryboardLevel, frames: number) => Promise<Array<{ hash: string; stdev: number } | null>>
  /** One frame of a sheet as a JPEG (only the shots shown to the vision call). */
  cropFrame: (sheet: Buffer, level: StoryboardLevel, k: number) => Promise<Buffer | null>
  /** Who each shot shows (one image each, in order); null when the call could not answer. */
  labelShots: (shots: Array<{ jpeg: Buffer }>, names: readonly string[], attribution?: CostAttribution) => Promise<ShotLabel[] | null>
}

const LABEL_SYSTEM = `You look at frames from one video, one image per camera shot, and say who each shows.
For each frame: "people" is the list of the named people below who are clearly visible as a main subject (empty when none of them is, or when you cannot tell), and "graphic" is true when the frame is a title card, an ad, a logo, a chart, a screen or text rather than a camera shot of people or a place.
Only use the names given. Never guess a name from clothing or a caption you cannot read.
Reply with JSON only: {"frames":[{"index":0,"people":["Name"],"graphic":false}]}`

/** The production labeller: one Gemini Flash call over the shots' frames. */
export async function labelShotsWithVision(shots: Array<{ jpeg: Buffer }>, names: readonly string[], attribution?: CostAttribution): Promise<ShotLabel[] | null> {
  if (shots.length === 0) return []
  try {
    const completion = await callOpenRouterVisionWithFinishReason(
      LABEL_SYSTEM,
      shots.map((shot, index) => ({ base64: shot.jpeg.toString('base64'), mimeType: 'image/jpeg', label: `Frame ${index}:` })),
      names.length > 0
        ? `The video's people: ${JSON.stringify(names)}. There are ${shots.length} frames, indexed from 0.`
        : `No people are named: leave "people" empty and only say which frames are graphics. There are ${shots.length} frames, indexed from 0.`,
      { model: GEMINI_FLASH_MODEL, temperature: 0, maxTokens: 4000, timeout: 30_000, responseFormat: { type: 'json_object' }, tag: SHOT_MAP_TAG, ...(attribution ? { attribution } : {}) },
    )
    if (completion.finishReason === 'length') return null
    const reply = parseAIResponse(completion.content) as { frames?: Array<{ index?: unknown; people?: unknown; graphic?: unknown }> } | null
    const rows = Array.isArray(reply?.frames) ? reply.frames : []
    return shots.map((_, index) => {
      const row = rows.find((entry) => Number(entry.index) === index)
      const people = Array.isArray(row?.people) ? row.people.filter((p): p is string => typeof p === 'string' && names.some((name) => sameName(p, name))) : []
      return { people, graphic: row?.graphic === true }
    })
  } catch {
    return null
  }
}

/**
 * The video's shot map: the storyboard's signed sheets (one actor run), every frame hashed, recurring
 * shots found, and each shot's people named. Bounded by `deadline`; never throws.
 */
export async function readShotMap(params: {
  videoId: string
  durationSeconds?: number
  /** The people to name in the shots (the video title's, then its quoted speakers). */
  names: readonly string[]
  deadline: number
  sink?: CostSink
  attribution?: CostAttribution
  deps?: Partial<ShotMapDeps>
  now?: () => number
}): Promise<ShotMap | { record: ShotMapRecord }> {
  const now = params.now ?? Date.now
  const started = now()
  const fail = (reason: string, extra: Partial<ShotMapRecord> = {}) => ({ record: { status: 'failed' as const, reason, ms: now() - started, ...extra } })
  try {
    const deps = { ...(await defaultShotMapDeps()), ...params.deps }
    const left = () => params.deadline - now()
    if (left() < 15_000) return fail('no time left')
    const run = await deps.runActor(SHOT_MAP_ACTOR, { videoIds: [params.videoId] }, {
      timeoutSecs: 40,
      waitMs: Math.min(30_000, left() - 8_000),
      maxChargeUsd: SHOT_MAP_MAX_CHARGE_USD,
      memoryMbytes: 1024,
      build: SHOT_MAP_BUILD,
    }).catch(() => null)
    if (!run) return fail('the video details could not be read')
    await deps.recordCost(params.sink, run, SHOT_MAP_OPERATION).catch(() => undefined)
    const paid = { actor_run_id: run.runId, cost_usd: run.costUsd }
    if (run.indeterminate) {
      await deps.escalate(params.sink, run).catch(() => undefined)
      return fail('the video details run ended in an unknown state', paid)
    }
    if (run.status !== 'SUCCEEDED' || !run.datasetId) return fail(`the video details run ${run.status.toLowerCase()}`, paid)
    const item = (await deps.readDataset(run.datasetId).catch(() => [] as unknown[]))[0] as { lengthSeconds?: unknown } | undefined
    const level = storyboardLevel(item)
    if (!level) return fail('the video has no storyboard', paid)
    const duration = Number(item?.lengthSeconds) || params.durationSeconds || 0
    const perSheet = level.columns * level.rows
    const sheetBytes: Array<Buffer | null> = []
    const sheets = await Promise.all(level.urls.map(async (url, s) => {
      const bytes = await deps.fetchSheet(url).catch(() => null)
      sheetBytes[s] = bytes
      const frames = Math.max(0, Math.min(perSheet, level.count - s * perSheet))
      return bytes && frames > 0 ? deps.sliceSheet(bytes, level, frames).catch(() => []) : []
    }))
    if (left() < 5_000) return fail('no time left after the storyboard', paid)
    const frames: ShotFrame[] = []
    sheets.forEach((tiles, s) => tiles.forEach((tile, k) => {
      if (!tile) return
      const index = s * perSheet + k
      frames.push({ index, at: frameSeconds(level, index, duration), hash: tile.hash, flat: tile.stdev < FLAT_FRAME_STDEV })
    }))
    if (frames.length < 4) return fail('too few storyboard frames could be read', paid)
    const shots = groupShots(frames)
    const recurring = shots.map((shot, s) => ({ shot, s })).filter(({ shot }) => shot.appearances >= 2).slice(0, MAX_LABELLED_SHOTS)
    const labels = new Map<number, ShotLabel>()
    // With no names the call still says which shots are graphics (ads, title cards), ENG-1936 step 2.
    if (recurring.length > 0 && left() > 10_000) {
      const shown = (await Promise.all(recurring.map(async (entry) => {
        const sheet = sheetBytes[Math.floor(entry.shot.representative / perSheet)]
        const jpeg = sheet ? await deps.cropFrame(sheet, level, entry.shot.representative % perSheet).catch(() => null) : null
        return jpeg ? { ...entry, jpeg } : null
      }))).filter((entry): entry is NonNullable<typeof entry> => entry !== null)
      const answer = shown.length > 0 ? await deps.labelShots(shown.map(({ jpeg }) => ({ jpeg })), params.names, params.attribution) : null
      answer?.forEach((label, k) => labels.set(shown[k].s, label))
    }
    return {
      frames,
      shots,
      labels,
      record: { status: 'mapped', ...paid, frames: frames.length, shots: shots.length, recurring: recurring.length, labelled: labels.size, ms: now() - started },
    }
  } catch (error) {
    return fail(error instanceof Error ? error.message.slice(0, 160) : 'unknown error')
  }
}

/**
 * One frame of a decoded greyscale sheet: its 64-bit difference hash (9×8 cell means, each compared
 * with its right neighbour, as `frameHash` does on a 9×8 resize) and its grey standard deviation. PURE.
 */
export function tileStats(grey: Uint8Array, stride: number, left: number, top: number, width: number, height: number): { hash: string; stdev: number } {
  const cells = new Float64Array(9 * 8)
  const counts = new Float64Array(9 * 8)
  let sum = 0
  let sumSq = 0
  for (let y = 0; y < height; y++) {
    const cy = Math.min(7, Math.floor((y * 8) / height))
    for (let x = 0; x < width; x++) {
      const v = grey[(top + y) * stride + left + x]
      const c = cy * 9 + Math.min(8, Math.floor((x * 9) / width))
      cells[c] += v
      counts[c]++
      sum += v
      sumSq += v * v
    }
  }
  let hash = ''
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
    const a = cells[y * 9 + x] / Math.max(1, counts[y * 9 + x])
    const b = cells[y * 9 + x + 1] / Math.max(1, counts[y * 9 + x + 1])
    hash += a > b ? '1' : '0'
  }
  const n = width * height
  const mean = sum / Math.max(1, n)
  return { hash, stdev: Math.sqrt(Math.max(0, sumSq / Math.max(1, n) - mean * mean)) }
}

async function defaultShotMapDeps(): Promise<ShotMapDeps> {
  const [{ runActorBounded, fetchDatasetItems }, { recordApifyCost }, { reportOpsAlert }, sharp] = await Promise.all([
    import('@/lib/ingest/apify'),
    import('@/lib/clip-reel/fetch-instagram-clip'),
    import('@/lib/ops/report-ops-alert'),
    import('sharp').then((m) => m.default),
  ])
  return {
    runActor: runActorBounded,
    readDataset: fetchDatasetItems,
    recordCost: recordApifyCost,
    escalate: async (sink, run) => {
      if (!sink) return
      await reportOpsAlert(sink.service as SupabaseClient, {
        kind: 'youtube_download_indeterminate',
        dedupeKey: run.runId,
        message: `A YouTube shot-map run ended in an unknown state (${run.status}); its cost may be higher than recorded.`,
        context: { runId: run.runId, status: run.status, workspaceId: sink.workspaceId, step: 'shot_map' },
      })
    },
    fetchSheet: async (url) => {
      if (!isSheetUrl(url)) return null
      const res = await fetch(url, { signal: AbortSignal.timeout(10_000), redirect: 'error' })
      if (!res.ok) return null
      const bytes = Buffer.from(await res.arrayBuffer())
      return bytes.length > 0 && bytes.length < 2 * 1024 * 1024 ? bytes : null
    },
    sliceSheet: async (sheet, level, frames) => {
      // One decode of the whole sheet; each frame's hash and flatness are read from its pixels.
      const { data, info } = await sharp(sheet).greyscale().raw().toBuffer({ resolveWithObject: true })
      const width = Math.floor(info.width / level.columns)
      const height = Math.floor(info.height / level.rows)
      if (width < 9 || height < 8) return []
      return Array.from({ length: frames }, (_, k) => tileStats(data, info.width, (k % level.columns) * width, Math.floor(k / level.columns) * height, width, height))
    },
    cropFrame: async (sheet, level, k) => {
      const meta = await sharp(sheet).metadata()
      const width = Math.floor((meta.width ?? 0) / level.columns)
      const height = Math.floor((meta.height ?? 0) / level.rows)
      if (width < 8 || height < 8) return null
      return sharp(sheet).extract({ left: (k % level.columns) * width, top: Math.floor(k / level.columns) * height, width, height }).jpeg({ quality: 85 }).toBuffer()
    },
    labelShots: labelShotsWithVision,
  }
}
