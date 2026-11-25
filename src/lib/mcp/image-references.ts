import { z } from 'zod'
import {
  AI_IMAGE_MODELS,
  MAX_REFERENCE_IMAGES,
  STORAGE_BUCKET as AI_IMAGE_BUCKET,
  maxReferenceImagesFor,
  type ChoosableImageModelId,
} from '@/lib/ai/ai-image-models'
import { isOwnStudioImageReferenceUrl } from '@/lib/ai/upload-url-guard'
import { publicUploadUrl, referenceLibraryFrom, type ReferenceLibrary } from '@/lib/mcp/video-references'
import { createServiceClient } from '@/lib/supabase/server'
import { ownedStoragePath } from '@/lib/storage/owned-storage-path'
import { checkGuestGeneration } from '@/lib/workspace/guest-own-account'

export const IMAGE_REFERENCE_NOT_IN_LIBRARY = 'That file is not in this library.'
export const REFERENCE_NOT_READY = 'That file is not ready to use as a reference.'
const REFERENCE_BAD_TYPE = 'That file type cannot be used as a reference.'
const REFERENCE_COPY_FAILED = 'That file could not be used as a reference.'
const REFERENCE_READ_FAILED = 'Could not read that library file. Try again.'

const IMAGE_EXT = new Set(['jpg', 'jpeg', 'png', 'webp'])

export const mcpImageReferenceSchema = z.strictObject({
  id: z.uuid(),
})

export const mcpImageReferencesSchema = z.array(mcpImageReferenceSchema).max(MAX_REFERENCE_IMAGES)

type ImageLibraryRow = {
  id: string
  status: string
  storagePath: string | null
  deleted: boolean
}

export type ImageReferenceLibrary = {
  images: (publisherId: string, ids: string[]) => Promise<ImageLibraryRow[] | 'error'>
  copyToUploads: ReferenceLibrary['copyToUploads']
}

type ServiceClient = Awaited<ReturnType<typeof createServiceClient>>

export function imageReferenceCapMessage(model: ChoosableImageModelId): string {
  const max = maxReferenceImagesFor(model)
  return `${AI_IMAGE_MODELS[model].label} allows ${max} reference images.`
}

export function parseMcpImageReferences(
  value: unknown,
): { error: string } | { references: { id: string }[] } {
  if (value === undefined) return { references: [] }
  const parsed = mcpImageReferencesSchema.safeParse(value)
  if (!parsed.success) return { error: imageReferenceInputError(parsed.error) }
  return { references: parsed.data }
}

function imageReferenceInputError(error: z.ZodError): string {
  if (error.issues.some((issue) => issue.code === 'unrecognized_keys')) {
    return 'A reference is a library id.'
  }
  if (error.issues.some((issue) => issue.code === 'too_big')) {
    return `${MAX_REFERENCE_IMAGES} reference images is the maximum.`
  }
  return 'That reference id is not valid.'
}

export function ownedImagePath(publisherId: string, storagePath: string | null): string | null {
  return ownedStoragePath(publisherId, storagePath)
}

function extensionOf(path: string): string | null {
  const ext = path.split('.').pop()?.toLowerCase() ?? ''
  return IMAGE_EXT.has(ext) ? ext : null
}

function rowsFrom(data: unknown): ImageLibraryRow[] {
  if (!Array.isArray(data)) return []
  return data.flatMap((entry) => {
    if (!entry || typeof entry !== 'object') return []
    const row = entry as Record<string, unknown>
    if (typeof row.id !== 'string') return []
    return [{
      id: row.id,
      status: typeof row.status === 'string' ? row.status : '',
      storagePath: typeof row.storage_path === 'string' ? row.storage_path : null,
      deleted: row.deleted_at != null,
    }]
  })
}

async function readOwnedImages(
  client: ServiceClient,
  publisherId: string,
  ids: string[],
): Promise<ImageLibraryRow[] | 'error'> {
  const { data, error } = await client
    .from('ai_image_generations')
    .select('id,status,storage_path,deleted_at')
    .in('id', ids)
    .eq('publisher_id', publisherId)
  if (error) return 'error'
  return rowsFrom(data)
}

export function imageReferenceLibraryFrom(client: ServiceClient): ImageReferenceLibrary {
  return {
    images: (publisherId, ids) => readOwnedImages(client, publisherId, ids),
    copyToUploads: referenceLibraryFrom(client).copyToUploads,
  }
}

/**
 * Copies owned completed images into `ai_videos/{publisher}/uploads/` and returns
 * URLs the image route will accept. A missing or foreign id stops before any copy.
 */
export async function resolveMcpImageReferencesWith(
  publisherId: string,
  ids: readonly string[],
  library: ImageReferenceLibrary,
): Promise<{ ok: true; urls: string[] } | { ok: false; message: string }> {
  if (ids.length === 0) return { ok: true, urls: [] }
  const rows = await library.images(publisherId, [...new Set(ids)])
  if (rows === 'error') return { ok: false, message: REFERENCE_READ_FAILED }
  const byId = new Map(rows.map((row) => [row.id, row]))
  const urls: string[] = []
  for (const id of ids) {
    const row = byId.get(id)
    if (!row || row.deleted) return { ok: false, message: IMAGE_REFERENCE_NOT_IN_LIBRARY }
    if (row.status !== 'completed') return { ok: false, message: REFERENCE_NOT_READY }
    const path = ownedImagePath(publisherId, row.storagePath)
    if (!path) return { ok: false, message: REFERENCE_NOT_READY }
    const ext = extensionOf(path)
    if (!ext) return { ok: false, message: REFERENCE_BAD_TYPE }
    const objectPath = `${publisherId}/uploads/mcp-img-${id}.${ext}`
    const copied = await library.copyToUploads(
      publisherId,
      { bucket: AI_IMAGE_BUCKET, path },
      objectPath,
    )
    if (!copied) return { ok: false, message: REFERENCE_COPY_FAILED }
    const url = publicUploadUrl(objectPath)
    if (!url || !isOwnStudioImageReferenceUrl(url, publisherId)) {
      return { ok: false, message: REFERENCE_COPY_FAILED }
    }
    urls.push(url)
  }
  return { ok: true, urls }
}

export async function resolveMcpImageReferences(
  publisherId: string,
  ids: readonly string[],
): Promise<{ ok: true; urls: string[] } | { ok: false; message: string }> {
  const client = await createServiceClient()
  // ENG-2365: a guest's own picture filed under a brand they only review is that brand's now.
  const guest = await checkGuestGeneration(client, publisherId, 'ai_image_generations', ids)
  if (guest !== 'clear') return { ok: false, message: guest === 'unknown' ? REFERENCE_READ_FAILED : IMAGE_REFERENCE_NOT_IN_LIBRARY }
  return resolveMcpImageReferencesWith(publisherId, ids, imageReferenceLibraryFrom(client))
}
