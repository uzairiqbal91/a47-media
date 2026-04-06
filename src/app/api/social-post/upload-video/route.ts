import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'

export const maxDuration = 30

const MAX_SIZE_BYTES = 50 * 1024 * 1024 // 50MB
const ALLOWED_TYPES = ['video/mp4', 'video/quicktime', 'video/webm']
const BUCKET = 'ai_videos'

/**
 * POST /api/social-post/upload-video
 *
 * Returns a signed upload URL so the client can upload the video directly
 * to Supabase storage (bypassing the 4.5MB Vercel API route body limit).
 *
 * Request body: { fileName: string, fileType: string, fileSize: number }
 * Response:     { signedUrl: string, publicUrl: string, storagePath: string }
 */
export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { fileName, fileType, fileSize } = await request.json()

    if (!fileName || !fileType || !fileSize) {
      return NextResponse.json({ error: 'Missing fileName, fileType, or fileSize' }, { status: 400 })
    }

    if (!ALLOWED_TYPES.includes(fileType)) {
      return NextResponse.json(
        { error: `Invalid file type. Allowed: ${ALLOWED_TYPES.join(', ')}` },
        { status: 400 },
      )
    }

    if (fileSize > MAX_SIZE_BYTES) {
      return NextResponse.json(
        { error: `File too large. Maximum size: ${MAX_SIZE_BYTES / 1024 / 1024}MB` },
        { status: 400 },
      )
    }

    // Determine file extension from type
    const ext = fileType === 'video/quicktime' ? 'mov' : fileType.split('/')[1] || 'mp4'
    const storagePath = `${user.id}/social-uploads/${Date.now()}.${ext}`

    // Create signed upload URL (valid for 5 minutes)
    const serviceClient = await createServiceClient()
    const { data, error } = await serviceClient.storage
      .from(BUCKET)
      .createSignedUploadUrl(storagePath)

    if (error || !data) {
      console.error('[UploadVideo] Failed to create signed URL:', error)
      return NextResponse.json({ error: 'Failed to create upload URL' }, { status: 500 })
    }

    // Build the public URL
    const { data: publicUrlData } = serviceClient.storage
      .from(BUCKET)
      .getPublicUrl(storagePath)

    return NextResponse.json({
      signedUrl: data.signedUrl,
      token: data.token,
      publicUrl: publicUrlData.publicUrl,
      storagePath,
    })
  } catch (error) {
    console.error('[UploadVideo] Error:', error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to create upload URL' },
      { status: 500 },
    )
  }
}
