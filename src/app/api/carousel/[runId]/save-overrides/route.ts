/**
 * Save carousel copy (text edits + layer overrides) without VPS re-rendering.
 * Optionally accepts rendered PNG data URLs (client-side Konva exports),
 * uploads them to Supabase storage, and updates generated_image_urls.
 *
 * PATCH /api/carousel/[runId]/save-overrides
 * Body: { slides: CarouselSlideCopy[], rendered_pngs?: Record<number, string> }
 */

import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { onContentEdited } from '@/lib/compliance/gate'
import type { CarouselCopy } from '@/types/database'

export const maxDuration = 60

/** Max base64 string length per PNG (~3MB decoded). Prevents memory exhaustion. */
const MAX_PNG_BASE64_LENGTH = 4_000_000

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ runId: string }> }
) {
  try {
    const { runId } = await params

    // 1. Auth
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()

    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // 2. Ownership check
    const { data: run } = await supabase
      .from('runs')
      .select('id')
      .eq('id', runId)
      .eq('publisher_id', user.id)
      .single()

    if (!run) {
      return NextResponse.json({ error: 'Run not found' }, { status: 404 })
    }

    // 3. Parse body
    const body = await request.json()
    const { slides, rendered_pngs } = body as {
      slides: CarouselCopy['slides']
      rendered_pngs?: Record<string, string> // slideIndex → data URL
    }

    if (!Array.isArray(slides)) {
      return NextResponse.json({ error: 'slides array is required' }, { status: 400 })
    }

    // 4. Read current content_outputs
    const serviceClient = await createServiceClient()
    const { data: contentOutput, error: coError } = await serviceClient
      .from('content_outputs')
      .select('id, carousel_copy, generated_image_urls')
      .eq('run_id', runId)
      .eq('is_current', true)
      .single()

    if (coError || !contentOutput) {
      return NextResponse.json({ error: 'Content output not found' }, { status: 404 })
    }

    const existingCopy = contentOutput.carousel_copy as CarouselCopy | null
    if (!existingCopy) {
      return NextResponse.json({ error: 'No carousel copy found' }, { status: 404 })
    }

    // 5. Merge: update each slide's content, layer_overrides, image_url, and template_id
    const updatedCopy: CarouselCopy = {
      ...existingCopy,
      slides: existingCopy.slides.map((existingSlide, i) => {
        const incomingSlide = slides[i]
        if (!incomingSlide) return existingSlide
        return {
          ...existingSlide,
          content: incomingSlide.content ?? existingSlide.content,
          word_counts: incomingSlide.word_counts ?? existingSlide.word_counts,
          layer_overrides: incomingSlide.layer_overrides ?? existingSlide.layer_overrides,
          // Persist image changes (e.g. AI-generated replacement images)
          image_url: incomingSlide.image_url ?? existingSlide.image_url,
          // Persist template changes (from Change Template feature)
          template_id: incomingSlide.template_id ?? existingSlide.template_id,
        }
      }),
    }

    // 6. Upload rendered PNGs if provided
    let updatedImageUrls = contentOutput.generated_image_urls as string[] | null

    if (rendered_pngs && typeof rendered_pngs === 'object') {
      const existingUrls = [...(updatedImageUrls ?? [])]

      for (const [indexStr, dataUrl] of Object.entries(rendered_pngs)) {
        const slideIdx = Number(indexStr)
        if (Number.isNaN(slideIdx) || slideIdx < 0 || slideIdx >= existingUrls.length) continue
        if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/png;')) continue

        try {
          // Convert data URL to buffer
          const base64 = dataUrl.split(',')[1]
          if (!base64 || base64.length > MAX_PNG_BASE64_LENGTH) {
            console.warn(`[Save Overrides] Skipping slide ${slideIdx}: PNG too large (${base64?.length ?? 0} chars)`)
            continue
          }
          const buffer = Buffer.from(base64, 'base64')

          // Upload to Supabase storage
          const path = `GraphicEdits/${runId}/slide-${slideIdx}-${Date.now()}.png`
          const { error: uploadError } = await serviceClient.storage
            .from('A47')
            .upload(path, buffer, {
              contentType: 'image/png',
              upsert: true,
            })

          if (uploadError) {
            console.error(`[Save Overrides] Upload error for slide ${slideIdx}:`, uploadError.message)
            continue
          }

          // Get public URL
          const { data: urlData } = serviceClient.storage
            .from('A47')
            .getPublicUrl(path)

          if (urlData?.publicUrl) {
            existingUrls[slideIdx] = urlData.publicUrl
          }
        } catch (err) {
          console.error(`[Save Overrides] PNG upload error for slide ${slideIdx}:`, err)
        }
      }

      updatedImageUrls = existingUrls
    }

    // 7. Write back
    const updatePayload: Record<string, unknown> = { carousel_copy: updatedCopy }
    if (updatedImageUrls !== contentOutput.generated_image_urls) {
      updatePayload.generated_image_urls = updatedImageUrls
    }

    const { error: updateError } = await serviceClient
      .from('content_outputs')
      .update(updatePayload)
      .eq('id', contentOutput.id)

    if (updateError) {
      console.error('[Save Overrides] DB update error:', updateError.message)
      return NextResponse.json({ error: 'Failed to save' }, { status: 500 })
    }

    // Compliance (R5): an edit after approval voids the approval + re-queues. Best-effort.
    try {
      await onContentEdited(serviceClient, contentOutput.id, user.id)
    } catch (e) {
      console.error('[Save Overrides] compliance onContentEdited failed:', (e as Error).message)
    }

    return NextResponse.json({ ok: true, generated_image_urls: updatedImageUrls })
  } catch (error) {
    console.error('[Save Overrides] Error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
