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
import { onContentEdited } from '@/lib/compliance/gate'

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Validate URL is from a trusted source (Supabase storage) */
function isAllowedImageUrl(url: unknown): url is string {
  if (typeof url !== 'string') return false
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  return url.startsWith('https://') && (
    (supabaseUrl && url.startsWith(`${supabaseUrl}/storage/`)) ||
    url.includes('.supabase.co/storage/')
  )
}


export async function POST(request: NextRequest) {
  try {
    // Validate auth — strict in production, lenient in development
    const authHeader = request.headers.get('authorization')
    const expectedSecret = process.env.N8N_CALLBACK_SECRET
    const isDev = process.env.NODE_ENV === 'development'
    if (!isDev && (!expectedSecret || authHeader !== `Bearer ${expectedSecret}`)) {
      console.error('[n8n Callback] Unauthorized request (production mode requires N8N_CALLBACK_SECRET)')
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 })
    }
    if (isDev && expectedSecret && authHeader !== `Bearer ${expectedSecret}`) {
      console.error('[n8n Callback] Unauthorized request')
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 })
    }

    const body = await request.json()
    const { runId, imageUrls, sourceImageUrls } = body

    if (!runId || !UUID_REGEX.test(runId) || !Array.isArray(imageUrls) || imageUrls.length === 0) {
      console.error('[n8n Callback] Invalid payload:', { runId, imageUrlCount: imageUrls?.length })
      return NextResponse.json(
        { success: false, error: 'Missing or invalid runId, or missing imageUrls' },
        { status: 400 }
      )
    }

    // Validate all image URLs are from trusted sources
    const validImageUrls = imageUrls.filter(isAllowedImageUrl)
    if (validImageUrls.length === 0) {
      console.error('[n8n Callback] No valid image URLs in payload. Received:', imageUrls.slice(0, 3))
      return NextResponse.json(
        { success: false, error: 'No valid image URLs provided' },
        { status: 400 }
      )
    }
    if (validImageUrls.length < imageUrls.length) {
      console.warn('[n8n Callback] Filtered out', imageUrls.length - validImageUrls.length, 'invalid image URLs')
    }

    console.log('[n8n Callback] Received', validImageUrls.length, 'image URLs for run:', runId)
    if (sourceImageUrls?.length) {
      console.log('[n8n Callback] Also received', sourceImageUrls.length, 'source image URLs')
    }

    const supabase = await createServiceClient()

    // 1. Fetch the current content_output row and check for a LEGACY Figma-template-mode
    //    carousel before deciding what to save. The Figma template engine has been retired
    //    (plan 2026-07-20-003): no new run is created in Figma mode, so any row still flagged
    //    figma_template_mode is a pre-retirement legacy row. (Independent of sourceImageUrls —
    //    n8n may omit those even for such rows.)
    const { data: contentOutput, error: fetchErr } = await supabase
      .from('content_outputs')
      .select('id, carousel_copy')
      .eq('run_id', runId)
      .eq('is_current', true)
      .single()

    const carouselCopy = (!fetchErr && contentOutput?.carousel_copy?.slides)
      ? contentOutput.carousel_copy
      : null
    const isFigmaMode = !!carouselCopy?.figma_template_mode

    // 2. Legacy Figma-mode run: skip saving. The retired Figma engine no longer renders slides,
    //    so leaving generated_image_urls unset lets history render the "format retired"
    //    placeholder instead of persisting n8n's non-templated render.
    if (isFigmaMode) {
      console.log('[n8n Callback] Legacy Figma-mode run — skipping image save (Figma engine retired)')
      return NextResponse.json({ success: true })
    }

    // Standard mode: save n8n's rendered slide PNGs
    const { error } = await supabase
      .from('content_outputs')
      .update({ generated_image_urls: validImageUrls })
      .eq('run_id', runId)
      .eq('is_current', true)

    if (error) {
      console.error('[n8n Callback] DB update error:', error.message)
      return NextResponse.json(
        { success: false, error: 'Failed to update content_outputs' },
        { status: 500 }
      )
    }

    // Compliance (R5): n8n re-delivering images to a bound piece voids an approval (generated_image_urls
    // is in the hash). Webhook → system actor (null). Best-effort; never break the callback.
    try {
      if (contentOutput?.id) await onContentEdited(supabase, contentOutput.id, null)
    } catch (e) {
      console.error('[n8n Callback] compliance onContentEdited failed:', (e as Error).message)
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
