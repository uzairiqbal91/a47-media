/**
 * Returns template text_limits for all templates used in a carousel run.
 * Called once by the client when the edit modal feature is active.
 */

import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import type { CarouselCopy } from '@/types/database'

interface FieldLimits {
  min_words: number
  max_words: number
  max_characters?: number
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ runId: string }> }
) {
  try {
    const { runId } = await params

    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()

    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // Ownership check
    const { data: run } = await supabase
      .from('runs')
      .select('id')
      .eq('id', runId)
      .eq('publisher_id', user.id)
      .single()

    if (!run) {
      return NextResponse.json({ error: 'Run not found' }, { status: 404 })
    }

    // Get carousel_copy to find template IDs
    const serviceClient = await createServiceClient()
    const { data: contentOutput } = await serviceClient
      .from('content_outputs')
      .select('carousel_copy')
      .eq('run_id', runId)
      .eq('is_current', true)
      .single()

    if (!contentOutput?.carousel_copy) {
      return NextResponse.json({ error: 'No carousel data found' }, { status: 404 })
    }

    const carouselCopy = contentOutput.carousel_copy as CarouselCopy
    const templateIds = Array.from(new Set(
      carouselCopy.slides.map(s => s.template_id)
    ))

    if (templateIds.length === 0) {
      return NextResponse.json({ limits: {} })
    }

    // Fetch text_limits from user_templates
    const { data: templates } = await serviceClient
      .from('user_templates')
      .select('id, text_limits')
      .in('id', templateIds)

    // Build lookup: templateId -> fieldName -> { min_words, max_words, max_characters? }
    const limits: Record<string, Record<string, FieldLimits>> = {}

    for (const t of templates || []) {
      if (!t.text_limits) continue
      limits[t.id] = {}
      for (const [field, limit] of Object.entries(t.text_limits as Record<string, any>)) {
        limits[t.id][field] = {
          min_words: limit.min ?? 0,
          max_words: limit.max ?? 999,
          max_characters: limit.max_characters ?? undefined,
        }
      }
    }

    return NextResponse.json({ limits })
  } catch (error) {
    console.error('[Template Limits] Error:', error)
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    )
  }
}
