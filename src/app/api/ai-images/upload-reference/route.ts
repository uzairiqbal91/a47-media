/**
 * Upload a reference image for image-to-image generation.
 * Accepts multipart form data, validates, and stores in Supabase.
 */

import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { MAX_REFERENCE_IMAGE_SIZE, ACCEPTED_IMAGE_TYPES, STORAGE_BUCKET } from '@/lib/ai/ai-image-models'

export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const formData = await request.formData()
    const file = formData.get('file') as File | null
    if (!file) {
      return NextResponse.json({ error: 'No file provided' }, { status: 400 })
    }

    // Validate type
    if (!ACCEPTED_IMAGE_TYPES.includes(file.type)) {
      return NextResponse.json({ error: 'Only JPEG, PNG, and WebP images are accepted' }, { status: 400 })
    }

    // Validate size
    if (file.size > MAX_REFERENCE_IMAGE_SIZE) {
      return NextResponse.json({ error: 'Reference image must be 10MB or smaller' }, { status: 400 })
    }

    const buffer = await file.arrayBuffer()
    const ext = file.type.includes('jpeg') ? 'jpg' : file.type.includes('webp') ? 'webp' : 'png'
    const storagePath = `${user.id}/ref_${Date.now()}.${ext}`

    const serviceClient = await createServiceClient()
    const { error: uploadError } = await serviceClient.storage
      .from(STORAGE_BUCKET)
      .upload(storagePath, new Uint8Array(buffer), {
        contentType: file.type,
        upsert: false,
      })

    if (uploadError) {
      console.error('[AI Images] Reference upload failed:', uploadError)
      return NextResponse.json({ error: 'Upload failed' }, { status: 500 })
    }

    const { data: publicUrlData } = serviceClient.storage
      .from(STORAGE_BUCKET)
      .getPublicUrl(storagePath)

    return NextResponse.json({ url: publicUrlData.publicUrl })
  } catch (error) {
    console.error('[AI Images] Upload error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
