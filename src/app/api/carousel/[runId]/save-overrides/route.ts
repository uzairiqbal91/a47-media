/**
 * Save carousel copy (text edits + layer overrides) without re-rendering.
 * Uses read-modify-write on content_outputs.carousel_copy.
 *
 * PATCH /api/carousel/[runId]/save-overrides
 * Body: { slides: CarouselSlideCopy[] }
 */

import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import type { CarouselCopy } from '@/types/database'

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
    const { slides } = body as { slides: CarouselCopy['slides'] }

    if (!Array.isArray(slides)) {
      return NextResponse.json({ error: 'slides array is required' }, { status: 400 })
    }

    // 4. Read current content_outputs
    const serviceClient = await createServiceClient()
    const { data: contentOutput, error: coError } = await serviceClient
      .from('content_outputs')
      .select('id, carousel_copy')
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

    // 5. Merge: update each slide's content and layer_overrides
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
        }
      }),
    }

    // 6. Write back
    const { error: updateError } = await serviceClient
      .from('content_outputs')
      .update({ carousel_copy: updatedCopy })
      .eq('id', contentOutput.id)

    if (updateError) {
      console.error('[Save Overrides] DB update error:', updateError.message)
      return NextResponse.json({ error: 'Failed to save' }, { status: 500 })
    }

    return NextResponse.json({ ok: true })
  } catch (error) {
    console.error('[Save Overrides] Error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
