import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { IMAGE_SIGNED_TTL_SECONDS, studioSignedResponseUrl } from '@/lib/storage/studio-signed-playback'
import { forbidExternalUser } from '@/lib/workspace/mc-capability-gates'

const STORAGE_BUCKET = 'ai-generated-images'
const MAX_FILE_SIZE = 4 * 1024 * 1024 // 4MB — must stay under Vercel's 4.5MB API route body limit
const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp']

const EXT_MAP: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
}

export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()

    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    const externalDenial = await forbidExternalUser(user.id)
    if (externalDenial) return externalDenial

    const formData = await request.formData()
    const file = formData.get('file') as File | null

    if (!file) {
      return NextResponse.json({ error: 'No file provided' }, { status: 400 })
    }

    if (!ALLOWED_TYPES.includes(file.type)) {
      const isHeic = file.name?.toLowerCase().endsWith('.heic') || file.name?.toLowerCase().endsWith('.heif')
      const message = isHeic
        ? 'HEIC files are not supported. On iPhone, go to Settings > Camera > Formats > Most Compatible, or share the photo as JPEG.'
        : 'File must be JPEG, PNG, or WebP.'
      return NextResponse.json({ error: message }, { status: 400 })
    }

    if (file.size > MAX_FILE_SIZE) {
      return NextResponse.json({ error: 'File must be under 4 MB' }, { status: 400 })
    }

    const arrayBuffer = await file.arrayBuffer()
    const uint8Array = new Uint8Array(arrayBuffer)

    // Upload to Supabase via service client (same pattern as generate-image route)
    const serviceClient = await createServiceClient()
    const ext = EXT_MAP[file.type] || 'png'
    const fileName = `uploads/${user.id.slice(0, 8)}_${Date.now()}.${ext}`

    const { error: uploadError } = await serviceClient.storage
      .from(STORAGE_BUCKET)
      .upload(fileName, uint8Array, {
        contentType: file.type,
        upsert: false,
      })

    if (uploadError) {
      console.error('[Upload Image] Supabase upload failed:', uploadError.message)
      return NextResponse.json({ error: 'Failed to upload image' }, { status: 500 })
    }

    return NextResponse.json({
      image_url: await studioSignedResponseUrl(
        serviceClient,
        STORAGE_BUCKET,
        fileName,
        IMAGE_SIGNED_TTL_SECONDS,
      ),
    })
  } catch (error) {
    console.error('[Upload Image] Error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
