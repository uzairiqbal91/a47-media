import { AI_VOICE_BUCKET } from '@/lib/ai/ai-voice-models'
import { mediaLibraryFingerprint, readPublisherMediaLibrary } from '@/lib/api/v1/read-publisher-media-library'
import { decodeCursor } from '@/lib/media-library/query'
import { normalizeImage, normalizeVideo, normalizeVoice } from '@/lib/media-library/normalize'
import type { MediaLibraryItem, MediaType } from '@/lib/media-library/types'
import {
  formatReadyFilesText,
  isProviderMediaHost,
  libraryCheckUrl,
  LINK_COPY_FAILED,
  LINK_NONE,
  LINK_SOURCE_EXPIRED,
  LINK_STILL_COPYING,
  MediaLinkUnavailable,
} from '@/lib/mcp/b2c-media-links'
import {
  GALLERY_PAGE_DEFAULT,
  GALLERY_PAGE_MAX,
  GALLERY_RESULT_MAX_BYTES,
  GALLERY_THUMB_BASE64_BUDGET,
  GALLERY_THUMB_CONCURRENCY,
  GALLERY_THUMB_DOWNLOAD_MAX_BYTES,
  GALLERY_THUMB_EDGE,
  GALLERY_THUMB_TIME_BUDGET_MS,
  MEDIA_META_KEY,
} from '@/lib/mcp/gallery/constants'
import { videoFrameWebp } from '@/lib/mcp/gallery/poster'
import { storeReachableProviderVideos } from '@/lib/mcp/gallery/store-video'
import { SOURCE_EXPIRED } from '@/lib/storage/persist-provider-video'
import { isAllowedMediaPreviewUrl, readAllowlistedPreview, type PreviewFetch } from '@/lib/mcp/preview-fetch'
import { createServiceClient } from '@/lib/supabase/server'
import { forbidExternalUser } from '@/lib/workspace/mc-capability-gates'
import {
  IMAGE_SIGNED_TTL_SECONDS,
  studioUrlForVendorFetch,
  VIDEO_SIGNED_TTL_SECONDS,
  withStudioImagePlayback,
  withStudioVideoPlayback,
} from '@/lib/storage/studio-signed-playback'
import sharp from 'sharp'
import { namesForeignObject } from '@/lib/storage/owned-media-url'

type ServiceClient = Awaited<ReturnType<typeof createServiceClient>>

export type GalleryStructuredItem = {
  id: string
  type: MediaType
  title: string
  status: string
  createdAt: string
}

export type GalleryMediaItem = {
  id: string
  type: MediaType
  thumbnail?: { mimeType: 'image/webp'; data: string }
  src?: string
  poster?: string
  expiresAt?: string
  openUrl?: string
}

export type GalleryStructured = {
  items: GalleryStructuredItem[]
  nextCursor: string | null
}

export type GallerySuccess = {
  kind: 'ok'
  text: string
  structuredContent: GalleryStructured
  media: { items: GalleryMediaItem[] }
}

export type GalleryFailure = { kind: 'refused' | 'not_found' | 'bad_cursor' }

export type GalleryPageInput = {
  type?: MediaType
  limit?: number
  cursor?: string
}

export type GalleryRefreshInput = { id: string; type: MediaType }

type LoadOptions = {
  thumbnailBudget?: number
  fetchImpl?: PreviewFetch
}

function pageLimit(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return GALLERY_PAGE_DEFAULT
  return Math.min(GALLERY_PAGE_MAX, Math.max(1, Math.floor(value)))
}

function galleryFingerprint(type: MediaType | 'all'): string {
  return mediaLibraryFingerprint(type, true)
}

async function displayUrl(url: string, ownerId: string): Promise<string> {
  if (namesForeignObject(url, ownerId)) return url
  try {
    return await studioUrlForVendorFetch(url)
  } catch {
    return url
  }
}

function playableUrl(url: string | null | undefined): string | undefined {
  if (!url) return undefined
  const trimmed = url.trim()
  if (!trimmed || !isAllowedMediaPreviewUrl(trimmed)) return undefined
  return trimmed
}

function timeLimited(url: string): boolean {
  try {
    const parsed = new URL(url)
    if (parsed.pathname.includes('/object/sign/')) return true
    for (const key of parsed.searchParams.keys()) {
      const name = key.toLowerCase()
      if (name === 'token' || name.includes('signature') || name.startsWith('x-amz-') || name.startsWith('x-tos-')) {
        return true
      }
    }
  } catch {
    return false
  }
  return false
}

function expiresAtFor(type: MediaType, url: string | undefined): string | undefined {
  if (!url || !timeLimited(url)) return undefined
  const ttl = type === 'image' ? IMAGE_SIGNED_TTL_SECONDS : VIDEO_SIGNED_TTL_SECONDS
  return new Date(Date.now() + ttl * 1000).toISOString()
}

function openUrlFor(headerStore: Headers | null, id: string): string | undefined {
  if (!headerStore) return undefined
  return libraryCheckUrl(headerStore, id) ?? undefined
}

function structuredItem(item: MediaLibraryItem): GalleryStructuredItem {
  return {
    id: item.id,
    type: item.type,
    title: item.title,
    status: item.status,
    createdAt: item.createdAt,
  }
}

async function access(publisherId: string): Promise<'ok' | 'refused'> {
  const denial = await forbidExternalUser(publisherId, 'own_account')
  return denial ? 'refused' : 'ok'
}

async function thumbnailFor(
  url: string | undefined,
  budget: { remaining: number },
  fetchImpl: PreviewFetch | undefined,
  deadline: number,
): Promise<string | null> {
  if (!url || Date.now() > deadline) return null
  const downloaded = await readAllowlistedPreview(url, {
    fetchImpl,
    maxBytes: GALLERY_THUMB_DOWNLOAD_MAX_BYTES,
    accept: 'image/*,*/*;q=0.8',
  })
  if (!downloaded.ok) return null
  let out: Buffer
  try {
    out = await sharp(downloaded.bytes)
      .rotate()
      .resize({
        width: GALLERY_THUMB_EDGE,
        height: GALLERY_THUMB_EDGE,
        fit: 'cover',
        position: 'centre',
      })
      .webp({ quality: 60 })
      .toBuffer()
  } catch {
    return null
  }
  const data = out.toString('base64')
  if (data.length > budget.remaining) return null
  budget.remaining -= data.length
  return data
}

async function mediaForItem(
  item: MediaLibraryItem,
  headerStore: Headers | null,
  budget: { remaining: number },
  fetchImpl: PreviewFetch | undefined,
  withThumbnail: boolean,
  deadline: number,
): Promise<GalleryMediaItem> {
  const completed = item.status === 'completed'
  const src = completed ? playableUrl(item.mediaUrl) : undefined
  const poster = item.type === 'video' ? playableUrl(item.posterUrl) : undefined
  let thumbnailData: string | null = null
  if (withThumbnail && completed) {
    if (item.type === 'image') {
      thumbnailData = await thumbnailFor(playableUrl(item.posterUrl), budget, fetchImpl, deadline)
      if (!thumbnailData) thumbnailData = await thumbnailFor(src, budget, fetchImpl, deadline)
    } else if (item.type === 'video') {
      thumbnailData = await thumbnailFor(poster, budget, fetchImpl, deadline)
      if (!thumbnailData && src) thumbnailData = await frameThumbnail(src, budget, deadline)
    }
  }
  const expiresAt = expiresAtFor(item.type, src)
  const openUrl = openUrlFor(headerStore, item.id)
  return {
    id: item.id,
    type: item.type,
    ...(thumbnailData ? { thumbnail: { mimeType: 'image/webp' as const, data: thumbnailData } } : {}),
    ...(src ? { src } : {}),
    ...(poster ? { poster } : {}),
    ...(expiresAt ? { expiresAt } : {}),
    ...(openUrl ? { openUrl } : {}),
  }
}

async function frameThumbnail(url: string, budget: { remaining: number }, deadline: number): Promise<string | null> {
  if (Date.now() > deadline) return null
  const frame = await videoFrameWebp(url)
  if (!frame) return null
  const data = frame.toString('base64')
  if (data.length > budget.remaining) return null
  budget.remaining -= data.length
  return data
}

function jsonSize(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value), 'utf8')
}

export function fitGalleryResult(page: GallerySuccess): GallerySuccess {
  const items = page.media.items.map((item) => ({ ...item }))
  const body = () => ({
    content: [{ type: 'text', text: page.text }],
    structuredContent: page.structuredContent,
    _meta: { [MEDIA_META_KEY]: { items } },
  })
  while (jsonSize(body()) > GALLERY_RESULT_MAX_BYTES && items.some((item) => item.thumbnail)) {
    let index = -1
    for (let i = items.length - 1; i >= 0; i -= 1) {
      if (items[i]?.thumbnail) {
        index = i
        break
      }
    }
    if (index < 0) break
    const current = items[index]
    if (!current) break
    delete current.thumbnail
  }
  return { ...page, media: { items } }
}

function stillProcessingLine(count: number): string {
  return count === 1 ? '1 file is still processing.' : `${count} files are still processing.`
}

function processingCount(items: MediaLibraryItem[]): number {
  return items.filter((item) => item.status !== 'completed' && item.status !== 'failed' && item.status !== 'cancelled').length
}

function copyHold(item: MediaLibraryItem): string {
  if (item.reuploadStatus !== 'failed') return LINK_STILL_COPYING
  return item.errorMessage === SOURCE_EXPIRED ? LINK_SOURCE_EXPIRED : LINK_COPY_FAILED
}

async function readyText(publisherId: string, items: MediaLibraryItem[]): Promise<string> {
  const files: { type: string; id: string; url: string }[] = []
  const holds: string[] = []
  for (const item of items) {
    if (typeof item.mediaUrl !== 'string' || item.mediaUrl.trim().length === 0) continue
    if (isProviderMediaHost(item.mediaUrl)) {
      const hold = copyHold(item)
      if (!holds.includes(hold)) holds.push(hold)
      continue
    }
    files.push({ type: item.type, id: item.id, url: await displayUrl(item.mediaUrl, publisherId) })
  }
  const processing = processingCount(items)
  if (files.length === 0) {
    if (holds.length > 0) return holds.join('\n')
    return processing > 0 ? stillProcessingLine(processing) : LINK_NONE
  }
  const ready = formatReadyFilesText(files)
  const extra = [
    ...holds,
    processing > 0 ? stillProcessingLine(processing) : '',
  ].filter(Boolean)
  return extra.length > 0 ? `${ready}\n${extra.join('\n')}` : ready
}

async function mapWithConcurrency<T, R>(items: T[], limit: number, run: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length)
  let next = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next
      next += 1
      const item = items[index]
      if (item === undefined) return
      results[index] = await run(item)
    }
  })
  await Promise.all(workers)
  return results
}

export async function loadGalleryPage(
  publisherId: string,
  input: GalleryPageInput,
  headerStore: Headers | null,
  options?: LoadOptions,
): Promise<GallerySuccess | GalleryFailure> {
  if (await access(publisherId) === 'refused') return { kind: 'refused' }
  const limit = pageLimit(input.limit)
  const type = input.type ?? 'all'
  if (input.cursor && !decodeCursor(input.cursor, galleryFingerprint(type))) return { kind: 'bad_cursor' }

  const params = new URLSearchParams()
  if (input.type) params.set('type', input.type)
  params.set('limit', String(limit))
  params.set('includeFailed', '1')
  if (input.cursor) params.set('cursor', input.cursor)

  const supabase = await createServiceClient()
  let result = await readPublisherMediaLibrary(supabase, publisherId, params)
  if (result.ok) {
    const hadProviderVideo = result.data.items.some((item) => (
      item.type === 'video' && typeof item.mediaUrl === 'string' && isProviderMediaHost(item.mediaUrl)
    ))
    const saved = await storeReachableProviderVideos(supabase, publisherId, result.data.items)
    if (saved.length > 0 || hadProviderVideo) {
      const again = await readPublisherMediaLibrary(supabase, publisherId, params)
      if (again.ok) result = again
    }
  }
  if (!result.ok) {
    if (result.reason === 'server_error') throw new MediaLinkUnavailable()
    return { kind: 'not_found' }
  }

  const budget = { remaining: options?.thumbnailBudget ?? GALLERY_THUMB_BASE64_BUDGET }
  const deadline = Date.now() + GALLERY_THUMB_TIME_BUDGET_MS
  const media = await mapWithConcurrency(
    result.data.items,
    GALLERY_THUMB_CONCURRENCY,
    (item) => mediaForItem(item, headerStore, budget, options?.fetchImpl, true, deadline),
  )
  return fitGalleryResult({
    kind: 'ok',
    text: await readyText(publisherId, result.data.items),
    structuredContent: {
      items: result.data.items.map(structuredItem),
      nextCursor: result.data.nextCursor,
    },
    media: { items: media },
  })
}

type OwnedRow = Record<string, unknown>

function keepOwned(rows: OwnedRow[], publisherId: string, ids: string[]): OwnedRow[] | null {
  const byId = new Map<string, OwnedRow>()
  for (const row of rows) {
    if (row.publisher_id !== publisherId) continue
    if (row.deleted_at) continue
    if (row.status === 'failed') continue
    if (typeof row.id !== 'string' || !ids.includes(row.id)) continue
    byId.set(row.id, row)
  }
  if (ids.some((id) => !byId.has(id))) return null
  return ids.map((id) => byId.get(id) as OwnedRow)
}

async function refreshOwned(
  supabase: ServiceClient,
  publisherId: string,
  requests: GalleryRefreshInput[],
): Promise<MediaLibraryItem[] | null> {
  const idsFor = (type: MediaType) => requests.filter((item) => item.type === type).map((item) => item.id)
  const imageIds = idsFor('image')
  const videoIds = idsFor('video')
  const voiceIds = idsFor('voice')
  const [images, videos, voices] = await Promise.all([
    imageIds.length
      ? supabase.from('ai_image_generations')
        .select('id,publisher_id,prompt,created_at,status,image_url,storage_path,model,source,deleted_at')
        // Match the library reader. thumbnail_url is not a column on this table.
        .in('id', imageIds)
        .eq('publisher_id', publisherId)
      : Promise.resolve({ data: [], error: null }),
    videoIds.length
      ? supabase.from('ai_video_generations')
        .select('id,publisher_id,prompt,negative_prompt,options,created_at,status,video_url,storage_path,storage_provider,duration_sec,credits_refunded,model,source,reupload_status,error_message')
        .in('id', videoIds)
        .eq('publisher_id', publisherId)
      : Promise.resolve({ data: [], error: null }),
    voiceIds.length
      ? supabase.from('ai_voice_generations')
        .select('id,publisher_id,input_text,created_at,status,storage_path,duration_sec,credits_refunded,model,voice_id,voice_label')
        .in('id', voiceIds)
        .eq('publisher_id', publisherId)
      : Promise.resolve({ data: [], error: null }),
  ])
  if (images.error || videos.error || voices.error) throw new MediaLinkUnavailable()

  const imageRows = keepOwned((images.data ?? []) as OwnedRow[], publisherId, imageIds)
  const videoRows = keepOwned((videos.data ?? []) as OwnedRow[], publisherId, videoIds)
  const voiceRows = keepOwned((voices.data ?? []) as OwnedRow[], publisherId, voiceIds)
  if (!imageRows || !videoRows || !voiceRows) return null

  const owner = { id: publisherId }
  const [signedImages, signedVideos] = await Promise.all([
    withStudioImagePlayback(supabase, owner, imageRows as Array<OwnedRow & {
      publisher_id: string
      storage_path?: string | null
      image_url?: string | null
    }>),
    withStudioVideoPlayback(supabase, owner, videoRows as Array<OwnedRow & {
      publisher_id: string
      storage_path?: string | null
      storage_provider?: string | null
      video_url?: string | null
      options?: unknown
    }>),
  ])
  const voicePaths = voiceRows
    .map((row) => (typeof row.storage_path === 'string' ? row.storage_path : null))
    .filter((path): path is string => Boolean(path))
  const signedByPath = new Map<string, string>()
  if (voicePaths.length) {
    const { data } = await supabase.storage.from(AI_VOICE_BUCKET).createSignedUrls(voicePaths, VIDEO_SIGNED_TTL_SECONDS)
    for (const item of data ?? []) {
      if (item.path && item.signedUrl) signedByPath.set(item.path, item.signedUrl)
    }
  }
  const byKey = new Map<string, MediaLibraryItem>()
  for (const row of signedImages) byKey.set(`image:${String(row.id)}`, normalizeImage(row, null))
  for (const row of signedVideos) byKey.set(`video:${String(row.id)}`, normalizeVideo(row, null))
  for (const row of voiceRows) {
    const path = typeof row.storage_path === 'string' ? row.storage_path : null
    byKey.set(`voice:${String(row.id)}`, normalizeVoice(row, null, path ? signedByPath.get(path) ?? null : null))
  }
  const items = requests.map((request) => byKey.get(`${request.type}:${request.id}`))
  if (items.some((item) => !item)) return null
  return items as MediaLibraryItem[]
}

export async function refreshGalleryUrls(
  publisherId: string,
  requests: GalleryRefreshInput[],
  headerStore: Headers | null,
): Promise<GallerySuccess | GalleryFailure> {
  if (await access(publisherId) === 'refused') return { kind: 'refused' }
  const unique: GalleryRefreshInput[] = []
  const seen = new Set<string>()
  for (const request of requests) {
    const key = `${request.type}:${request.id}`
    if (seen.has(key)) continue
    seen.add(key)
    unique.push(request)
  }
  const supabase = await createServiceClient()
  const items = await refreshOwned(supabase, publisherId, unique)
  if (!items) return { kind: 'not_found' }
  const media: GalleryMediaItem[] = []
  for (const item of items) {
    media.push(await mediaForItem(item, headerStore, { remaining: 0 }, undefined, false, Date.now()))
  }
  return {
    kind: 'ok',
    text: await readyText(publisherId, items),
    structuredContent: { items: items.map(structuredItem), nextCursor: null },
    media: { items: media },
  }
}

export function galleryToolResult(page: GallerySuccess) {
  return {
    content: [{ type: 'text' as const, text: page.text }],
    structuredContent: page.structuredContent,
    _meta: { [MEDIA_META_KEY]: page.media },
  }
}

/** Thumbnails only. Signed playback URLs stay off the tool result. */
export async function thumbsForLibraryItems(
  items: MediaLibraryItem[],
  fetchImpl?: PreviewFetch,
): Promise<GalleryMediaItem[]> {
  const budget = { remaining: GALLERY_THUMB_BASE64_BUDGET }
  const deadline = Date.now() + GALLERY_THUMB_TIME_BUDGET_MS
  const media = await mapWithConcurrency(
    items,
    GALLERY_THUMB_CONCURRENCY,
    (item) => mediaForItem(item, null, budget, fetchImpl, true, deadline),
  )
  return media.map((item) => ({
    id: item.id,
    type: item.type,
    ...(item.thumbnail ? { thumbnail: item.thumbnail } : {}),
  }))
}
