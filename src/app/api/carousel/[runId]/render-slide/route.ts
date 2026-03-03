/**
 * Per-slide re-render API route for carousel editing.
 * Calls the VPS directly to re-render a single slide with updated text/image inputs,
 * then atomically updates content_outputs with the new image URL and edited copy.
 */

import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import type { CarouselCopy } from '@/types/database'

const FIGMA_API_URL = process.env.FIGMA_API_URL // http://72.62.254.27:8200

function countWords(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ runId: string }> }
) {
  try {
    const { runId } = await params

    // 1. Validate Supabase session
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()

    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    if (!FIGMA_API_URL) {
      return NextResponse.json({ error: 'VPS not configured' }, { status: 500 })
    }

    // 2. Ownership check: runs.publisher_id = user.id
    const { data: run } = await supabase
      .from('runs')
      .select('id')
      .eq('id', runId)
      .eq('publisher_id', user.id)
      .single()

    if (!run) {
      return NextResponse.json({ error: 'Run not found' }, { status: 404 })
    }

    // 3. Parse request body
    const body = await request.json()
    const { slidePosition, templateId, inputs } = body as {
      slidePosition: number
      templateId: string
      inputs: Record<string, string>
    }

    if (typeof slidePosition !== 'number' || !templateId || !inputs) {
      return NextResponse.json(
        { error: 'slidePosition, templateId, and inputs are required' },
        { status: 400 }
      )
    }

    // 4. Read current content_outputs to validate bounds and get existing data
    const serviceClient = await createServiceClient()
    const { data: contentOutput, error: coError } = await serviceClient
      .from('content_outputs')
      .select('id, carousel_copy, generated_image_urls')
      .eq('run_id', runId)
      .eq('is_current', true)
      .single()

    if (coError || !contentOutput) {
      console.error('[Render Slide] content_outputs not found:', coError?.message)
      return NextResponse.json(
        { error: 'Content output not found for this run' },
        { status: 404 }
      )
    }

    const existingUrls: string[] = contentOutput.generated_image_urls || []
    if (slidePosition < 0 || slidePosition >= existingUrls.length) {
      return NextResponse.json(
        { error: `slidePosition ${slidePosition} out of bounds (0-${existingUrls.length - 1})` },
        { status: 400 }
      )
    }

    // 5. Build storage_config and call VPS
    const storageConfig = {
      supabase_url: process.env.NEXT_PUBLIC_SUPABASE_URL,
      supabase_key: process.env.SUPABASE_SERVICE_ROLE_KEY,
      bucket: 'figma_templates',
      path_prefix: `${user.id}`,
    }

    console.log('[Render Slide] Calling VPS for slide', slidePosition, 'template:', templateId)

    const vpsRes = await fetch(`${FIGMA_API_URL}/api/a47/render`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        template_id: templateId,
        ...inputs,
        storage_config: storageConfig,
      }),
    })

    if (!vpsRes.ok) {
      const errText = await vpsRes.text().catch(() => 'Unknown error')
      console.error('[Render Slide] VPS error:', vpsRes.status, errText.slice(0, 300))
      return NextResponse.json(
        { error: 'Slide re-render failed on VPS' },
        { status: 502 }
      )
    }

    const vpsData = await vpsRes.json()
    const newImageUrl = vpsData?.image_url || vpsData?.render_url

    if (!newImageUrl) {
      console.error('[Render Slide] VPS returned no image URL:', JSON.stringify(vpsData).slice(0, 300))
      return NextResponse.json(
        { error: 'VPS did not return a rendered image URL' },
        { status: 502 }
      )
    }

    // 6. Atomically update content_outputs
    // a. Update generated_image_urls at position
    const updatedUrls = [...existingUrls]
    updatedUrls[slidePosition] = newImageUrl

    // b. Update carousel_copy at position
    const carouselCopy: CarouselCopy | null = contentOutput.carousel_copy
    let updatedCopy = carouselCopy

    if (carouselCopy && carouselCopy.slides) {
      updatedCopy = {
        ...carouselCopy,
        slides: carouselCopy.slides.map((slide, i) => {
          if (i !== slidePosition) return slide
          // Recalculate word_counts for the edited fields
          const newWordCounts: Record<string, number> = {}
          for (const [key, value] of Object.entries(inputs)) {
            if (typeof value === 'string') {
              newWordCounts[key] = countWords(value)
            }
          }
          return {
            ...slide,
            content: { ...slide.content, ...inputs },
            word_counts: { ...slide.word_counts, ...newWordCounts },
          }
        }),
      }
    }

    // c. Single UPDATE with both columns
    const { error: updateError } = await serviceClient
      .from('content_outputs')
      .update({
        generated_image_urls: updatedUrls,
        carousel_copy: updatedCopy,
      })
      .eq('id', contentOutput.id)

    if (updateError) {
      console.error('[Render Slide] DB update error:', updateError.message)
      return NextResponse.json(
        { error: 'Failed to save re-rendered slide' },
        { status: 500 }
      )
    }

    console.log('[Render Slide] Success: slide', slidePosition, 'updated for run:', runId)

    return NextResponse.json({
      image_url: newImageUrl,
      carousel_copy: updatedCopy,
    })
  } catch (error) {
    console.error('[Render Slide] Error:', error)
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    )
  }
}
