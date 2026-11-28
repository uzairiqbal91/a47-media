import type { SupabaseClient } from '@supabase/supabase-js'
import { STORAGE_BUCKET as AI_IMAGE_BUCKET } from '@/lib/ai/ai-image-models'
import { AI_VIDEO_BUCKET, imageObjectPathForSign, videoObjectPathForSign } from '@/lib/storage/studio-signed-playback'
import { ownedStoragePath } from '@/lib/storage/owned-storage-path'
import { isShareCode } from './code'

/** Guardrail 3 (ENG-1203): a visitor's file is signed for 10 minutes (video) or 5 (picture). */
export const SHARED_VIDEO_TTL_SECONDS = 600
export const SHARED_IMAGE_TTL_SECONDS = 300

/**
 * Everything a visitor may learn about a shared item. A fixed list: the prompt, model, settings,
 * owner and every other creation are never read, so they cannot leak.
 */
export type SharedItem = {
  kind: 'video' | 'image'
  title: string
  allowDownload: boolean
  durationSec: number | null
  /** One file, signed for {@link SHARED_VIDEO_TTL_SECONDS} / {@link SHARED_IMAGE_TTL_SECONDS}. */
  fileUrl: string
  fileExpiresAt: string
}

/** The database could not be read. Not an answer about the link: the visitor may try again. */
export class ShareLinkLookupError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ShareLinkLookupError'
  }
}

type LinkRow = {
  owner_id: string
  video_id: string | null
  image_id: string | null
  access: string
  allow_download: boolean
  title: string
  expires_at: string | null
  disabled_at: string | null
}

const LINK_COLUMNS = 'owner_id, video_id, image_id, access, allow_download, title, expires_at, disabled_at'

/**
 * ENG-2465: the link checker. A code becomes ONE signed file of the one creation its row names, or
 * null. Null for every reason (unknown, off, reset, expired, not finished, deleted, not in our
 * storage, owner changed, file outside the owner's folder), so a visitor cannot tell them apart.
 * Re-checked on every call; nothing is cached. Needs the service client: the table has no user grant.
 *
 * Known limits (ENG-2465 review): the status and file path are the owner's to edit (ENG-2367), so an
 * owner can point their own link at another file in their OWN folder, never another account's. The
 * signed address shows the stored path (`{owner id}/{file}`); hiding it needs a copy or a proxy.
 * "Allow download" only drives the download button: the signed file can be saved while it lasts.
 */
export async function resolveShareLink(
  service: SupabaseClient,
  code: unknown,
  now: Date = new Date(),
): Promise<SharedItem | null> {
  if (!isShareCode(code)) return null

  const { data, error } = await service.from('share_links').select(LINK_COLUMNS).eq('code', code).maybeSingle()
  if (error) throw new ShareLinkLookupError(`share link lookup failed: ${error.message}`)
  const link = data as LinkRow | null
  if (!link || link.disabled_at || link.access !== 'anyone_with_link') return null
  if (link.expires_at && Date.parse(link.expires_at) <= now.getTime()) return null

  if (link.video_id && !link.image_id) return sharedVideo(service, link, link.video_id, now)
  if (link.image_id && !link.video_id) return sharedImage(service, link, link.image_id, now)
  return null
}

async function sharedVideo(service: SupabaseClient, link: LinkRow, videoId: string, now: Date): Promise<SharedItem | null> {
  const { data, error } = await service
    .from('ai_video_generations')
    .select('id, publisher_id, status, storage_path, storage_provider, video_url, duration_sec')
    .eq('id', videoId)
    .eq('publisher_id', link.owner_id)
    .maybeSingle()
  if (error) throw new ShareLinkLookupError(`shared video lookup failed: ${error.message}`)
  const video = data as {
    id: string
    publisher_id: string
    status: string
    storage_path: string | null
    storage_provider: string | null
    video_url: string | null
    duration_sec: number | null
  } | null
  if (!video || video.id !== videoId || video.publisher_id !== link.owner_id || video.status !== 'completed') return null
  // TOS clips and anything outside the owner's own folder give no path.
  const path = ownedStoragePath(link.owner_id, videoObjectPathForSign(video))
  if (!path) return null
  const fileUrl = await signOne(service, AI_VIDEO_BUCKET, path, SHARED_VIDEO_TTL_SECONDS)
  if (!fileUrl) return null
  return {
    kind: 'video',
    title: link.title,
    allowDownload: link.allow_download,
    durationSec: typeof video.duration_sec === 'number' ? video.duration_sec : null,
    fileUrl,
    fileExpiresAt: new Date(now.getTime() + SHARED_VIDEO_TTL_SECONDS * 1000).toISOString(),
  }
}

async function sharedImage(service: SupabaseClient, link: LinkRow, imageId: string, now: Date): Promise<SharedItem | null> {
  const { data, error } = await service
    .from('ai_image_generations')
    .select('id, publisher_id, status, storage_path, image_url, deleted_at')
    .eq('id', imageId)
    .eq('publisher_id', link.owner_id)
    .is('deleted_at', null)
    .maybeSingle()
  if (error) throw new ShareLinkLookupError(`shared picture lookup failed: ${error.message}`)
  const image = data as {
    id: string
    publisher_id: string
    status: string
    storage_path: string | null
    image_url: string | null
    deleted_at: string | null
  } | null
  if (!image || image.id !== imageId || image.publisher_id !== link.owner_id || image.deleted_at || image.status !== 'completed') return null
  // Signed as normalized by the whole-path owner check, not the raw stored text.
  const path = ownedStoragePath(link.owner_id, imageObjectPathForSign(image))
  if (!path) return null
  const fileUrl = await signOne(service, AI_IMAGE_BUCKET, path, SHARED_IMAGE_TTL_SECONDS)
  if (!fileUrl) return null
  return {
    kind: 'image',
    title: link.title,
    allowDownload: link.allow_download,
    durationSec: null,
    fileUrl,
    fileExpiresAt: new Date(now.getTime() + SHARED_IMAGE_TTL_SECONDS * 1000).toISOString(),
  }
}

/**
 * Always a signed link: never the stored public address, whatever STUDIO_SIGNED_PLAYBACK says.
 * A missing file opens nothing; storage being unreachable is an error (a retryable 503), not "unavailable".
 */
async function signOne(service: SupabaseClient, bucket: string, path: string, ttlSeconds: number): Promise<string | null> {
  const { data, error } = await service.storage.from(bucket).createSignedUrls([path], ttlSeconds)
  if (error) throw new ShareLinkLookupError(`signing failed: ${error.message}`)
  const item = (data ?? []).find((entry) => entry.path === path)
  return item?.signedUrl && !item.error ? item.signedUrl : null
}
