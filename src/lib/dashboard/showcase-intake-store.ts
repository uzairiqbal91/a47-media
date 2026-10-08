import type { SupabaseClient } from '@supabase/supabase-js'
import { createServiceClient } from '@/lib/supabase/server'
import { uploadImageToStorage } from '@/lib/ai/image-storage'
import { assertUrlSafeToFetch } from '@/lib/net/safe-fetch'
import {
  COMMUNITY_VIDEO_PATHS,
  OWNED_SHOWCASE_POSTER,
  intakeHasStarted,
  pickDailyIntake,
  type CommunityPost,
  type ShowcaseDraft,
} from '@/lib/dashboard/showcase-intake'
import {
  SHOWCASE_POSTER_BUCKET,
  SHOWCASE_STORAGE_OWNER,
  SHOWCASE_VIDEO_BUCKET,
  ownedShowcasePosterUrl,
  ownedShowcaseVideoCandidates,
  ownedShowcaseVideoUrl,
  preferredShowcaseVideoUrl,
  showcaseStorageTarget,
  showcaseVideoCodecFromHeader,
  type ShowcaseVideoCodec,
} from '@/lib/dashboard/showcase-playback'
import type { VideoInspirationItem } from '@/lib/dashboard/inspiration-catalog'
import { downloadAndUploadVideo } from '@/lib/storage/upload-video'
import {
  IMAGE_SIGNED_TTL_SECONDS,
  VIDEO_SIGNED_TTL_SECONDS,
  signStudioObjectUrls,
} from '@/lib/storage/studio-signed-playback'

const COMMUNITY_BASE = 'https://fnf-api-gw.higgsfield.ai/fnf/publications/community'

export type PublishedShowcaseCard = VideoInspirationItem & {
  videoPrefill: { model: 'seedance-2-5'; duration: number; ratio: string | null; generateAudio: boolean | null }
}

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
  owned_video_url?: string | null
  final_video_url?: string | null
}

const STAFF_COLUMNS = 'id, source_id, status, runnable, job_type, model_key, title, prompt, settings, review_video_url, reference_image_url, likes, source_published_at, owned_poster_path'
const CUSTOMER_COLUMNS = 'id, title, prompt, model_key, settings, owned_poster_path, owned_video_url, final_video_url, source_published_at'

function missingTable(error: { code?: string; message?: string } | null): boolean {
  return error?.code === '42P01' || error?.code === 'PGRST205' || error?.code === '42703' || /showcase_intake/.test(error?.message ?? '')
}

type CustomerRow = Pick<IntakeRow, 'id' | 'title' | 'prompt' | 'model_key' | 'settings' | 'owned_poster_path' | 'owned_video_url' | 'final_video_url' | 'source_published_at'>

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
  const { data, error } = await service
    .from('showcase_intake')
    .select(CUSTOMER_COLUMNS)
    .eq('status', 'published')
    .eq('runnable', true)
    .order('reviewed_at', { ascending: false })
  if (error) {
    if (missingTable(error)) return []
    throw new Error('Unable to load published showcase cards')
  }
  const rows = ((data ?? []) as CustomerRow[])
    .filter((row) => row.model_key === 'seedance-2-5' && row.settings?.prefillDuration && ownedShowcaseVideoCandidates(row).length > 0)
  const cards: PublishedShowcaseCard[] = []
  for (const [index, row] of rows.entries()) {
    const probed: { url: string; codec: ShowcaseVideoCodec }[] = []
    for (const candidate of ownedShowcaseVideoCandidates(row)) {
      const probe = await probeShowcaseVideo(service, candidate)
      if (probe) probed.push(probe)
    }
    const videoUrl = preferredShowcaseVideoUrl(probed)
    if (!videoUrl) continue
    const posterUrl = await signedShowcaseUrl(service, ownedShowcasePosterUrl(row.owned_poster_path), IMAGE_SIGNED_TTL_SECONDS)
    cards.push({
      id: `showcase-${row.id}`,
      title: row.title,
      alt: row.title,
      prompt: row.prompt.slice(0, 5000),
      type: 'video',
      previewSrc: videoUrl,
      posterSrc: posterUrl ?? '',
      width: row.settings.width ?? 1280,
      height: row.settings.height ?? 720,
      publishedAt: row.source_published_at ?? new Date(0).toISOString(),
      rank: index,
      videoPrefill: {
        model: 'seedance-2-5',
        duration: row.settings.prefillDuration as number,
        ratio: row.settings.aspectRatio,
        generateAudio: row.settings.generateAudio,
      },
    })
  }
  return cards
}

export async function loadStaffShowcaseQueue(): Promise<IntakeRow[]> {
  const service = await createServiceClient()
  const { data, error } = await service
    .from('showcase_intake')
    .select(STAFF_COLUMNS)
    .eq('status', 'pending')
    .order('created_at', { ascending: false })
    .limit(20)
  if (error) {
    if (missingTable(error)) return []
    throw new Error('Unable to load the showcase review queue')
  }
  return (data ?? []) as IntakeRow[]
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

export async function reviewShowcasePost(id: string, decision: 'published' | 'rejected', actorId: string): Promise<void> {
  const service = await createServiceClient()
  const { data, error: readError } = await service
    .from('showcase_intake')
    .select('id, status, runnable, review_video_url, reference_image_url, owned_video_url, final_video_url, owned_poster_path')
    .eq('id', id)
    .maybeSingle()
  if (readError || !data) throw new Error('Showcase post not found')
  const row = data as {
    id: string
    status: string
    runnable: boolean
    review_video_url: string | null
    reference_image_url: string | null
    owned_video_url: string | null
    final_video_url: string | null
    owned_poster_path: string | null
  }
  if (row.status !== 'pending') throw new Error('Showcase post is already reviewed')
  if (decision === 'published' && !row.runnable) throw new Error('This model cannot be approved')
  const update: {
    status: 'published' | 'rejected'
    reviewed_at: string
    reviewed_by: string
    owned_video_url?: string
    final_video_url?: string
    owned_poster_path?: string
  } = { status: decision, reviewed_at: new Date().toISOString(), reviewed_by: actorId }
  if (decision === 'published') {
    if (!row.review_video_url) throw new Error('This post has no video to store')
    const alreadyStored = ownedShowcaseVideoUrl(row)
    const media = alreadyStored
      ? { videoUrl: alreadyStored, posterUrl: ownedShowcasePosterUrl(row.owned_poster_path) }
      : await copyApprovedShowcaseMedia(service, {
        id: row.id,
        review_video_url: row.review_video_url,
        reference_image_url: row.reference_image_url,
      })
    update.owned_video_url = media.videoUrl
    update.final_video_url = media.videoUrl
    if (media.posterUrl) update.owned_poster_path = media.posterUrl
  }
  const { error } = await service
    .from('showcase_intake')
    .update(update)
    .eq('id', id)
    .eq('status', 'pending')
  if (error) throw new Error('Unable to update the showcase post')
}
