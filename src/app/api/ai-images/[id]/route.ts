/**
 * AI Image — single image operations
 * DELETE: Soft-delete an image (set deleted_at) and remove from storage
 */

import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { STORAGE_BUCKET } from '@/lib/ai/ai-image-models'

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // Fetch the image (RLS ensures ownership)
    const { data: image, error: fetchError } = await supabase
      .from('ai_image_generations')
      .select('id, publisher_id, image_url')
      .eq('id', id)
      .is('deleted_at', null)
      .maybeSingle()

    if (fetchError) {
      return NextResponse.json({ error: 'Failed to fetch image' }, { status: 500 })
    }
    if (!image) {
      return NextResponse.json({ error: 'Image not found' }, { status: 404 })
    }

    // Delete from storage if URL exists
    if (image.image_url) {
      try {
        const serviceClient = await createServiceClient()
        const urlPath = new URL(image.image_url).pathname
        const bucketPrefix = `/storage/v1/object/public/${STORAGE_BUCKET}/`
        if (urlPath.startsWith(bucketPrefix)) {
          const storagePath = urlPath.slice(bucketPrefix.length)
          await serviceClient.storage
            .from(STORAGE_BUCKET)
            .remove([storagePath])
        }
      } catch (storageErr) {
        console.error('[AI Images] Storage delete failed (continuing):', storageErr)
      }
    }

    // Soft-delete: set deleted_at instead of removing the row
    // This preserves the row for rate limit counting (prevents daily limit bypass)
    const { error: deleteError } = await supabase
      .from('ai_image_generations')
      .update({ deleted_at: new Date().toISOString() })
      .eq('id', id)

    if (deleteError) {
      return NextResponse.json({ error: 'Failed to delete image' }, { status: 500 })
    }

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('[AI Images] Delete error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
