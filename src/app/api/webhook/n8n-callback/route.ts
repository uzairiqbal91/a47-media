/**
 * Callback endpoint for n8n image generation workflow.
 * n8n calls this when image generation completes, passing the runId and image URLs.
 *
 * Expected payload:
 * {
 *   runId: string,
 *   imageUrls: string[],           // Final rendered slide PNGs (required)
 *   sourceImageUrls?: string[]     // Per-slide Seedream source images from Supabase (optional)
 * }
 *
 * When sourceImageUrls is provided, each entry is injected into
 * carousel_copy.slides[i].content.image_url so the carousel editor
 * can request text-free background renders for live text editing.
 */

import { NextRequest, NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'

export async function POST(request: NextRequest) {
  try {
    // Validate auth (skip if N8N_CALLBACK_SECRET not configured — local dev)
    const authHeader = request.headers.get('authorization')
    const expectedSecret = process.env.N8N_CALLBACK_SECRET
    if (expectedSecret && authHeader !== `Bearer ${expectedSecret}`) {
      console.error('[n8n Callback] Unauthorized request')
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 })
    }

    const body = await request.json()
    const { runId, imageUrls, sourceImageUrls } = body

    if (!runId || !Array.isArray(imageUrls) || imageUrls.length === 0) {
      console.error('[n8n Callback] Invalid payload:', { runId, imageUrlCount: imageUrls?.length })
      return NextResponse.json(
        { success: false, error: 'Missing runId or imageUrls' },
        { status: 400 }
      )
    }

    console.log('[n8n Callback] Received', imageUrls.length, 'image URLs for run:', runId,
      sourceImageUrls?.length ? `(${sourceImageUrls.length} source images)` : '(no source images)')

    const supabase = await createServiceClient()

    // Save rendered image URLs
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

    // Inject sourceImageUrls into carousel_copy.slides[i].content.image_url
    if (Array.isArray(sourceImageUrls) && sourceImageUrls.length > 0) {
      const { data: contentOutput, error: fetchErr } = await supabase
        .from('content_outputs')
        .select('carousel_copy')
        .eq('run_id', runId)
        .eq('is_current', true)
        .single()

      if (fetchErr || !contentOutput?.carousel_copy?.slides) {
        console.warn('[n8n Callback] Could not fetch carousel_copy for source image injection:', fetchErr?.message)
      } else {
        const slides = contentOutput.carousel_copy.slides
        let injected = 0

        for (let i = 0; i < slides.length && i < sourceImageUrls.length; i++) {
          if (sourceImageUrls[i]) {
            if (!slides[i].content) slides[i].content = {}
            slides[i].content.image_url = sourceImageUrls[i]
            injected++
          }
        }

        if (injected > 0) {
          const { error: copyErr } = await supabase
            .from('content_outputs')
            .update({ carousel_copy: contentOutput.carousel_copy })
            .eq('run_id', runId)
            .eq('is_current', true)

          if (copyErr) {
            console.error('[n8n Callback] Failed to inject source images into carousel_copy:', copyErr.message)
          } else {
            console.log('[n8n Callback] Injected', injected, 'source image URLs into carousel_copy')
          }
        }
      }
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
