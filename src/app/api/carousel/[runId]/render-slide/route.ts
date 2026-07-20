/**
 * Kept for the external n8n initial-generation pipeline ONLY. The in-app carousel
 * editor and its saved-image slide-edit modal were retired with the Figma template
 * engine (plan 2026-07-20-003); this route now has no in-repo caller. Do not delete
 * without confirming the n8n workflow no longer POSTs here (operator-assisted check).
 *
 * Per-slide re-render API route for carousel editing.
 * Calls the VPS ComfyUI proxy to re-render a single slide with updated text/image inputs,
 * then atomically updates content_outputs with the new image URL and edited copy.
 *
 * Renders via: VPS :8200 /api/comfyui/render-slide → ComfyUI :8188
 * Uploads to: A47 bucket, GraphicEdits/{runId}/ (avoids on_graphic_image_upload trigger)
 */

import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { resolvePersonalBrandKit } from '@/lib/brand/personal-brand-kit'
import { onContentEdited } from '@/lib/compliance/gate'
import type { CarouselCopy } from '@/types/database'

const SlideLayerOverrideSchema = z.object({
  x: z.number().optional(),
  y: z.number().optional(),
  width: z.number().optional(),
  height: z.number().optional(),
  fontSize: z.number().optional(),
  opacity: z.number().optional(),
  hidden: z.boolean().optional(),
  isCustom: z.boolean().optional(),
  contentKey: z.string().optional(),
  fontFamily: z.string().optional(),
  fontWeight: z.string().optional(),
  color: z.string().optional(),
  textAlign: z.enum(['left', 'center', 'right']).optional(),
  lineHeight: z.number().optional(),
})

const RenderSlideBodySchema = z.object({
  slidePosition: z.number().int(),
  templateId: z.string(),
  inputs: z.record(z.string(), z.string()),
  layer_overrides: z.record(z.string(), SlideLayerOverrideSchema).optional(),
  omit_text: z.boolean().optional().default(false),
})

const FIGMA_API_URL = process.env.FIGMA_API_URL // http://72.62.254.27:8200
const DEFAULT_LOGO_URL = 'https://cfsktcwxalknmohpuocg.supabase.co/storage/v1/object/public/A47/newsroom/white_transparent%20(1).png'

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

    // 3. Parse and validate request body
    const body = await request.json()
    const parsed = RenderSlideBodySchema.safeParse(body)

    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Invalid request: ' + parsed.error.issues.map(i => i.message).join(', ') },
        { status: 400 }
      )
    }

    const { slidePosition, templateId, inputs, layer_overrides, omit_text } = parsed.data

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

    // 5. Fetch the publisher's logo. #344: workspace-first (personal workspace) with a legacy
    //    fallback. LATENT BUG FIXED: brand_kits has NO `logo_url` column, so the old select silently
    //    returned null and the logo was ALWAYS the default — the brand logo lives in `avatar_url`.
    const { kit: brandKit } = await resolvePersonalBrandKit(serviceClient, user.id, 'avatar_url')
    const logoUrl = (brandKit?.avatar_url as string) || DEFAULT_LOGO_URL

    // 6. Build enriched inputs and storage_config, call ComfyUI proxy
    const enrichedInputs: Record<string, string> = {
      ...inputs,
      logo_url: logoUrl,
      credit: inputs.credit || 'A47 News',
    }

    const storageConfig = {
      supabase_url: process.env.NEXT_PUBLIC_SUPABASE_URL,
      supabase_key: process.env.SUPABASE_SERVICE_ROLE_KEY,
      bucket: 'A47',
      path_prefix: `GraphicEdits/${runId}`,
    }

    console.log('[Render Slide] Calling ComfyUI proxy for slide', slidePosition, 'template:', templateId, 'omit_text:', omit_text, 'image_url:', enrichedInputs.image_url?.slice(0, 120) || '(none)', 'input_keys:', Object.keys(enrichedInputs))

    const vpsRes = await fetch(`${FIGMA_API_URL}/api/comfyui/render-slide`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        template_id: templateId,
        inputs: enrichedInputs,
        storage_config: storageConfig,
        layer_overrides: layer_overrides ?? null,
        omit_text: omit_text || false,
      }),
      signal: AbortSignal.timeout(90_000),
    })

    if (!vpsRes.ok) {
      const errText = await vpsRes.text().catch(() => 'Unknown error')
      console.error('[Render Slide] ComfyUI proxy error:', vpsRes.status, errText.slice(0, 300))

      const statusCode = vpsRes.status === 400 ? 400 : 502
      // Parse VPS error detail if JSON
      let vpsDetail = ''
      try { vpsDetail = JSON.parse(errText)?.detail || '' } catch { vpsDetail = errText.slice(0, 200) }
      const errorMsg = vpsRes.status === 400
        ? `Invalid template or inputs: ${vpsDetail}`
        : `Slide re-render failed: ${vpsDetail || 'ComfyUI error'}`

      return NextResponse.json({ error: errorMsg }, { status: statusCode })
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

    // 7. For omit_text renders, return URL without updating DB
    // (text-free backgrounds are ephemeral, used only for live canvas editing)
    if (omit_text) {
      console.log('[Render Slide] Text-free BG for slide', slidePosition, ':', newImageUrl)
      return NextResponse.json({ image_url: newImageUrl })
    }

    // 8. Atomically update content_outputs for normal (baked) renders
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
            layer_overrides: layer_overrides ?? slide.layer_overrides,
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

    // Compliance (R5): a re-render after approval voids the approval + re-queues. Best-effort.
    try {
      await onContentEdited(serviceClient, contentOutput.id, user.id)
    } catch (e) {
      console.error('[Render Slide] compliance onContentEdited failed:', (e as Error).message)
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
