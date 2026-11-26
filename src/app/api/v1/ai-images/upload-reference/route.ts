/**
 * Upload a reference image for image-to-image generation.
 */

import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { MAX_REFERENCE_IMAGE_SIZE, ACCEPTED_IMAGE_TYPES, STORAGE_BUCKET } from '@/lib/ai/ai-image-models'
import { ownAiImageStoragePath } from '@/lib/ai/upload-url-guard'
import { IMAGE_SIGNED_TTL_SECONDS, studioSignedResponseUrl } from '@/lib/storage/studio-signed-playback'
import { forbidExternalUser } from '@/lib/workspace/mc-capability-gates'
import { ownedStoragePath } from '@/lib/storage/owned-storage-path'
import { guestCheckResponse } from '@/lib/workspace/access-refusals'
import { checkGuestGeneration } from '@/lib/workspace/guest-own-account'
import { HEIC_TOO_BIG_MESSAGE, HEIC_UPLOAD_MAX_BYTES, HeicUnreadable, heicToJpeg } from '@/lib/media/heic'
import { looksLikeHeicFile } from '@/lib/media/heic-shared'

export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    const externalDenial = await forbidExternalUser(user.id, 'own_account')
    if (externalDenial) return externalDenial

    if (request.headers.get('content-type')?.includes('application/json')) {
      const body = await request.json().catch(() => null) as { sourceImageId?: unknown } | null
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
      if (!sourcePath) {
        return NextResponse.json({ error: 'Source image not found' }, { status: 404 })
      }
      const serviceClient = await createServiceClient()
      return NextResponse.json({
        url: await studioSignedResponseUrl(serviceClient, STORAGE_BUCKET, sourcePath, IMAGE_SIGNED_TTL_SECONDS),
      })
    }

    const formData = await request.formData()
    const file = formData.get('file') as File | null
    if (!file) {
      return NextResponse.json({ error: 'No file provided' }, { status: 400 })
    }

    // ENG-1117: a HEIC photo (iPhone's default) is converted to JPEG and only the JPEG is kept.
    const heic = looksLikeHeicFile(file)
    if (!heic && !ACCEPTED_IMAGE_TYPES.includes(file.type)) {
      return NextResponse.json({ error: 'Only JPEG, PNG, WebP, and HEIC images are accepted' }, { status: 400 })
    }

    if (file.size > (heic ? HEIC_UPLOAD_MAX_BYTES : MAX_REFERENCE_IMAGE_SIZE)) {
      return NextResponse.json({ error: heic ? HEIC_TOO_BIG_MESSAGE : 'Reference image must be 10MB or smaller' }, { status: 400 })
    }

    let bytes = new Uint8Array(await file.arrayBuffer())
    let contentType = file.type
    if (heic) {
      try {
        bytes = new Uint8Array((await heicToJpeg(bytes)).bytes)
      } catch (error) {
        if (error instanceof HeicUnreadable) return NextResponse.json({ error: error.message }, { status: 400 })
        throw error
      }
      contentType = 'image/jpeg'
    }
    const ext = contentType.includes('jpeg') ? 'jpg' : contentType.includes('webp') ? 'webp' : 'png'
    const storagePath = `${user.id}/ref_${Date.now()}.${ext}`

    const serviceClient = await createServiceClient()
    const { error: uploadError } = await serviceClient.storage
      .from(STORAGE_BUCKET)
      .upload(storagePath, bytes, {
        contentType,
        upsert: false,
      })

    if (uploadError) {
      console.error('[AI Images] Reference upload failed:', uploadError)
      return NextResponse.json({ error: 'Upload failed' }, { status: 500 })
    }

    return NextResponse.json({
      url: await studioSignedResponseUrl(serviceClient, STORAGE_BUCKET, storagePath, IMAGE_SIGNED_TTL_SECONDS),
    })
  } catch (error) {
    console.error('[AI Images] Upload error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
