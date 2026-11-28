import { AI_VIDEO_MODELS, isSeedance2, isValidModelId } from '@/lib/ai/ai-video-models'
import { AI_VOICE_BUCKET } from '@/lib/ai/ai-voice-models'
import { STORAGE_BUCKET as AI_IMAGE_BUCKET } from '@/lib/ai/ai-image-models'
import { isOwnSupabaseUpload } from '@/lib/ai/upload-url-guard'
import { createServiceClient } from '@/lib/supabase/server'
import {
  referenceCapsForModel,
  type McpVideoReferenceRole,
} from '@/lib/mcp/video-catalog'
import { ownedStoragePath } from '@/lib/storage/owned-storage-path'
import { checkGuestGeneration } from '@/lib/workspace/guest-own-account'

const VIDEO_BUCKET = 'ai_videos'
/** ENG-2124: the most the copy fallback holds in memory. Larger files are refused from their listed size. */
export const REFERENCE_COPY_MAX_BYTES = 80 * 1024 * 1024
const SAFE_EXT = new Set(['jpg', 'jpeg', 'png', 'webp', 'mp4', 'mov', 'mp3', 'wav', 'm4a'])

type LibraryRow = {
  id: string
  storagePath: string | null
  durationSec: number | null
  unusable: boolean
}

export type ReferenceLibrary = {
  images: (publisherId: string, ids: string[]) => Promise<LibraryRow[] | 'error'>
  videos: (publisherId: string, ids: string[]) => Promise<LibraryRow[] | 'error'>
  audios: (publisherId: string, ids: string[]) => Promise<LibraryRow[] | 'error'>
  copyToUploads: (
    publisherId: string,
    source: { bucket: string; path: string },
    destPath: string,
  ) => Promise<boolean>
}

type AskedReference = { id: string; role: McpVideoReferenceRole }

function mediaForRole(role: McpVideoReferenceRole): 'image' | 'video' | 'audio' {
  if (role === 'reference_video') return 'video'
  if (role === 'reference_audio') return 'audio'
  return 'image'
}

function ownedPath(publisherId: string, storagePath: string | null): string | null {
  return ownedStoragePath(publisherId, storagePath)
}

function extensionOf(path: string): string | null {
  const ext = path.split('.').pop()?.toLowerCase() ?? ''
  return SAFE_EXT.has(ext) ? ext : null
}

export function publicUploadUrl(objectPath: string): string | null {
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, '')
  if (!base) return null
  return `${base}/storage/v1/object/public/ai_videos/${objectPath}`
}

/**
 * ENG-2426: path BytePlus face library keys on.
 * Brand story photos (`product-references/brand-{uuid}.ext`) copy to a stable
 * `uploads/brand-ref-{uuid}.ext` so Run now reuses the same face asset. Other
 * library ids keep the existing mcp-ref-{id} copy.
 */
export function uploadObjectPathForReference(
  publisherId: string,
  referenceId: string,
  storagePath: string,
  ext: string,
): string {
  const brand = storagePath.match(/(?:^|\/)product-references\/brand-([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\.[^.]+$/i)
  if (brand?.[1]) return `${publisherId}/uploads/brand-ref-${brand[1]}.${ext}`
  return `${publisherId}/uploads/mcp-ref-${referenceId}.${ext}`
}

/** Seedance and MiniMax H3 read one `references` list; the rest read named frame fields. */
function takesReferenceList(modelId: string): boolean {
  return isValidModelId(modelId)
    && (isSeedance2(modelId) || AI_VIDEO_MODELS[modelId].provider === 'minimax')
}

/** DashScope (Wan, HappyHorse) reads its start frame from `imgUrl`, not `firstFrameUrl` (ENG-2453). */
export function firstFrameOption(modelId: string, url: string): Record<string, string> {
  const dashscope = isValidModelId(modelId) && AI_VIDEO_MODELS[modelId].provider === 'dashscope'
  return dashscope ? { imgUrl: url } : { firstFrameUrl: url }
}

function optionsFromResolved(
  modelId: string,
  resolved: { role: McpVideoReferenceRole; url: string; durationSec?: number }[],
): Record<string, unknown> {
  if (takesReferenceList(modelId)) {
    return {
      references: resolved.map((reference) => ({
        type: mediaForRole(reference.role),
        url: reference.url,
        role: reference.role,
        ...(reference.durationSec !== undefined ? { durationSec: reference.durationSec } : {}),
      })),
    }
  }
  const first = resolved.find((reference) => reference.role === 'first_frame')
  const last = resolved.find((reference) => reference.role === 'last_frame')
  const images = resolved.filter((reference) => reference.role === 'reference_image')
  return {
    ...(first ? firstFrameOption(modelId, first.url) : {}),
    ...(last ? { lastFrameUrl: last.url } : {}),
    ...(images.length > 0 ? { referenceImageUrls: images.map((reference) => reference.url) } : {}),
  }
}

/**
 * Turns owned library ids into `ai_videos/{publisher}/uploads/` URLs.
 * A missing or foreign id returns before any storage read.
 */
export async function resolveMcpVideoReferencesWith(
  publisherId: string,
  references: readonly AskedReference[],
  modelId: string,
  library: ReferenceLibrary,
): Promise<{ ok: true; options: Record<string, unknown> } | { ok: false; message: string }> {
  if (references.length === 0) return { ok: true, options: {} }
  const caps = referenceCapsForModel(modelId)
  const ids = [...new Set(references.map((reference) => reference.id))]
  const [images, videos, audios] = await Promise.all([
    library.images(publisherId, ids),
    library.videos(publisherId, ids),
    library.audios(publisherId, ids),
  ])
  if (images === 'error' || videos === 'error' || audios === 'error') {
    return { ok: false, message: 'Could not read that library file. Try again.' }
  }
  const byKind = {
    image: new Map(images.filter((row) => !row.unusable).map((row) => [row.id, row])),
    video: new Map(videos.filter((row) => !row.unusable).map((row) => [row.id, row])),
    audio: new Map(audios.filter((row) => !row.unusable).map((row) => [row.id, row])),
  }
  const resolved: { role: McpVideoReferenceRole; url: string; durationSec?: number }[] = []
  for (const reference of references) {
    const media = mediaForRole(reference.role)
    const cap = caps.find((item) => item.role === reference.role)
    if (!cap || cap.media !== media) {
      return { ok: false, message: 'That reference role is not available for this model.' }
    }
    const row = byKind[media].get(reference.id)
    if (!row) return { ok: false, message: 'That file is not in this library.' }
    const path = ownedPath(publisherId, row.storagePath)
    if (!path) return { ok: false, message: 'That file is not ready to use as a reference.' }
    const ext = extensionOf(path)
    if (!ext) return { ok: false, message: 'That file type cannot be used as a reference.' }
    let objectPath = path
    const alreadyUpload = media === 'video' && path.startsWith(`${publisherId}/uploads/`)
    if (!alreadyUpload) {
      const bucket = media === 'image' ? AI_IMAGE_BUCKET : media === 'audio' ? AI_VOICE_BUCKET : VIDEO_BUCKET
      objectPath = uploadObjectPathForReference(publisherId, reference.id, path, ext)
      const copied = await library.copyToUploads(publisherId, { bucket, path }, objectPath)
      if (!copied) return { ok: false, message: 'That file could not be used as a reference.' }
    }
    const url = publicUploadUrl(objectPath)
    if (!url || !isOwnSupabaseUpload(url, publisherId)) {
      return { ok: false, message: 'That file could not be used as a reference.' }
    }
    if (reference.role === 'reference_video') {
      if (row.durationSec === null) {
        return { ok: false, message: 'That video has no duration, so it cannot be priced.' }
      }
      resolved.push({ role: reference.role, url, durationSec: row.durationSec })
      continue
    }
    resolved.push({ role: reference.role, url })
  }
  return { ok: true, options: optionsFromResolved(modelId, resolved) }
}

type ServiceClient = Awaited<ReturnType<typeof createServiceClient>>

function positiveSeconds(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null
}

/** Many finished clips (e.g. 480p Cyber casting takes) have no `duration_sec`; their asked length is in `options.duration`. */
function durationFrom(row: Record<string, unknown>): number | null {
  const options = row.options && typeof row.options === 'object' ? row.options as Record<string, unknown> : null
  return positiveSeconds(row.duration_sec) ?? positiveSeconds(options?.duration)
}

function rowsFrom(data: unknown): LibraryRow[] {
  if (!Array.isArray(data)) return []
  return data.flatMap((entry) => {
    if (!entry || typeof entry !== 'object') return []
    const row = entry as Record<string, unknown>
    if (typeof row.id !== 'string') return []
    return [{
      id: row.id,
      storagePath: typeof row.storage_path === 'string' ? row.storage_path : null,
      durationSec: durationFrom(row),
      unusable: row.deleted_at != null || row.status !== 'completed',
    }]
  })
}

async function readOwned(
  client: ServiceClient,
  table: 'ai_image_generations' | 'ai_video_generations' | 'ai_voice_generations',
  publisherId: string,
  ids: string[],
  columns: string,
): Promise<LibraryRow[] | 'error'> {
  const { data, error } = await client.from(table).select(columns).in('id', ids).eq('publisher_id', publisherId)
  if (error) return 'error'
  return rowsFrom(data)
}

/** The stored size, or undefined when it cannot be read (a storage API without object info, or a failed read). */
async function listedSize(client: ServiceClient, source: { bucket: string; path: string }): Promise<number | undefined> {
  try {
    const size = (await client.storage.from(source.bucket).info(source.path)).data?.size
    return typeof size === 'number' ? size : undefined
  } catch (error) {
    console.warn('[mcp/video-references] stored size could not be read', error instanceof Error ? error.message : 'unknown')
    return undefined
  }
}

export function referenceLibraryFrom(client: ServiceClient): ReferenceLibrary {
  return {
    images: (publisherId, ids) => readOwned(
      client,
      'ai_image_generations',
      publisherId,
      ids,
      'id,publisher_id,status,storage_path,deleted_at',
    ),
    videos: (publisherId, ids) => readOwned(
      client,
      'ai_video_generations',
      publisherId,
      ids,
      'id,publisher_id,status,storage_path,duration_sec,options',
    ),
    audios: (publisherId, ids) => readOwned(
      client,
      'ai_voice_generations',
      publisherId,
      ids,
      'id,publisher_id,status,storage_path,duration_sec',
    ),
    copyToUploads: async (_publisherId, source, destPath) => {
      const uploads = client.storage.from(VIDEO_BUCKET)
      // The copy is named per library id and its source never changes, so an earlier copy is reused.
      if ((await uploads.exists(destPath)).data) return true
      // Server-side copy: a reference clip is never held in this function's memory.
      const copied = await client.storage.from(source.bucket).copy(source.path, destPath, { destinationBucket: VIDEO_BUCKET })
      if (!copied.error) return true
      if ((await uploads.exists(destPath)).data) return true
      const listed = await listedSize(client, source)
      if (typeof listed !== 'number' || listed <= 0 || listed > REFERENCE_COPY_MAX_BYTES) return false
      const downloaded = await client.storage.from(source.bucket).download(source.path)
      if (downloaded.error || !downloaded.data) return false
      const uploaded = await uploads.upload(destPath, downloaded.data, { upsert: true })
      return !uploaded.error
    },
  }
}

export async function resolveMcpVideoReferences(
  publisherId: string,
  references: readonly AskedReference[],
  modelId: string,
): Promise<{ ok: true; options: Record<string, unknown> } | { ok: false; message: string }> {
  const client = await createServiceClient()
  // ENG-2365: a guest's own file filed under a brand they only review is that brand's now.
  const ids = references.map((reference) => reference.id)
  for (const table of ['ai_image_generations', 'ai_video_generations'] as const) {
    const guest = await checkGuestGeneration(client, publisherId, table, ids)
    if (guest === 'unknown') return { ok: false, message: 'Could not read that library file. Try again.' }
    if (guest === 'refused') return { ok: false, message: 'That file is not in this library.' }
  }
  return resolveMcpVideoReferencesWith(publisherId, references, modelId, referenceLibraryFrom(client))
}
