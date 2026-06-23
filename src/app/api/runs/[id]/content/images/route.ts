import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { onContentEdited } from '@/lib/compliance/gate'

/**
 * Save generated image URLs to the current content_output for a run
 * POST /api/runs/[id]/content/images
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: runId } = await params
    const { imageUrls } = await request.json()

    if (!Array.isArray(imageUrls) || imageUrls.length === 0) {
      return NextResponse.json(
        { success: false, error: 'imageUrls must be a non-empty array' },
        { status: 400 }
      )
    }

    const supabase = await createClient()

    // Auth check
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 })
    }

    // Ownership check — verify the run belongs to this user
    const { data: run } = await supabase
      .from('runs')
      .select('publisher_id')
      .eq('id', runId)
      .single()

    if (!run || run.publisher_id !== user.id) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 })
    }

    const { error } = await supabase
      .from('content_outputs')
      .update({ generated_image_urls: imageUrls })
      .eq('run_id', runId)
      .eq('is_current', true)

    if (error) {
      console.error('[Images API] Error saving image URLs:', error)
      return NextResponse.json(
        { success: false, error: error.message },
        { status: 500 }
      )
    }

    // Compliance (R5): track edit / void approval if this content is gated. This route lacks a
    // content_output id + service client, so resolve both here. Best-effort; never break the save.
    try {
      const serviceClient = await createServiceClient()
      const { data: co } = await serviceClient
        .from('content_outputs')
        .select('id')
        .eq('run_id', runId)
        .eq('is_current', true)
        .maybeSingle()
      if (co?.id) await onContentEdited(serviceClient, co.id, user.id)
    } catch (e) {
      console.error('[Images API] compliance onContentEdited failed:', (e as Error).message)
    }

    console.log('[Images API] Saved', imageUrls.length, 'image URLs for run:', runId)
    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('[Images API] Error:', error)
    return NextResponse.json(
      { success: false, error: error instanceof Error ? error.message : 'Unknown error' },
      { status: 500 }
    )
  }
}
