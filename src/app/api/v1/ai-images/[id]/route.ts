/**
 * AI Image — single image operations
 * DELETE: Soft-delete an image (set deleted_at), remove storage blob, scrub sibling refs
 */

import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { STORAGE_BUCKET } from '@/lib/ai/ai-image-models'
import {
  deletedAiImageReferencePointers,
  resolveOwnAiImageDeletePath,
  scrubReferenceImageUrlColumn,
} from '@/lib/ai/ai-image-delete-cleanup'
import { forbidExternalUser } from '@/lib/workspace/mc-capability-gates'
import { guestCheckResponse } from '@/lib/workspace/access-refusals'
import { checkGuestGeneration } from '@/lib/workspace/guest-own-account'
import { imageThumbnailPath } from '@/lib/storage/image-thumbnail-path'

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
    const externalDenial = await forbidExternalUser(user.id, 'own_account')
    if (externalDenial) return externalDenial
    const guestDenial = guestCheckResponse(await checkGuestGeneration(await createServiceClient(), user.id, 'ai_image_generations', id))
    if (guestDenial) return guestDenial

    const { data: image, error: fetchError } = await supabase
      .from('ai_image_generations')
      .select('id, publisher_id, image_url, storage_path')
      .eq('id', id)
      .is('deleted_at', null)
      .maybeSingle()

    if (fetchError) {
      return NextResponse.json({ error: 'Failed to fetch image' }, { status: 500 })
    }
    if (!image) {
      return NextResponse.json({ error: 'Image not found' }, { status: 404 })
    }

    const storagePath = resolveOwnAiImageDeletePath({
      userId: user.id,
      storagePath: image.storage_path,
      imageUrl: image.image_url,
    })

    if (storagePath) {
      try {
        const serviceClient = await createServiceClient()
        await serviceClient.storage
          .from(STORAGE_BUCKET)
          .remove([storagePath, imageThumbnailPath(storagePath)].filter((path): path is string => Boolean(path)))
      } catch (storageErr) {
        console.error('[AI Images] Storage delete failed (continuing):', storageErr)
      }
    }

    const deletedPointers = deletedAiImageReferencePointers({
      userId: user.id,
      storagePath,
      imageUrl: image.image_url,
    })
    if (storagePath || deletedPointers.size > 0) {
      const pathNeedle = storagePath ?? ''
      let siblingQuery = supabase
        .from('ai_image_generations')
        .select('id, reference_image_url')
        .eq('publisher_id', user.id)
        .neq('id', id)
        .not('reference_image_url', 'is', null)

      // Strip LIKE metacharacters; path identity is re-checked in scrubReferenceImageUrlColumn.
      const likeNeedle = pathNeedle.replace(/[%_]/g, '')
      if (likeNeedle) {
        siblingQuery = siblingQuery.ilike('reference_image_url', `%${likeNeedle}%`)
      }

      const { data: siblings, error: siblingError } = await siblingQuery
      if (siblingError) {
        console.error('[AI Images] Sibling ref lookup failed (continuing):', siblingError)
      } else {
        for (const sibling of siblings ?? []) {
          const next = scrubReferenceImageUrlColumn(sibling.reference_image_url, {
            userId: user.id,
            deletedPath: storagePath,
            deletedPointers,
          })
          if (next === undefined) continue
          const { error: scrubError } = await supabase
            .from('ai_image_generations')
            .update({ reference_image_url: next })
            .eq('id', sibling.id)
            .eq('publisher_id', user.id)
          if (scrubError) {
            console.error('[AI Images] Sibling ref scrub failed (continuing):', scrubError)
          }
        }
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

    const { error: metadataError } = await supabase
      .from('media_asset_metadata')
      .delete()
      .eq('publisher_id', user.id)
      .eq('media_type', 'image')
      .eq('generation_id', id)
    if (metadataError) {
      console.error('[AI Images] Metadata cleanup failed (continuing):', metadataError)
    }

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('[AI Images] Delete error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
