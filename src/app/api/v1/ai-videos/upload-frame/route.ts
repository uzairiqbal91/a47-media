import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { STORAGE_BUCKET as IMAGE_BUCKET } from '@/lib/ai/ai-image-models'
import { ownAiImageStoragePath, ownAiVideoStoragePath } from '@/lib/ai/upload-url-guard'
import { AUTO_VIDEO_IMAGE_MAX_BYTES } from '@/lib/ai/ai-video-auto-media'
import { HAPPYHORSE_R2V_MAX_REFERENCE_IMAGE_MB } from '@/lib/ai/ai-video-models'
import { studioPublicObjectUrl, studioSignedResponseUrl, VIDEO_SIGNED_TTL_SECONDS } from '@/lib/storage/studio-signed-playback'
import { forbidExternalUser } from '@/lib/workspace/mc-capability-gates'
import { ownedStoragePath } from '@/lib/storage/owned-storage-path'
import { guestCheckResponse } from '@/lib/workspace/access-refusals'
import { checkGuestGeneration } from '@/lib/workspace/guest-own-account'
import { HEIC_TOO_BIG_MESSAGE, HEIC_UPLOAD_MAX_BYTES, HEIC_UNREADABLE_MESSAGE, HeicUnreadable, heicToJpeg, isHeicBytes } from '@/lib/media/heic'
import { looksLikeHeicFile } from '@/lib/media/heic-shared'

const BUCKET = 'ai_videos'
const MAX_FILE_SIZE = 4 * 1024 * 1024   // FormData arm — Vercel body limit
const MAX_SEEDANCE_REFERENCE_SIZE = AUTO_VIDEO_IMAGE_MAX_BYTES
const MAX_HAPPYHORSE_REFERENCE_SIZE = HAPPYHORSE_R2V_MAX_REFERENCE_IMAGE_MB * 1024 * 1024
const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp']
const EXT_MAP: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
}
const signedUploadAttempts = new Map<string, number[]>()
const MAX_SIGNED_IMAGE_UPLOADS_PER_HOUR = 60
const completionAttempts = new Map<string, number[]>()
const MAX_IMAGE_COMPLETIONS_PER_HOUR = 120

function canCreateSignedImageUpload(userId: string): boolean {
  const cutoff = Date.now() - 3_600_000
  const recent = (signedUploadAttempts.get(userId) ?? []).filter(timestamp => timestamp > cutoff)
  signedUploadAttempts.set(userId, recent)
  return recent.length < MAX_SIGNED_IMAGE_UPLOADS_PER_HOUR
}

function recordSignedImageUpload(userId: string): void {
  signedUploadAttempts.set(userId, [...(signedUploadAttempts.get(userId) ?? []), Date.now()])
}

function canCompleteImageUpload(userId: string): boolean {
  const now = Date.now()
  const recent = (completionAttempts.get(userId) ?? []).filter(timestamp => timestamp > now - 3_600_000)
  completionAttempts.set(userId, recent)
  if (recent.length >= MAX_IMAGE_COMPLETIONS_PER_HOUR) return false
  recent.push(now)
  return true
}

// Validate file content via magic bytes — prevents MIME spoofing on public bucket
function detectImageType(buf: Uint8Array): string | null {
  if (buf.length < 12) return null
  if (buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF) return 'image/jpeg'
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47) return 'image/png'
  if (buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46 &&
      buf[8] === 0x57 && buf[9] === 0x45 && buf[10] === 0x42 && buf[11] === 0x50) return 'image/webp'
  return null
}

export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError || !user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const externalDenial = await forbidExternalUser(user.id, 'own_account')
    if (externalDenial) return externalDenial

    if (request.headers.get('content-type')?.includes('application/json')) {
      const body = await request.json().catch(() => null) as Record<string, unknown> | null
      if (body?.action !== undefined) {
        if (body.action !== 'complete') return NextResponse.json({ error: 'Invalid upload action' }, { status: 400 })
        if (body.model !== 'seedance' && body.model !== 'happyhorse-1.1-r2v') {
          return NextResponse.json({ error: 'Invalid upload model' }, { status: 400 })
        }
        const storagePath = typeof body.url === 'string' ? ownAiVideoStoragePath(body.url, user.id) : null
        if (!storagePath || !/\.(?:jpe?g|png|webp)$/i.test(storagePath)) {
          return NextResponse.json({ error: 'Invalid uploaded image' }, { status: 400 })
        }
        if (!canCompleteImageUpload(user.id)) {
          return NextResponse.json({ error: 'Image completion rate limit exceeded (120/hour). Please wait and try again.' }, { status: 429 })
        }
        const maxBytes = body.model === 'happyhorse-1.1-r2v' ? MAX_HAPPYHORSE_REFERENCE_SIZE : MAX_SEEDANCE_REFERENCE_SIZE
        const maxLabel = body.model === 'happyhorse-1.1-r2v' ? HAPPYHORSE_R2V_MAX_REFERENCE_IMAGE_MB : 10
        const serviceClient = await createServiceClient()
        const { data: uploaded, error: downloadError } = await serviceClient.storage.from(BUCKET).download(storagePath)
        if (downloadError || !uploaded) return NextResponse.json({ error: 'Uploaded image not found' }, { status: 404 })
        if (uploaded.size <= 0 || uploaded.size > maxBytes) {
          return NextResponse.json({ error: `File must be ${maxLabel} MB or smaller` }, { status: 400 })
        }
        if (!detectImageType(new Uint8Array(await uploaded.arrayBuffer()))) {
          return NextResponse.json({ error: 'File content does not match a supported image format' }, { status: 400 })
        }
        return NextResponse.json({
          url: await studioSignedResponseUrl(serviceClient, BUCKET, storagePath, VIDEO_SIGNED_TTL_SECONDS),
        })
      }
      if (body?.model === 'happyhorse-1.1-r2v' || body?.model === 'seedance') {
        const maxBytes = body.model === 'happyhorse-1.1-r2v'
          ? MAX_HAPPYHORSE_REFERENCE_SIZE
          : MAX_SEEDANCE_REFERENCE_SIZE
        const maxLabel = body.model === 'happyhorse-1.1-r2v' ? HAPPYHORSE_R2V_MAX_REFERENCE_IMAGE_MB : 10
        if (!canCreateSignedImageUpload(user.id)) {
          return NextResponse.json({ error: 'Upload rate limit exceeded (60/hour). Please wait and try again.' }, { status: 429 })
        }
        if (typeof body.contentType === 'string' && looksLikeHeicFile({ type: body.contentType })) {
          // Storage never takes HEIC: the client sends a HEIC photo as a form upload, converted here.
          return NextResponse.json({ error: 'Send a HEIC photo as a file upload so it can be converted to JPEG.' }, { status: 400 })
        }
        if (typeof body.contentType !== 'string' || !ALLOWED_TYPES.includes(body.contentType)) {
          return NextResponse.json({ error: 'File must be JPEG, PNG, or WebP.' }, { status: 400 })
        }
        if (typeof body.fileSize !== 'number' || !Number.isFinite(body.fileSize)
          || body.fileSize <= 0 || body.fileSize > maxBytes) {
          return NextResponse.json({ error: `File must be ${maxLabel} MB or smaller` }, { status: 400 })
        }

        const ext = EXT_MAP[body.contentType] || 'jpg'
        const storagePath = `${user.id}/uploads/reference-${Date.now()}.${ext}`
        const serviceClient = await createServiceClient()
        const { data: signedData, error: signError } = await serviceClient.storage
          .from(BUCKET)
          .createSignedUploadUrl(storagePath)
        if (signError || !signedData) {
          console.error('[Upload Frame] Failed to create signed URL:', signError?.message)
          return NextResponse.json({ error: 'Failed to create upload URL' }, { status: 500 })
        }
        recordSignedImageUpload(user.id)
        return NextResponse.json({
          signedUrl: signedData.signedUrl,
          // Complete the direct upload before requesting its signed read URL.
          publicUrl: studioPublicObjectUrl(BUCKET, storagePath),
        })
      }
      if (!body || typeof body.sourceImageId !== 'string') {
        return NextResponse.json({ error: 'Invalid source image' }, { status: 400 })
      }
      const guestDenial = guestCheckResponse(await checkGuestGeneration(await createServiceClient(), user.id, 'ai_image_generations', body.sourceImageId))
      if (guestDenial) return guestDenial
      const { data: image, error } = await supabase
        .from('ai_image_generations')
        .select('image_url, storage_path')
        .eq('id', body.sourceImageId)
        .eq('publisher_id', user.id)
        .is('deleted_at', null)
        .maybeSingle()
      if (error) return NextResponse.json({ error: 'Failed to load source image' }, { status: 500 })
      const stored = typeof image?.storage_path === 'string' ? image.storage_path.trim() : ''
      // ENG-2367: `storage_path` is the owner's to edit, so the whole path is checked, not only its first folder.
      const sourcePath = ownedStoragePath(user.id, stored)
        ?? (image?.image_url ? ownAiImageStoragePath(image.image_url, user.id) : null)
      if (!sourcePath) return NextResponse.json({ error: 'Source image not found' }, { status: 404 })

      const serviceClient = await createServiceClient()
      const { data: source, error: downloadError } = await serviceClient.storage.from(IMAGE_BUCKET).download(sourcePath)
      if (downloadError || !source) return NextResponse.json({ error: 'Failed to load source image' }, { status: 500 })
      const bytes = new Uint8Array(await source.arrayBuffer())
      const detectedType = detectImageType(bytes)
      if (!detectedType) return NextResponse.json({ error: 'Source image format is not supported' }, { status: 400 })

      const ext = EXT_MAP[detectedType] || 'jpg'
      const fileName = `${user.id}/uploads/${Date.now()}.${ext}`
      const { error: uploadError } = await serviceClient.storage.from(BUCKET).upload(fileName, bytes, { contentType: detectedType, upsert: false })
      if (uploadError) return NextResponse.json({ error: 'Failed to upload image' }, { status: 500 })
      return NextResponse.json({
        url: await studioSignedResponseUrl(serviceClient, BUCKET, fileName, VIDEO_SIGNED_TTL_SECONDS),
      })
    }

    const formData = await request.formData()
    const file = formData.get('file') as File | null
    if (!file) return NextResponse.json({ error: 'No file provided' }, { status: 400 })

    // ENG-1117: a HEIC photo (iPhone's default) is converted to JPEG here and only the JPEG is kept.
    const heic = looksLikeHeicFile(file)
    if (!heic && !ALLOWED_TYPES.includes(file.type)) {
      return NextResponse.json({ error: 'File must be JPEG, PNG, WebP, or HEIC.' }, { status: 400 })
    }

    if (file.size > (heic ? HEIC_UPLOAD_MAX_BYTES : MAX_FILE_SIZE)) {
      return NextResponse.json({ error: heic ? HEIC_TOO_BIG_MESSAGE : 'File must be under 4 MB' }, { status: 400 })
    }

    let uint8Array = new Uint8Array(await file.arrayBuffer())
    if (isHeicBytes(uint8Array)) {
      try {
        uint8Array = new Uint8Array((await heicToJpeg(uint8Array)).bytes)
      } catch (error) {
        if (error instanceof HeicUnreadable) return NextResponse.json({ error: error.message }, { status: 400 })
        throw error
      }
    }

    // Validate actual file content matches claimed type (prevents stored XSS via MIME spoofing)
    const detectedType = detectImageType(uint8Array)
    if (!detectedType) {
      return NextResponse.json({ error: heic ? HEIC_UNREADABLE_MESSAGE : 'File content does not match a supported image format' }, { status: 400 })
    }

    const serviceClient = await createServiceClient()
    const ext = EXT_MAP[detectedType] || 'jpg'
    // Full UUID as first segment satisfies storage RLS policy: (foldername(name))[1] = auth.uid()
    const fileName = `${user.id}/uploads/${Date.now()}.${ext}`

    const { error: uploadError } = await serviceClient.storage
      .from(BUCKET)
      .upload(fileName, uint8Array, { contentType: detectedType, upsert: false })

    if (uploadError) {
      console.error('[Upload Frame] Supabase upload failed:', uploadError.message)
      return NextResponse.json({ error: 'Failed to upload image' }, { status: 500 })
    }

    return NextResponse.json({
      url: await studioSignedResponseUrl(serviceClient, BUCKET, fileName, VIDEO_SIGNED_TTL_SECONDS),
    })
  } catch (error) {
    console.error('[Upload Frame] Error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
