import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { formatPublisherDisplayName } from '@/lib/clients/publisher-display-name'
import { STORAGE_BUCKET as AI_IMAGE_BUCKET } from '@/lib/ai/ai-image-models'
import {
  AI_VIDEO_BUCKET,
  VIDEO_SIGNED_TTL_SECONDS,
  signStudioObjectUrls,
  studioObjectPathFromPublicUrl,
  videoObjectPathForSign,
} from '@/lib/storage/studio-signed-playback'
import { latestMarks, type AuditRun, type CheckMark } from './ad-review-audit'
import { isMissingSchema } from './ad-review-trace'
import { buildHowItWasMade, type HowItWasMade, type MadeClip } from './ad-review-made'
import { buildFixLoopView, type FixLoopView } from './ad-fix-loop-view'
import { AUTO_CHECK_REMAKE_TABLE, AUTO_CHECK_TABLE, isMissingTable } from './auto-check-ad'
import { adPlanIdOf, loadAdPlanBody } from './saved-ad-plan'
import { AD_REVIEW_BRANDS, AD_VERDICTS, type AdReviewBrandCategory, type AdReviewRecord, type AdTestVideo, type AdVerdict } from './ad-review-view'

/**
 * ENG-1891 — reads the test ad videos (`ad_test_videos`) and Andre's reviews (`ad_reviews`) for the
 * staff-only Ad review page. Server only: call it with the service client AFTER the `is_staff` gate.
 * Videos play through signed links on the private `ai_videos` bucket that expire within an hour.
 */

const VIDEO_COLUMNS = [
  'id',
  'video_generation_id',
  'client_workspace_id',
  'brand_category',
  'template',
  'hook',
  'source_ad_item_id',
  'ai_check',
  'cost_usd',
  'created_at',
  'workspace:client_workspaces(name)',
  'source:ad_library_items(advertiser)',
  'generation:ai_video_generations(publisher_id, storage_path, storage_provider, video_url, duration_sec)',
].join(',')

/** The detail page also reads the saved plan (ENG-1959); the list page doesn't need it. */
const DETAIL_COLUMNS = `${VIDEO_COLUMNS},plan`

/** 9 videos are planned; far above that, the page still reads the whole set. */
const MAX_VIDEOS = 500

type One<T> = T | T[] | null
const one = <T>(v: One<T>): T | null => (Array.isArray(v) ? (v[0] ?? null) : v)

interface DbVideo {
  id: string
  video_generation_id: string | null
  plan?: unknown
  client_workspace_id: string
  brand_category: string
  template: string
  hook: string
  source_ad_item_id: string | null
  ai_check: unknown
  cost_usd: number | string | null
  created_at: string
  workspace: One<{ name: string | null }>
  source: One<{ advertiser: string | null }>
  generation: One<{
    publisher_id: string
    storage_path: string | null
    storage_provider: string | null
    video_url: string | null
    duration_sec: number | null
  }>
}

const num = (v: unknown): number | null => {
  if (v == null || v === '') return null
  const x = Number(v)
  return Number.isFinite(x) ? x : null
}

function toVideo(r: DbVideo): AdTestVideo | null {
  if (!(AD_REVIEW_BRANDS as readonly string[]).includes(r.brand_category)) return null
  const gen = one(r.generation)
  return {
    id: r.id,
    workspaceId: r.client_workspace_id,
    workspaceName: one(r.workspace)?.name ?? null,
    category: r.brand_category as AdReviewBrandCategory,
    template: r.template,
    hook: r.hook,
    sourceAdId: r.source_ad_item_id,
    sourceAdvertiser: one(r.source)?.advertiser ?? null,
    aiCheck: r.ai_check,
    costUsd: num(r.cost_usd),
    createdAt: r.created_at,
    videoPath: gen ? videoObjectPathForSign(gen) : null,
    durationSec: num(gen?.duration_sec),
    videoGenerationId: r.video_generation_id ?? null,
    plan: r.plan ?? null,
  }
}

export async function loadTestVideos(service: SupabaseClient): Promise<AdTestVideo[]> {
  const { data, error } = await service
    .from('ad_test_videos')
    .select(VIDEO_COLUMNS)
    .order('created_at', { ascending: true })
    .limit(MAX_VIDEOS)
  if (error) throw new Error(`ad_test_videos: ${error.message}`)
  return ((data ?? []) as unknown as DbVideo[]).map(toVideo).filter((v): v is AdTestVideo => v !== null)
}

export async function loadTestVideo(service: SupabaseClient, id: string): Promise<AdTestVideo | null> {
  const detailed = await service.from('ad_test_videos').select(DETAIL_COLUMNS).eq('id', id).maybeSingle()
  if (!detailed.error) return detailed.data ? toVideo(detailed.data as unknown as DbVideo) : null
  // A missing `plan` column, or any other failure of that select, must not take the page down.
  console.error('[ad-review] plan read failed, showing the video without it:', detailed.error.message)
  const plain = await service.from('ad_test_videos').select(VIDEO_COLUMNS).eq('id', id).maybeSingle()
  if (plain.error) throw new Error(`ad_test_videos: ${plain.error.message}`)
  return plain.data ? toVideo(plain.data as unknown as DbVideo) : null
}

interface DbReview {
  id: string
  ad_test_video_id: string
  verdict: string
  stop_scrolling: boolean
  comment: string | null
  reviewer_id: string | null
  created_at: string
}

async function reviewerNames(service: SupabaseClient, ids: string[]): Promise<Map<string, string | null>> {
  const unique = [...new Set(ids)]
  if (unique.length === 0) return new Map()
  const { data } = await service.from('publishers').select('id, display_name, name').in('id', unique)
  return new Map(
    ((data ?? []) as Array<{ id: string; display_name: string | null; name: string | null }>).map((p) => [
      p.id,
      formatPublisherDisplayName(p) || null,
    ]),
  )
}

/** Reviews, newest first. Pass a video id for one video's reviews, or none for every video. */
export async function loadReviews(service: SupabaseClient, videoId?: string): Promise<Array<AdReviewRecord & { videoId: string }>> {
  let q = service
    .from('ad_reviews')
    .select('id, ad_test_video_id, verdict, stop_scrolling, comment, reviewer_id, created_at')
    .order('created_at', { ascending: false })
    .limit(1000)
  if (videoId) q = q.eq('ad_test_video_id', videoId)
  const { data, error } = await q
  if (error) throw new Error(`ad_reviews: ${error.message}`)
  const rows = ((data ?? []) as DbReview[]).filter((r) => (AD_VERDICTS as readonly string[]).includes(r.verdict))
  const names = await reviewerNames(service, rows.flatMap((r) => (r.reviewer_id ? [r.reviewer_id] : [])))
  return rows.map((r) => ({
    id: r.id,
    videoId: r.ad_test_video_id,
    verdict: r.verdict as AdVerdict,
    stopScrolling: r.stop_scrolling,
    comment: r.comment ?? '',
    reviewerName: r.reviewer_id ? (names.get(r.reviewer_id) ?? null) : null,
    createdAt: r.created_at,
  }))
}

/** The newest review per video: that is the video's verdict. */
export function latestReviewByVideo(reviews: Array<AdReviewRecord & { videoId: string }>): Map<string, AdReviewRecord> {
  const out = new Map<string, AdReviewRecord>()
  for (const r of reviews) if (!out.has(r.videoId)) out.set(r.videoId, r)
  return out
}

/** Signed links (1 hour) for the videos' files. A path that can't be signed is left out. */
export function signTestVideos(service: SupabaseClient, videos: AdTestVideo[]): Promise<Map<string, string>> {
  const paths = videos.map((v) => v.videoPath).filter((p): p is string => Boolean(p))
  return signStudioObjectUrls(service, AI_VIDEO_BUCKET, paths, VIDEO_SIGNED_TTL_SECONDS)
}

const CLIP_COLUMNS = 'id, publisher_id, parent_video_id, model, provider, prompt, negative_prompt, options, credit_cost'

interface DbClip {
  id: string
  publisher_id: string
  parent_video_id: string | null
  model: string | null
  provider: string | null
  prompt: string | null
  negative_prompt: string | null
  options: unknown
  credit_cost: number | null
}

async function loadClip(service: SupabaseClient, id: string): Promise<DbClip | null> {
  const { data, error } = await service.from('ai_video_generations').select(CLIP_COLUMNS).eq('id', id).maybeSingle()
  if (error) {
    console.error('[ad-review] clip read failed:', error.message)
    return null
  }
  return (data as DbClip | null) ?? null
}

async function vendorCost(service: SupabaseClient, clipId: string): Promise<{ usd: number | null; provider: string | null }> {
  const { data, error } = await service
    .from('workspace_cost_ledger')
    .select('cost_usd, provider')
    .eq('external_id', clipId)
    .eq('operation', 'video_generation')
  if (error) {
    console.error('[ad-review] cost read failed:', error.message)
    return { usd: null, provider: null }
  }
  const rows = (data ?? []) as Array<{ cost_usd: number | string | null; provider: string | null }>
  const costs = rows.map((r) => num(r.cost_usd))
  const usd = rows.length > 0 && costs.every((c) => c != null) ? (costs as number[]).reduce((a, b) => a + b, 0) : null
  return { usd, provider: rows[0]?.provider ?? null }
}

/**
 * Reference images are stored as public-bucket URLs, but `ai_videos` is private. Only an object in
 * the clip owner's own folder, in a studio bucket, is signed and shown; any other URL (another
 * folder, another host) is never loaded and shows as "can't be shown".
 */
async function signReferences(service: SupabaseClient, clip: DbClip): Promise<Array<string | null>> {
  const refs = (clip.options as { references?: unknown } | null)?.references
  if (!Array.isArray(refs)) return []
  const items = refs.map((r) => {
    const url = r && typeof r === 'object' ? (r as { url?: unknown }).url : null
    if (typeof url !== 'string') return null
    const video = studioObjectPathFromPublicUrl(url, AI_VIDEO_BUCKET, clip.publisher_id)
    if (video) return { bucket: AI_VIDEO_BUCKET, path: video }
    const image = studioObjectPathFromPublicUrl(url, AI_IMAGE_BUCKET, clip.publisher_id)
    return image ? { bucket: AI_IMAGE_BUCKET, path: image } : null
  })
  const paths = (bucket: string) => items.filter((i) => i?.bucket === bucket).map((i) => i!.path)
  const [videos, images] = await Promise.all([
    signStudioObjectUrls(service, AI_VIDEO_BUCKET, paths(AI_VIDEO_BUCKET), VIDEO_SIGNED_TTL_SECONDS),
    signStudioObjectUrls(service, AI_IMAGE_BUCKET, paths(AI_IMAGE_BUCKET), VIDEO_SIGNED_TTL_SECONDS),
  ])
  return items.map((i) => (i ? ((i.bucket === AI_VIDEO_BUCKET ? videos : images).get(i.path) ?? null) : null))
}

const toMadeClip = (c: DbClip): MadeClip => ({
  id: c.id,
  model: c.model,
  provider: c.provider,
  prompt: c.prompt,
  negativePrompt: c.negative_prompt,
  options: c.options,
  creditCost: num(c.credit_cost),
})

/** ENG-2015 — one saved AI check run (`ad_check_runs`): what it was given, what it said, and when. */
export interface AdCheckRun {
  id: string
  createdAt: string
  checkVersion: number
  promptHash: string | null
  model: string | null
  costUsd: number | null
  attempts: number
  input: unknown
  result: unknown
  rawAnswers: string[]
  /** ENG-2265 — where the run came from. Null when not recorded (before ENG-2265's migration). */
  source: CheckRunSource | null
}

export type CheckRunSource = 'rerun' | 'mcp' | 'auto'
const SOURCES: readonly string[] = ['rerun', 'mcp', 'auto']

export type AdCheckRuns = { available: true; runs: AdCheckRun[] } | { available: false; runs: [] }

const RUN_COLUMNS = 'id, created_at, check_version, prompt_hash, model, cost_usd, attempts, input, result, raw_answers'
/** ENG-2265 — `source` exists only after its migration; without it the runs are read as before. */
const RUN_COLUMNS_WITH_SOURCE = `${RUN_COLUMNS}, source`

interface DbRun {
  id: string
  created_at: string
  check_version: number
  prompt_hash: string | null
  model: string | null
  cost_usd: number | string | null
  attempts: number | null
  input: unknown
  result: unknown
  raw_answers: unknown
  source?: string | null
}

/**
 * Every AI check run on one test video, newest first. The table is new (ENG-2015): when it is
 * missing (production before its migration) or the read fails, the page still loads and says so.
 */
export async function loadCheckRuns(service: SupabaseClient, videoId: string): Promise<AdCheckRuns> {
  const read = (columns: string) =>
    service.from('ad_check_runs').select(columns).eq('ad_test_video_id', videoId).order('created_at', { ascending: false }).limit(50)
  let { data, error } = await read(RUN_COLUMNS_WITH_SOURCE)
  if (error && isMissingSchema(error)) ({ data, error } = await read(RUN_COLUMNS))
  if (error) {
    console.error('[ad-review] check runs read failed, showing the page without them:', error.message)
    return { available: false, runs: [] }
  }
  const runs = ((data ?? []) as unknown as DbRun[]).map((r) => ({
    id: r.id,
    createdAt: r.created_at,
    checkVersion: r.check_version,
    promptHash: r.prompt_hash,
    model: r.model,
    costUsd: num(r.cost_usd),
    attempts: r.attempts ?? 0,
    input: r.input,
    result: r.result,
    rawAnswers: Array.isArray(r.raw_answers) ? r.raw_answers.filter((a): a is string => typeof a === 'string') : [],
    source: r.source && SOURCES.includes(r.source) ? (r.source as CheckRunSource) : null,
  }))
  return { available: true, runs }
}

/** ENG-2265 — the newest Right / Wrong mark per (run, check). `not_set_up`: the table is missing. */
export type CheckMarks = { state: 'ok'; marks: Map<string, CheckMark> } | { state: 'not_set_up' | 'error'; marks: Map<string, CheckMark> }

const MARK_COLUMNS = 'ad_check_run_id, check_id, verdict, note, reviewer_id, created_at'

interface DbMark {
  ad_check_run_id: string
  check_id: string
  verdict: string
  note: string | null
  reviewer_id: string | null
  created_at: string
}

async function readMarks(service: SupabaseClient, runIds: string[] | null): Promise<CheckMarks> {
  let q = service.from('ad_check_verdicts').select(MARK_COLUMNS).order('created_at', { ascending: false }).limit(5000)
  if (runIds) {
    if (runIds.length === 0) return { state: 'ok', marks: new Map() }
    q = q.in('ad_check_run_id', runIds)
  }
  const { data, error } = await q
  if (error) {
    const missing = isMissingSchema(error)
    console.error(`[ad-review] check marks ${missing ? 'table is missing' : 'read failed'}:`, error.message)
    return { state: missing ? 'not_set_up' : 'error', marks: new Map() }
  }
  const rows = (data ?? []) as DbMark[]
  const names = await reviewerNames(service, rows.flatMap((r) => (r.reviewer_id ? [r.reviewer_id] : [])))
  return {
    state: 'ok',
    marks: latestMarks(rows.map((r) => ({ ...r, reviewerName: r.reviewer_id ? (names.get(r.reviewer_id) ?? null) : null }))),
  }
}

/** The marks on these runs (one video's page). */
export function loadCheckMarks(service: SupabaseClient, runIds: string[]): Promise<CheckMarks> {
  return readMarks(service, runIds)
}

/** ENG-2265 — every run's result and every mark, for the audit summary on the list page. */
export type AuditData =
  | { state: 'ok'; runs: AuditRun[]; marks: Map<string, CheckMark> }
  | { state: 'not_set_up' | 'error'; runs: AuditRun[]; marks: Map<string, CheckMark> }

export async function loadAuditData(service: SupabaseClient): Promise<AuditData> {
  const [{ data, error }, marks] = await Promise.all([
    service.from('ad_check_runs').select('id, check_version, result').order('created_at', { ascending: false }).limit(5000),
    readMarks(service, null),
  ])
  if (error) {
    const missing = isMissingSchema(error)
    console.error(`[ad-review] audit runs ${missing ? 'table is missing' : 'read failed'}:`, error.message)
    return { state: missing ? 'not_set_up' : 'error', runs: [], marks: new Map() }
  }
  const runs = ((data ?? []) as Array<{ id: string; check_version: number; result: unknown }>).map((r) => ({
    id: r.id,
    checkVersion: r.check_version,
    result: r.result,
  }))
  return marks.state === 'ok' ? { state: 'ok', runs, marks: marks.marks } : { state: marks.state, runs, marks: new Map() }
}

/**
 * ENG-2264 — the newest check run's result for each test video, for the list page's AI-vs-human
 * table. Only the result is read, not the input or raw answers. Null when the runs can't be read
 * (production before ENG-2015's migration): the page then compares with the result saved on the video.
 */
export async function loadLatestRunResults(service: SupabaseClient): Promise<Map<string, unknown> | null> {
  const { data, error } = await service
    .from('ad_check_runs')
    .select('ad_test_video_id, result, created_at')
    .order('created_at', { ascending: false })
    .limit(2000)
  if (error) {
    console.error('[ad-review] latest check runs read failed, comparing with the saved check:', error.message)
    return null
  }
  const out = new Map<string, unknown>()
  for (const r of (data ?? []) as Array<{ ad_test_video_id: string | null; result: unknown }>) {
    if (r.ad_test_video_id && !out.has(r.ad_test_video_id)) out.set(r.ad_test_video_id, r.result)
  }
  return out
}

/**
 * ENG-1959 — "How it was made". The prompt, settings and references come from the clean clip: the
 * saved file's `parent_video_id` when it has one (the captioned file), else the saved file itself.
 */
export async function loadHowItWasMade(service: SupabaseClient, video: AdTestVideo): Promise<HowItWasMade> {
  const saved = video.videoGenerationId ? await loadClip(service, video.videoGenerationId) : null
  const parent = saved?.parent_video_id ? await loadClip(service, saved.parent_video_id) : null
  const clip = parent ?? saved
  let cost: { usd: number | null; provider: string | null } = { usd: null, provider: null }
  let referenceUrls: Array<string | null> = []
  if (clip) {
    try {
      ;[cost, referenceUrls] = await Promise.all([vendorCost(service, clip.id), signReferences(service, clip)])
    } catch (error) {
      console.error('[ad-review] how-it-was-made read failed:', error instanceof Error ? error.message : error)
    }
  }
  // ENG-2007 part 2: a video started from a plan_ad planId points at its kept plan.
  const planId = video.plan == null ? adPlanIdOf(saved?.options) ?? adPlanIdOf(parent?.options) : null
  const plan = planId
    ? await loadAdPlanBody(service, planId).catch((error: unknown) => {
        console.error('[ad-review] saved plan read failed:', error instanceof Error ? error.message : error)
        return null
      })
    : video.plan
  return buildHowItWasMade({
    clip: clip ? toMadeClip(clip) : null,
    fromParent: Boolean(parent),
    parentMissing: Boolean(saved?.parent_video_id && !parent),
    captionedOptions: saved?.options ?? null,
    plan,
    vendorCostUsd: cost.usd,
    vendorProvider: cost.provider,
    referenceUrls,
    aiCheck: video.aiCheck,
  })
}

/**
 * ENG-2267 — the automatic check row for this video's make_ad ad (the ad itself, a remake of it, or a
 * resize copy of either), with its remakes. `available: false` when the tables are not there yet.
 */
export async function loadFixLoop(
  service: SupabaseClient,
  generationId: string | null,
): Promise<{ available: boolean; view: FixLoopView | null }> {
  if (!generationId) return { available: true, view: null }
  try {
    const clip = await loadClip(service, generationId)
    for (const id of [generationId, clip?.parent_video_id].filter((v): v is string => typeof v === 'string')) {
      let row = await service.from(AUTO_CHECK_TABLE).select('*')
        .or(`generation_id.eq.${id},current_generation_id.eq.${id}`)
        .limit(1)
        .maybeSingle()
      if (row.error) {
        if (isMissingTable(row.error)) return { available: false, view: null }
        throw new Error(row.error.message)
      }
      if (!row.data) {
        const remake = await service.from(AUTO_CHECK_REMAKE_TABLE).select('original_generation_id')
          .eq('remake_generation_id', id)
          .maybeSingle()
        const original = (remake.data as { original_generation_id?: unknown } | null)?.original_generation_id
        if (typeof original !== 'string') continue
        row = await service.from(AUTO_CHECK_TABLE).select('*').eq('generation_id', original).maybeSingle()
        if (row.error || !row.data) continue
      }
      const originalId = (row.data as { generation_id: string }).generation_id
      const remakes = await service.from(AUTO_CHECK_REMAKE_TABLE).select('attempt, reason')
        .eq('original_generation_id', originalId)
        .order('attempt')
      return { available: true, view: buildFixLoopView(row.data, remakes.data ?? []) }
    }
    return { available: true, view: null }
  } catch (error) {
    console.error('[ad-review] fix loop read failed:', error instanceof Error ? error.message : error)
    return { available: false, view: null }
  }
}
