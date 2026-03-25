/**
 * Orchestrates VPS-based rendering of Figma template carousel slides.
 * For each slide, calls VPS /api/a47/render-figma-slide with template + inputs,
 * then saves the resulting image URLs to content_outputs.generated_image_urls.
 *
 * POST /api/runs/[id]/render-figma-slides
 */

export const maxDuration = 120

import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { mapSlideToTemplateInputs } from '@/lib/figma/content-mapper'
import { mapDbToTemplate } from '@/lib/figma/types'
import type { DbFigmaTemplate, DbFigmaTemplateLayer } from '@/lib/figma/types'

const FIGMA_API_URL = process.env.FIGMA_API_URL // http://72.62.254.27:8200
const VPS_CONCURRENCY = 3 // Max parallel VPS calls

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: runId } = await params

    // 1. Auth check
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    if (!FIGMA_API_URL) {
      return NextResponse.json({ error: 'VPS not configured' }, { status: 500 })
    }

    // 2. Verify run ownership
    const { data: run } = await supabase
      .from('runs')
      .select('id')
      .eq('id', runId)
      .eq('publisher_id', user.id)
      .single()

    if (!run) {
      return NextResponse.json({ error: 'Run not found' }, { status: 404 })
    }

    // 3. Get current content output with carousel data
    const serviceClient = await createServiceClient()
    const { data: contentOutput, error: coError } = await serviceClient
      .from('content_outputs')
      .select('id, carousel_copy, carousel_structure')
      .eq('run_id', runId)
      .eq('is_current', true)
      .single()

    if (coError || !contentOutput) {
      console.error('[render-figma-slides] content_outputs not found:', coError?.message)
      return NextResponse.json({ error: 'Content output not found' }, { status: 404 })
    }

    const carouselCopy = contentOutput.carousel_copy
    if (!carouselCopy?.figma_template_mode || !carouselCopy?.slides?.length) {
      return NextResponse.json(
        { error: 'Not a Figma template carousel' },
        { status: 400 }
      )
    }

    const slides: Array<{
      position: number
      template_id: string
      content?: Record<string, string>
      image_url?: string
    }> = carouselCopy.slides

    console.log(`[render-figma-slides] Rendering ${slides.length} slides for run ${runId}`)

    // 4. Fetch all unique templates + layers from DB
    const uniqueTemplateIds = Array.from(new Set(slides.map((s: { template_id: string }) => s.template_id)))
    const templateCache = new Map<string, { template: DbFigmaTemplate; layers: DbFigmaTemplateLayer[] }>()

    for (const templateId of uniqueTemplateIds) {
      const { data: tpl } = await serviceClient
        .from('figma_templates')
        .select('*')
        .eq('id', templateId)
        .single()

      const { data: layers } = await serviceClient
        .from('figma_template_layers')
        .select('*')
        .eq('template_id', templateId)
        .order('layer_order')

      if (tpl && layers) {
        templateCache.set(templateId, { template: tpl, layers })
      }
    }

    // 5. Build storage config
    const storageConfig = {
      supabase_url: process.env.NEXT_PUBLIC_SUPABASE_URL!,
      supabase_key: process.env.SUPABASE_SERVICE_ROLE_KEY!,
      bucket: 'A47',
      path_prefix: `Graphic/${runId}`,
    }

    // 6. Render slides in parallel (with concurrency limit)
    const imageUrls: string[] = new Array(slides.length).fill('')

    // Process in batches of VPS_CONCURRENCY
    for (let i = 0; i < slides.length; i += VPS_CONCURRENCY) {
      const batch = slides.slice(i, i + VPS_CONCURRENCY)
      const promises = batch.map(async (slide, batchIdx) => {
        const slideIdx = i + batchIdx
        const cached = templateCache.get(slide.template_id)
        if (!cached) {
          console.error(`[render-figma-slides] Template ${slide.template_id} not found in cache`)
          return
        }

        // Map slide content to template layer inputs
        const canvasTemplate = mapDbToTemplate(cached.template, cached.layers)
        const inputs = mapSlideToTemplateInputs(slide.content || {}, canvasTemplate)

        // Add image URL for image layers
        if (slide.image_url) {
          for (const layer of canvasTemplate.layers) {
            if (layer.type === 'image' && layer.requiresInput) {
              inputs[layer.id] = slide.image_url
            }
          }
        }

        // Convert inputs: layer IDs (from content-mapper) use layer_key format
        // VPS endpoint expects layer_key as keys (matching DB column)
        console.log(`[render-figma-slides] Slide ${slideIdx + 1}: template=${slide.template_id.slice(0, 8)}, inputs=${Object.keys(inputs).join(',')}`)

        try {
          const vpsRes = await fetch(`${FIGMA_API_URL}/api/a47/render-figma-slide`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              template_id: slide.template_id,
              inputs,
              storage_config: storageConfig,
            }),
            signal: AbortSignal.timeout(60_000),
          })

          if (!vpsRes.ok) {
            const errText = await vpsRes.text().catch(() => 'Unknown')
            console.error(`[render-figma-slides] VPS error for slide ${slideIdx + 1}: ${vpsRes.status} ${errText.slice(0, 200)}`)
            return
          }

          const vpsData = await vpsRes.json()
          if (vpsData.image_url) {
            imageUrls[slideIdx] = vpsData.image_url
            console.log(`[render-figma-slides] Slide ${slideIdx + 1} done: ${vpsData.image_url.slice(-60)}`)
          }
        } catch (err) {
          console.error(`[render-figma-slides] Slide ${slideIdx + 1} failed:`, err)
        }
      })

      await Promise.all(promises)
    }

    const successCount = imageUrls.filter(u => u).length
    console.log(`[render-figma-slides] ${successCount}/${slides.length} slides rendered`)

    // 7. Save image URLs to content_outputs
    if (successCount > 0) {
      const { error: updateError } = await serviceClient
        .from('content_outputs')
        .update({ generated_image_urls: imageUrls })
        .eq('id', contentOutput.id)

      if (updateError) {
        console.error('[render-figma-slides] DB update error:', updateError.message)
        return NextResponse.json({ error: 'Failed to save image URLs' }, { status: 500 })
      }
    }

    return NextResponse.json({
      success: true,
      image_urls: imageUrls,
      rendered: successCount,
      total: slides.length,
    })
  } catch (error) {
    console.error('[render-figma-slides] Error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
