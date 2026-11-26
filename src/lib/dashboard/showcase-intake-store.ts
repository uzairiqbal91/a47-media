import type { SupabaseClient } from '@supabase/supabase-js'
import { createServiceClient } from '@/lib/supabase/server'
import { uploadImageToStorage } from '@/lib/ai/image-storage'
import { assertUrlSafeToFetch } from '@/lib/net/safe-fetch'
import {
  COMMUNITY_VIDEO_PATHS,
  OWNED_SHOWCASE_POSTER,
  intakeHasStarted,
  pickDailyIntake,
  publishedShowcaseCard,
  showcaseReviewPatch,
  showcaseStorageObjectPath,
  type CommunityPost,
  type ShowcaseDraft,
  type ShowcaseReviewDecision,
} from '@/lib/dashboard/showcase-intake'
import {
  SHOWCASE_POSTER_BUCKET,
  SHOWCASE_STORAGE_OWNER,
  SHOWCASE_VIDEO_BUCKET,
  customerShowcasePoster,
  ownedShowcasePosterUrl,
  ownedShowcaseVideoCandidates,
  preferredShowcaseVideoUrl,
  showcaseStorageTarget,
  showcaseVideoCodecFromHeader,
  type ShowcaseVideoCodec,
} from '@/lib/dashboard/showcase-playback'
import type { VideoInspirationItem } from '@/lib/dashboard/inspiration-catalog'
import { missingUseCaseColumn, parseShowcaseUseCase, type ShowcaseUseCase } from '@/lib/dashboard/showcase-use-cases'
import { downloadAndUploadVideo } from '@/lib/storage/upload-video'
import {
  IMAGE_SIGNED_TTL_SECONDS,
  VIDEO_SIGNED_TTL_SECONDS,
  signStudioObjectUrls,
} from '@/lib/storage/studio-signed-playback'

const COMMUNITY_BASE = 'https://fnf-api-gw.higgsfield.ai/fnf/publications/community'

export type PublishedShowcaseCard = VideoInspirationItem

type IntakeRow = {
  id: string
  source_id: string
  status: string
  runnable: boolean
  job_type: string
  model_key: string | null
  title: string
  prompt: string
  settings: ShowcaseDraft['settings']
  review_video_url: string | null
  reference_image_url: string | null
  likes: number | null
  source_published_at: string | null
  owned_poster_path: string
  owned_video_url: string | null
  owned_prompt: string | null
  preview_video_url: string | null
  final_video_url: string | null
  draft_task_id: string | null
  generation_error: string | null
  /** ENG-1316: missing until the `use_case` migration is applied. */
  use_case?: string | null
}

const STAFF_COLUMNS = 'id, source_id, status, runnable, job_type, model_key, title, prompt, settings, review_video_url, reference_image_url, likes, source_published_at, owned_poster_path, owned_video_url, owned_prompt, preview_video_url, final_video_url, draft_task_id, generation_error, use_case'
const CUSTOMER_COLUMNS = 'id, title, prompt, model_key, settings, owned_poster_path, owned_video_url, final_video_url, source_published_at, reference_image_url, use_case'
const APPROVED_COLUMNS = 'id, title, prompt, model_key, reference_image_url, likes, settings, owned_video_url, review_video_url, use_case'

/** The column list without `use_case`, for a database the ENG-1316 migration hasn't reached yet. */
function withoutUseCase(columns: string): string {
  return columns.replace(/,\s*use_case\b/, '')
}

/**
 * ENG-1316: read with `use_case`, and once more without it while the migration isn't applied.
 * Without the retry, Home and the review page would read the missing column as a missing table
 * and show nothing.
 */
async function selectWithUseCase<R extends { error: { code?: string; message?: string } | null }>(
  columns: string,
  run: (columns: string) => PromiseLike<R>,
): Promise<R> {
  const first = await run(columns)
  if (!missingUseCaseColumn(first.error)) return first
  return run(withoutUseCase(columns))
}

function missingTable(error: { code?: string; message?: string } | null): boolean {
  return error?.code === '42P01' || error?.code === 'PGRST205' || error?.code === '42703' || /showcase_intake/.test(error?.message ?? '')
}

type CustomerRow = Pick<IntakeRow, 'id' | 'title' | 'prompt' | 'model_key' | 'settings' | 'owned_poster_path' | 'owned_video_url' | 'final_video_url' | 'source_published_at' | 'reference_image_url' | 'use_case'>

const APPROVED_PLAYBACK_SECONDS = 60 * 60

const SHOWCASE_HEADER_BYTES = 256

async function signedShowcaseUrl(
  service: SupabaseClient,
  raw: string | null,
  ttlSeconds: number,
): Promise<string | null> {
  const target = raw ? showcaseStorageTarget(raw) : null
  if (!target) return null
  const signed = await signStudioObjectUrls(service, target.bucket, [target.path], ttlSeconds)
  const url = signed.get(target.path)
  if (!url) return null
  const head = await fetch(url, { method: 'HEAD' })
  return head.ok ? url : null
}

async function readShowcaseHeader(url: string): Promise<Buffer | null> {
  let response: Response
  try {
    response = await fetch(url, {
      headers: { Range: `bytes=0-${SHOWCASE_HEADER_BYTES - 1}` },
      signal: AbortSignal.timeout(15_000),
    })
  } catch {
    return null
  }
  if (response.status !== 200 && response.status !== 206) return null
  const reader = response.body?.getReader()
  if (!reader) return null
  const chunks: Buffer[] = []
  let size = 0
  try {
    while (size < SHOWCASE_HEADER_BYTES) {
      const { done, value } = await reader.read()
      if (done || !value) break
      chunks.push(Buffer.from(value))
      size += value.byteLength
    }
  } catch {
    return null
  } finally {
    await reader.cancel().catch(() => undefined)
  }
  if (size === 0) return null
  return Buffer.concat(chunks).subarray(0, SHOWCASE_HEADER_BYTES)
}

/** Sign our file and read just enough of the header to tell H.264 from HEVC. */
async function probeShowcaseVideo(
  service: SupabaseClient,
  raw: string,
): Promise<{ url: string; codec: ShowcaseVideoCodec } | null> {
  const url = await signedShowcaseUrl(service, raw, VIDEO_SIGNED_TTL_SECONDS)
  if (!url) return null
  const header = await readShowcaseHeader(url)
  if (!header) return null
  return { url, codec: showcaseVideoCodecFromHeader(header) }
}

function posterFile(buffer: Buffer, header: string): { contentType: string; ext: string } | null {
  if (header.startsWith('image/png') || buffer.subarray(0, 4).toString('hex') === '89504e47') {
    return { contentType: 'image/png', ext: 'png' }
  }
  if (header.startsWith('image/webp') || (buffer.subarray(0, 4).toString() === 'RIFF' && buffer.subarray(8, 12).toString() === 'WEBP')) {
    return { contentType: 'image/webp', ext: 'webp' }
  }
  if (header.startsWith('image/jpeg') || (buffer[0] === 0xff && buffer[1] === 0xd8)) {
    return { contentType: 'image/jpeg', ext: 'jpg' }
  }
  return null
}

async function copyShowcasePoster(service: SupabaseClient, id: string, sourceUrl: string): Promise<string> {
  await assertUrlSafeToFetch(sourceUrl)
  const response = await fetch(sourceUrl, { signal: AbortSignal.timeout(30_000) })
  if (!response.ok) throw new Error(`Poster download failed (${response.status})`)
  const buffer = Buffer.from(await response.arrayBuffer())
  if (buffer.byteLength > 8_000_000) throw new Error('Poster is too large')
  const file = posterFile(buffer, (response.headers.get('content-type') ?? '').split(';')[0].trim())
  if (!file) throw new Error('Poster download was not an image')
  return uploadImageToStorage(buffer, file.contentType, `showcase/${id}.${file.ext}`, service, SHOWCASE_POSTER_BUCKET)
}

/** Copy the source clip into our private bucket. Returns the durable pointer, not a signed URL. */
export async function copyApprovedShowcaseMedia(
  service: SupabaseClient,
  row: { id: string; review_video_url: string; reference_image_url: string | null },
): Promise<{ videoUrl: string; posterUrl: string | null }> {
  await assertUrlSafeToFetch(row.review_video_url)
  const saved = await downloadAndUploadVideo({
    videoUrl: row.review_video_url,
    publisherId: SHOWCASE_STORAGE_OWNER,
    rowId: row.id,
    serviceClient: service,
    upsert: true,
  })
  if (!saved.ok) throw new Error(saved.reason)
  if (showcaseStorageTarget(saved.videoUrl)?.bucket !== SHOWCASE_VIDEO_BUCKET) {
    throw new Error('Approved showcase video was not stored in our video bucket')
  }
  let posterUrl: string | null = null
  if (row.reference_image_url) {
    try {
      posterUrl = await copyShowcasePoster(service, row.id, row.reference_image_url)
    } catch (error) {
      console.error('[showcase] poster copy failed', error instanceof Error ? error.message : error)
    }
  }
  return { videoUrl: saved.videoUrl, posterUrl }
}

export async function loadPublishedShowcaseCards(): Promise<PublishedShowcaseCard[]> {
  const service = await createServiceClient()
  const { data, error } = await selectWithUseCase(CUSTOMER_COLUMNS, (columns) => service
    .from('showcase_intake')
    .select(columns)
    .eq('status', 'published')
    .eq('runnable', true)
    .order('reviewed_at', { ascending: false }))
  if (error) {
    if (missingTable(error)) return []
    throw new Error('Unable to load published showcase cards')
  }
  const rows = ((data ?? []) as unknown as CustomerRow[])
    .filter((row) => ownedShowcaseVideoCandidates(row).length > 0 || Boolean(row.owned_video_url?.startsWith('https://')))

  const cards: PublishedShowcaseCard[] = []
  for (const [index, row] of rows.entries()) {
    const probed: { url: string; codec: ShowcaseVideoCodec }[] = []
    for (const candidate of ownedShowcaseVideoCandidates(row)) {
      const probe = await probeShowcaseVideo(service, candidate)
      if (probe) probed.push(probe)
    }
    const preferred = preferredShowcaseVideoUrl(probed)
    const videoUrl = preferred
      ?? await signedShowcaseUrl(service, row.owned_video_url, VIDEO_SIGNED_TTL_SECONDS)
      ?? (row.owned_video_url?.startsWith('https://') ? row.owned_video_url : null)
    if (!videoUrl) continue
    const posterUrl = await signedShowcaseUrl(service, ownedShowcasePosterUrl(row.owned_poster_path), IMAGE_SIGNED_TTL_SECONDS)
    const ownedPoster = customerShowcasePoster(row.owned_poster_path, posterUrl)
    const referenceUrl = row.reference_image_url
      ? await signedShowcaseUrl(service, row.reference_image_url, IMAGE_SIGNED_TTL_SECONDS) ?? row.reference_image_url
      : null
    const sourceVideo = row.settings?.sourceVideoUrl || row.settings?.attachedVideoUrl || null
    const signedSource = sourceVideo
      ? await signedShowcaseUrl(service, sourceVideo, VIDEO_SIGNED_TTL_SECONDS) ?? sourceVideo
      : null
    const card = publishedShowcaseCard({
      ...row,
      owned_video_url: videoUrl,
      owned_poster_path: ownedPoster,
      reference_image_url: referenceUrl,
      settings: {
        ...row.settings,
        sourceVideoUrl: signedSource,
      },
    }, index)
    if (card) cards.push(card)
  }
  return cards
}


export type ApprovedShowcasePost = {
  id: string
  title: string
  prompt: string
  modelKey: string | null
  referenceImageUrl: string | null
  likes: number | null
  width: number | null
  height: number | null
  aspectRatio: string | null
  duration: number | null
  resolution: string | null
  generateAudio: boolean
  playbackUrl: string
  reviewVideoUrl: string | null
  sourceVideoUrl: string | null
  useCase: ShowcaseUseCase | null
}

/** Published rows, with a playback link reviewers can open. */
export async function loadApprovedShowcasePosts(): Promise<ApprovedShowcasePost[]> {
  const service = await createServiceClient()
  const { data, error } = await selectWithUseCase(APPROVED_COLUMNS, (columns) => service
    .from('showcase_intake')
    .select(columns)
    .eq('status', 'published')
    .order('reviewed_at', { ascending: false }))
  if (error) {
    if (missingTable(error)) return []
    throw new Error('Unable to load approved showcase videos')
  }
  const rows = ((data ?? []) as unknown as Pick<IntakeRow, 'id' | 'title' | 'prompt' | 'model_key' | 'reference_image_url' | 'likes' | 'settings' | 'owned_video_url' | 'review_video_url' | 'use_case'>[])
    .filter((row) => row.owned_video_url?.startsWith('https://'))
  const paths = [...new Set(rows
    .map((row) => showcaseStorageObjectPath(row.owned_video_url, 'ai_videos'))
    .filter((path): path is string => Boolean(path)))]
  const signedByPath = new Map<string, string>()
  if (paths.length > 0) {
    const signed = await service.storage.from('ai_videos').createSignedUrls(paths, APPROVED_PLAYBACK_SECONDS)
    for (const item of signed.data ?? []) {
      if (item.path && item.signedUrl) signedByPath.set(item.path, item.signedUrl)
    }
  }
  return rows.map((row) => {
    const path = showcaseStorageObjectPath(row.owned_video_url, 'ai_videos')
    const rawRes = (row.settings?.resolution as string) || (row.settings?.height ? `${row.settings.height}p` : null)
    const originalDrivingVideo = (row.settings?.sourceVideoUrl || row.settings?.attachedVideoUrl || row.settings?.videoUrl || row.review_video_url) as string | null
    return {
      id: row.id,
      title: row.title,
      prompt: row.prompt,
      modelKey: row.model_key,
      referenceImageUrl: row.reference_image_url,
      likes: row.likes,
      width: row.settings?.width ?? null,
      height: row.settings?.height ?? null,
      aspectRatio: row.settings?.aspectRatio ?? null,
      duration: row.settings?.duration ?? row.settings?.prefillDuration ?? null,
      resolution: rawRes,
      generateAudio: row.settings?.generateAudio !== false,
      playbackUrl: (path && signedByPath.get(path)) || row.owned_video_url || '',
      reviewVideoUrl: originalDrivingVideo,
      sourceVideoUrl: originalDrivingVideo,
      useCase: parseShowcaseUseCase(row.use_case),
    }
  })
}

/** Posts mid-recreation or waiting on a staff decision. The page always shows every one. */
const SHOWCASE_DECISION_STATUSES = ['generating', 'preview', 'finalizing', 'held', 'failed']
/** New and taken-down posts. These pile up daily, so the page loads them a page at a time. */
const SHOWCASE_BACKLOG_STATUSES = ['pending', 'rejected']
/** Safety cap only: decision posts are a short list, far below this. */
const SHOWCASE_DECISION_CAP = 200
export const SHOWCASE_BACKLOG_PAGE_SIZE = 20
/** Most new/rejected posts one render shows. Past this, "Load more" slides to older posts. */
const SHOWCASE_BACKLOG_WINDOW = 100

export type StaffShowcaseRow = IntakeRow

export type StaffShowcaseQueue = {
  /** Decision posts first, then new/rejected posts. Each group is newest first. */
  rows: StaffShowcaseRow[]
  /** Every post in the queue statuses, not just the loaded ones. */
  waitingCount: number
  backlogTotal: number
  /** Zero-based position of the first new/rejected post shown. */
  backlogFrom: number
  backlogShown: number
  hasMoreBacklog: boolean
}

/** Which new/rejected posts (zero-based, inclusive) a page count covers. */
export function showcaseBacklogRange(pages: number): { from: number; to: number } {
  const count = Number.isFinite(pages) ? Math.min(Math.max(Math.floor(pages), 1), 10_000) : 1
  const to = count * SHOWCASE_BACKLOG_PAGE_SIZE - 1
  return { from: Math.max(0, to + 1 - SHOWCASE_BACKLOG_WINDOW), to }
}

const EMPTY_STAFF_QUEUE: StaffShowcaseQueue = {
  rows: [],
  waitingCount: 0,
  backlogTotal: 0,
  backlogFrom: 0,
  backlogShown: 0,
  hasMoreBacklog: false,
}

export async function loadStaffShowcaseQueue(backlogPages = 1): Promise<StaffShowcaseQueue> {
  const service = await createServiceClient()
  const range = showcaseBacklogRange(backlogPages)
  const countStatuses = (statuses: string[]) => service
    .from('showcase_intake')
    .select('id', { count: 'exact', head: true })
    .in('status', statuses)
  const [decision, backlog, decisionCount, backlogCount] = await Promise.all([
    selectWithUseCase(STAFF_COLUMNS, (columns) => service
      .from('showcase_intake')
      .select(columns)
      .in('status', SHOWCASE_DECISION_STATUSES)
      .order('created_at', { ascending: false })
      .limit(SHOWCASE_DECISION_CAP)),
    selectWithUseCase(STAFF_COLUMNS, (columns) => service
      .from('showcase_intake')
      .select(columns)
      .in('status', SHOWCASE_BACKLOG_STATUSES)
      .order('created_at', { ascending: false })
      .range(range.from, range.to)),
    countStatuses(SHOWCASE_DECISION_STATUSES),
    countStatuses(SHOWCASE_BACKLOG_STATUSES),
  ])
  const error = decision.error ?? backlog.error ?? decisionCount.error ?? backlogCount.error
  if (error) {
    if (missingTable(error)) return EMPTY_STAFF_QUEUE
    throw new Error('Unable to load the showcase review queue')
  }
  const decisionRows = (decision.data ?? []) as unknown as IntakeRow[]
  const backlogRows = (backlog.data ?? []) as unknown as IntakeRow[]
  // A post whose status changed between the two reads can land in both. Show it once.
  const decisionIds = new Set(decisionRows.map((row) => row.id))
  const rows = [...decisionRows, ...backlogRows.filter((row) => !decisionIds.has(row.id))]
  const backlogTotal = backlogCount.count ?? backlogRows.length
  const waitingCount = (decisionCount.count ?? decisionRows.length) + backlogTotal

  const aiVideoPaths = new Set<string>()
  const aiImagePaths = new Set<string>()

  function collect(url: unknown) {
    if (typeof url !== 'string' || !url) return
    const vidPath = showcaseStorageObjectPath(url, 'ai_videos')
    if (vidPath) aiVideoPaths.add(vidPath)
    const imgPath = showcaseStorageObjectPath(url, 'ai-generated-images')
    if (imgPath) aiImagePaths.add(imgPath)
  }

  for (const row of rows) {
    collect(row.final_video_url)
    collect(row.preview_video_url)
    collect(row.review_video_url)
    collect(row.owned_video_url)
    collect(row.owned_poster_path)
    collect(row.reference_image_url)
    const s = (row.settings || {}) as Record<string, unknown>
    collect(s.sourceVideoUrl)
    collect(s.attachedVideoUrl)
    collect(s.videoUrl)
    if (Array.isArray(s.referenceImageUrls)) s.referenceImageUrls.forEach(collect)
    if (Array.isArray(s.imageUrls)) s.imageUrls.forEach(collect)
  }

  const signedAiVideos = new Map<string, string>()
  if (aiVideoPaths.size > 0) {
    const res = await service.storage.from('ai_videos').createSignedUrls([...aiVideoPaths], APPROVED_PLAYBACK_SECONDS)
    if (!res.error && Array.isArray(res.data)) {
      for (const item of res.data) {
        if (item.path && item.signedUrl) signedAiVideos.set(item.path, item.signedUrl)
      }
    }
  }

  const signedAiImages = new Map<string, string>()
  if (aiImagePaths.size > 0) {
    const res = await service.storage.from('ai-generated-images').createSignedUrls([...aiImagePaths], APPROVED_PLAYBACK_SECONDS)
    if (!res.error && Array.isArray(res.data)) {
      for (const item of res.data) {
        if (item.path && item.signedUrl) signedAiImages.set(item.path, item.signedUrl)
      }
    }
  }

  function resolveUrl(url: string | null | undefined): string | null {
    if (!url) return null
    const vidPath = showcaseStorageObjectPath(url, 'ai_videos')
    if (vidPath && signedAiVideos.has(vidPath)) return signedAiVideos.get(vidPath)!
    const imgPath = showcaseStorageObjectPath(url, 'ai-generated-images')
    if (imgPath && signedAiImages.has(imgPath)) return signedAiImages.get(imgPath)!
    return url
  }

  const signedRows = rows.map((row) => {
    const s = { ...(row.settings || {}) } as Record<string, unknown>
    if (typeof s.sourceVideoUrl === 'string') s.sourceVideoUrl = resolveUrl(s.sourceVideoUrl)
    if (typeof s.attachedVideoUrl === 'string') s.attachedVideoUrl = resolveUrl(s.attachedVideoUrl)
    if (typeof s.videoUrl === 'string') s.videoUrl = resolveUrl(s.videoUrl)
    if (Array.isArray(s.referenceImageUrls)) {
      s.referenceImageUrls = s.referenceImageUrls.map((u) => (typeof u === 'string' ? (resolveUrl(u) ?? u) : u))
    }
    if (Array.isArray(s.imageUrls)) {
      s.imageUrls = s.imageUrls.map((u) => (typeof u === 'string' ? (resolveUrl(u) ?? u) : u))
    }

    return {
      ...row,
      final_video_url: resolveUrl(row.final_video_url),
      preview_video_url: resolveUrl(row.preview_video_url),
      review_video_url: resolveUrl(row.review_video_url),
      owned_video_url: resolveUrl(row.owned_video_url),
      owned_poster_path: resolveUrl(row.owned_poster_path) || row.owned_poster_path,
      reference_image_url: resolveUrl(row.reference_image_url),
      settings: s as ShowcaseDraft['settings'],
    }
  })

  return {
    rows: signedRows,
    waitingCount,
    backlogTotal,
    backlogFrom: range.from,
    backlogShown: backlogRows.length,
    hasMoreBacklog: range.from + backlogRows.length < backlogTotal,
  }
}

async function fetchCommunity(path: string): Promise<CommunityPost[]> {
  const response = await fetch(`${COMMUNITY_BASE}${path}`, {
    headers: { Accept: 'application/json', 'hf-env': 'prod', 'Accept-Language': 'en' },
    cache: 'no-store',
  })
  if (!response.ok) throw new Error(`Higgsfield community read failed (${response.status})`)
  const body = await response.json() as { items?: CommunityPost[] }
  return Array.isArray(body.items) ? body.items : []
}

export async function intakeShowcasePosts(nowMs = Date.now()): Promise<{ inserted: number; sourceIds: string[]; reason: string }> {
  if (!intakeHasStarted(nowMs)) {
    return { inserted: 0, sourceIds: [], reason: 'starts 25 Sep 2026 at 10:00 Malaysia time' }
  }
  // The morning job runs on the live site. Save into the database that site already uses.
  const service = await createServiceClient()
  const { data: existing, error: existingError } = await service.from('showcase_intake').select('source_id')
  if (existingError) {
    if (missingTable(existingError)) return { inserted: 0, sourceIds: [], reason: 'showcase table is not on this database' }
    throw new Error('Unable to read showcase intake')
  }
  const known = new Set(((existing ?? []) as { source_id: string }[]).map((row) => row.source_id))
  const posts = (await Promise.all(COMMUNITY_VIDEO_PATHS.map((path) => fetchCommunity(path)))).flat()
  const drafts = pickDailyIntake(posts, known)
  if (drafts.length === 0) return { inserted: 0, sourceIds: [], reason: 'no new video' }
  const { error } = await service.from('showcase_intake').insert(drafts.map((draft) => ({
    source_id: draft.sourceId,
    status: 'pending',
    runnable: draft.runnable,
    job_type: draft.jobType,
    model_key: draft.modelKey,
    title: draft.title,
    prompt: draft.prompt,
    settings: draft.settings,
    review_video_url: draft.reviewVideoUrl,
    reference_image_url: draft.referenceImageUrl,
    likes: draft.likes,
    source_published_at: draft.sourcePublishedAt,
    owned_poster_path: OWNED_SHOWCASE_POSTER,
  })))
  if (error) throw new Error('Unable to save the showcase posts')
  return { inserted: drafts.length, sourceIds: drafts.map((draft) => draft.sourceId), reason: 'pending videos' }
}

export async function updateShowcaseTitle(id: string, title: string): Promise<void> {
  const clean = title.trim().slice(0, 80)
  if (!clean) return
  const service = await createServiceClient()
  const { error } = await service
    .from('showcase_intake')
    .update({ title: clean })
    .eq('id', id)
  if (error) throw new Error('Unable to update the showcase post title')
}

export async function reviewShowcasePost(
  id: string,
  decision: ShowcaseReviewDecision,
  actorId: string,
  title?: string,
): Promise<void> {
  const service = await createServiceClient()
  const { data, error: readError } = await service
    .from('showcase_intake')
    .select('id, status, runnable, draft_task_id, owned_poster_path, model_key, preview_video_url, final_video_url')
    .eq('id', id)
    .maybeSingle()
  if (readError || !data) throw new Error('Showcase post not found')
  const row = data as {
    id: string
    status: string
    runnable: boolean
    draft_task_id: string | null
    owned_poster_path: string | null
    model_key: string | null
    preview_video_url: string | null
    final_video_url: string | null
  }
  const patch = showcaseReviewPatch(row, decision)
  if (!patch) {
    throw new Error(decision === 'approve' && !row.runnable ? 'This model cannot be approved' : 'Showcase post is already reviewed')
  }
  const cleanTitle = typeof title === 'string' && title.trim() ? title.trim().slice(0, 80) : undefined
  const { data: updated, error } = await service
    .from('showcase_intake')
    .update({
      ...patch,
      ...(cleanTitle ? { title: cleanTitle } : {}),
      reviewed_at: new Date().toISOString(),
      reviewed_by: actorId,
    })
    .eq('id', id)
    .eq('status', row.status)
    .select('id')
    .maybeSingle()
  if (error || !updated) throw new Error('Unable to update the showcase post')
}
