/**
 * Callback endpoint for n8n image generation workflow.
 * n8n calls this when image generation completes, passing the runId and image URLs.
 */

import { NextRequest, NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'

export async function POST(request: NextRequest) {
  try {
    // Validate auth
    const authHeader = request.headers.get('authorization')
    const expectedSecret = process.env.N8N_CALLBACK_SECRET
    if (!expectedSecret || authHeader !== `Bearer ${expectedSecret}`) {
      console.error('[n8n Callback] Unauthorized request')
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 })
    }

    const body = await request.json()
    const { runId, imageUrls } = body

    if (!runId || !Array.isArray(imageUrls) || imageUrls.length === 0) {
      console.error('[n8n Callback] Invalid payload:', { runId, imageUrlCount: imageUrls?.length })
      return NextResponse.json(
        { success: false, error: 'Missing runId or imageUrls' },
        { status: 400 }
      )
    }

    console.log('[n8n Callback] Received', imageUrls.length, 'image URLs for run:', runId)

    const supabase = await createServiceClient()

    const { error } = await supabase
      .from('content_outputs')
      .update({ generated_image_urls: imageUrls })
      .eq('run_id', runId)
      .eq('is_current', true)

    if (error) {
      console.error('[n8n Callback] DB update error:', error.message)
      return NextResponse.json(
        { success: false, error: 'Failed to update content_outputs' },
        { status: 500 }
      )
    }

    console.log('[n8n Callback] Successfully persisted image URLs for run:', runId)
    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('[n8n Callback] Error:', error)
    return NextResponse.json(
      { success: false, error: error instanceof Error ? error.message : 'Unknown error' },
      { status: 500 }
    )
  }
}
