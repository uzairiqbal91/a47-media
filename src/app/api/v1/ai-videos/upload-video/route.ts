import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { copyOwnVideoToUploads } from '@/lib/ai/copy-own-video-reference'
import { studioPublicObjectUrl, studioSignedResponseUrl, VIDEO_SIGNED_TTL_SECONDS } from '@/lib/storage/studio-signed-playback'
import { forbidExternalUser } from '@/lib/workspace/mc-capability-gates'

/**
 * Video upload for Seedance 2.0 multimodal references.
 * Uses Supabase signed upload URLs to bypass Vercel's 4.5MB body limit.
 *
 * Flow:
 * 1. Client POST here with { fileSize, contentType }
 * 2. Server validates + creates signed upload URL
 * 3. Client uploads directly to Supabase using signed URL (bucket file_size_limit
 *    enforces the real size cap server-side — see 20260415_ai_videos_bucket_limits.sql)
 * 4. Client uses the returned playback URL as a reference in the generation request
 */

const BUCKET = 'ai_videos'
const MAX_VIDEO_SIZE = 50 * 1024 * 1024  // 50MB — BytePlus limit (also enforced by bucket policy)
const ALLOWED_VIDEO_TYPES = ['video/mp4', 'video/quicktime']
const EXT_MAP: Record<string, string> = {
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
}

// In-memory rate limiter — resets on deploy, acceptable for v1.
// Bypasses Vercel's 4.5MB body limit via signed URLs, so we need an
// explicit cap to prevent abuse from authenticated users.
const uploadRateLimit = new Map<string, number[]>()
const MAX_UPLOADS_PER_HOUR = parseInt(process.env.MAX_VIDEO_UPLOADS_PER_HOUR || '60', 10)

function checkRateLimit(userId: string): boolean {
  const now = Date.now()
  const hourAgo = now - 3_600_000
  const attempts = (uploadRateLimit.get(userId) || []).filter(t => t > hourAgo)
  uploadRateLimit.set(userId, attempts)
  return attempts.length < MAX_UPLOADS_PER_HOUR
}

function recordAttempt(userId: string): void {
  const attempts = uploadRateLimit.get(userId) || []
  attempts.push(Date.now())
  uploadRateLimit.set(userId, attempts)
}

export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError || !user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const externalDenial = await forbidExternalUser(user.id, 'own_account')
    if (externalDenial) return externalDenial

    if (!checkRateLimit(user.id)) {
      return NextResponse.json(
        { error: `Upload rate limit exceeded (${MAX_UPLOADS_PER_HOUR}/hour). Please wait and try again.` },
        { status: 429 }
      )
    }

    const body = await request.json()
    const { fileSize, contentType, sourceVideoId } = body as Record<string, unknown>

    // ENG-1245: a clip made on the board, copied into uploads so it can be a reference video.
    if (typeof sourceVideoId === 'string') {
      const serviceClient = await createServiceClient()
      const copied = await copyOwnVideoToUploads({
        supabase,
        service: serviceClient,
        userId: user.id,
        generationId: sourceVideoId,
      })
      if (!copied.ok) return NextResponse.json({ error: copied.error }, { status: copied.status })
      return NextResponse.json({
        url: await studioSignedResponseUrl(serviceClient, BUCKET, copied.path, VIDEO_SIGNED_TTL_SECONDS),
        durationSec: copied.durationSec,
      })
    }

    if (!contentType || typeof contentType !== 'string' || !ALLOWED_VIDEO_TYPES.includes(contentType)) {
      return NextResponse.json({ error: 'File must be MP4 or MOV' }, { status: 400 })
    }

    if (!fileSize || typeof fileSize !== 'number' || fileSize > MAX_VIDEO_SIZE) {
      return NextResponse.json({ error: 'File must be under 50 MB' }, { status: 400 })
    }

    if (fileSize < 1000) {
      return NextResponse.json({ error: 'File is too small to be a valid video' }, { status: 400 })
    }

    const ext = EXT_MAP[contentType] || 'mp4'
    const storagePath = `${user.id}/uploads/video-${Date.now()}.${ext}`

    const serviceClient = await createServiceClient()

    const { data: signedData, error: signError } = await serviceClient.storage
      .from(BUCKET)
      .createSignedUploadUrl(storagePath)

    if (signError || !signedData) {
      console.error('[Upload Video] Failed to create signed URL:', signError?.message)
      return NextResponse.json({ error: 'Failed to create upload URL' }, { status: 500 })
    }

    recordAttempt(user.id)

    return NextResponse.json({
      signedUrl: signedData.signedUrl,
      token: signedData.token,
      path: storagePath,
      // Object is not uploaded yet — createSignedUrls would 500. Public-shaped until PR-C.
      publicUrl: studioPublicObjectUrl(BUCKET, storagePath),
    })
  } catch (error) {
    console.error('[Upload Video] Error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
