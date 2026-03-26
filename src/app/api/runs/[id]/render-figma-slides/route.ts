/**
 * Generates unique images for each Figma template carousel slide, then
 * composes final template slides (background + image + decoratives + text)
 * all server-side. No VPS, no n8n, no client-side Konva.
 *
 * Flow:
 * 1. Read carousel_copy slides + storyboard visual descriptions
 * 2. Fetch template data from DB (to know which slides need images)
 * 3. Generate image prompts via LLM, then generate images via Gemini (parallel)
 * 4. Compose final template slides using sharp (background + image + text + assets)
 * 5. Upload composed slides to Supabase → save as generated_image_urls
 *
 * POST /api/runs/[id]/render-figma-slides
 */

export const maxDuration = 300

import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { callOpenRouter, callOpenRouterImageGen } from '@/lib/ai/openrouter'
import { mapDbToTemplate } from '@/lib/figma/types'
import type { DbFigmaTemplate, DbFigmaTemplateLayer } from '@/lib/figma/types'
import { composeSlideServer } from '@/lib/figma/compose-slide-server'

/** System prompt for image prompt generation (adapted from n8n Image Prompter) */
const IMAGE_PROMPTER_SYSTEM = `You are an image prompt generator for an AI image model. You receive news copy and must return a single image prompt.

ABSOLUTE RULE — NEVER REFUSE:
- You MUST ALWAYS return an image prompt. No exceptions. No refusals. No apologies.
- EVERY news story can be represented through abstract, symbolic, or atmospheric imagery.
- If the story involves crime, violence, conflict, or sensitive topics, use symbolic or environmental imagery that captures the MOOD without depicting the event.

Rules:
- Return ONLY the image generation prompt. No explanation, no labels, no formatting.
- Describe a specific visual scene that represents the news story.
- Use descriptive language: lighting, composition, setting, perspective, mood, color grading.
- Always append a style suffix like "editorial photography, high resolution, photojournalistic" to ground the output.
- DO NOT include any text, words, letters, watermarks, or logos in the prompt.
- DO NOT name real people. Describe them by role or appearance instead.
- DO NOT describe weapons, injuries, blood, destruction, or graphic content.
- For war/military: use flags, empty streets, diplomatic buildings, maps, handshakes.
- For crime/legal: use courthouses, gavels, scales of justice, city streets at dawn.
- For political: use capitol buildings, podiums, silhouettes, conference rooms.
- Keep the prompt to 1-3 sentences maximum.
- DO NOT use double quotes or em dashes in your output.`

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: runId } = await params

    // 1. Auth check
    const internalSecret = request.headers.get('x-internal-secret')
    const isInternalCall = internalSecret && internalSecret === process.env.SUPABASE_SERVICE_ROLE_KEY

    if (!isInternalCall) {
      const supabase = await createClient()
      const { data: { user }, error: authError } = await supabase.auth.getUser()
      if (authError || !user) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
      }

      const { data: run } = await supabase
        .from('runs')
        .select('id')
        .eq('id', runId)
        .eq('publisher_id', user.id)
        .single()

      if (!run) {
        return NextResponse.json({ error: 'Run not found' }, { status: 404 })
      }
    }

    if (!process.env.OPENROUTER_API_KEY) {
      return NextResponse.json({ error: 'OpenRouter not configured' }, { status: 503 })
    }

    // 2. Get current content output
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

    console.log(`[render-figma-slides] Processing ${slides.length} slides for run ${runId}`)

    // 3. Fetch template data from DB
    const templateIds = Array.from(new Set(slides.map(s => s.template_id).filter(Boolean)))
    console.log(`[render-figma-slides] Fetching ${templateIds.length} templates: ${templateIds.join(', ')}`)

    const { data: templateRows, error: tErr } = await serviceClient
      .from('figma_templates')
      .select('*')
      .in('id', templateIds)

    const { data: layerRows, error: lErr } = await serviceClient
      .from('figma_template_layers')
      .select('*')
      .in('template_id', templateIds)
      .order('layer_order', { ascending: true })

    if (tErr || lErr) {
      console.error('[render-figma-slides] Template fetch error:', tErr?.message || lErr?.message)
    }

    // Build template map
    const templateMap = new Map<string, ReturnType<typeof mapDbToTemplate>>()
    if (templateRows && layerRows) {
      for (const t of templateRows as DbFigmaTemplate[]) {
        const tLayers = (layerRows as DbFigmaTemplateLayer[]).filter(l => l.template_id === t.id)
        const mapped = mapDbToTemplate(t, tLayers)
        templateMap.set(t.id, mapped)
        console.log(`[render-figma-slides] Template "${mapped.name}": ${mapped.width}x${mapped.height}, ${mapped.layers.length} layers`)
      }
    }

    // 4. Fetch storyboard visual descriptions
    let storyboardSlides: Array<{
      visual_description?: string
      headline?: string
      body_text?: string
      section_name?: string
    }> = []

    const { data: artifact } = await serviceClient
      .from('artifacts')
      .select('content')
      .eq('run_id', runId)
      .eq('artifact_type', 'storyboard')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()

    if (artifact?.content?.graphic_structure?.slides_or_sections) {
      storyboardSlides = artifact.content.graphic_structure.slides_or_sections
      console.log(`[render-figma-slides] Found ${storyboardSlides.length} storyboard sections`)
    }

    // 5. Detect which slides need image generation
    const slidesNeedingImages: number[] = []
    for (let i = 0; i < slides.length; i++) {
      const template = templateMap.get(slides[i].template_id)
      if (!template) {
        slidesNeedingImages.push(i) // No template data — generate image anyway
        continue
      }
      const hasImageLayer = template.layers.some(l => l.type === 'image' && l.requiresInput)
      if (hasImageLayer) {
        slidesNeedingImages.push(i)
      }
    }
    console.log(`[render-figma-slides] ${slidesNeedingImages.length}/${slides.length} slides need image generation`)

    // 6. Generate images in parallel (only for slides with image layers)
    const sourceImageUrls: string[] = new Array(slides.length).fill('')

    if (slidesNeedingImages.length > 0) {
      async function generateSlideImage(slideIdx: number): Promise<{ index: number; url: string }> {
        const slide = slides[slideIdx]
        const slideContent = slide.content as Record<string, any> | undefined

        // Build context for image prompt generation
        const storyboardSlide = storyboardSlides[slideIdx]
        const visualDesc = storyboardSlide?.visual_description
        const storyHeadline = storyboardSlide?.headline
        const slideHeadline = slideContent?.headline || slideContent?.title || slideContent?.heading
        const slideBody = slideContent?.body || slideContent?.subtitle || slideContent?.subheadline
        const sectionName = storyboardSlide?.section_name || ''

        // 2-step: First get a quality prompt from LLM
        let imagePrompt: string
        const context = visualDesc
          || storyHeadline
          || slideHeadline
          || slideBody?.slice(0, 300)
          || `${sectionName || 'carousel'} slide about news`

        try {
          const promptResponse = await callOpenRouter(
            IMAGE_PROMPTER_SYSTEM,
            `Generate an image prompt based on this news copy:\n${context}`,
            { temperature: 0.8, maxTokens: 200 }
          )
          imagePrompt = promptResponse.trim()
          console.log(`[render-figma-slides] Slide ${slideIdx + 1} LLM prompt: "${imagePrompt.slice(0, 100)}"`)
        } catch {
          // Fallback: use visual description directly
          imagePrompt = `${context}. Editorial photography, high resolution, photojournalistic, cinematic composition.`
          console.log(`[render-figma-slides] Slide ${slideIdx + 1} using fallback prompt`)
        }

        // Generate the actual image
        const fullPrompt = `Generate ONLY a photographic image with NO text, NO words, NO numbers, NO letters, NO typography anywhere. Pure photography only.\n\n${imagePrompt}`

        try {
          console.log(`[render-figma-slides] Slide ${slideIdx + 1}/${slides.length}: generating image...`)
          const { base64Data, mimeType } = await callOpenRouterImageGen(fullPrompt, '1:1')

          const imageBuffer = Buffer.from(base64Data, 'base64')
          const ext = mimeType === 'image/jpeg' ? 'jpg' : 'png'
          const storagePath = `Graphic/${runId}/slide-${slideIdx + 1}-source.${ext}`

          const { error: uploadError } = await serviceClient.storage
            .from('A47')
            .upload(storagePath, new Uint8Array(imageBuffer), {
              contentType: mimeType,
              upsert: true,
            })

          if (uploadError) {
            console.error(`[render-figma-slides] Upload failed slide ${slideIdx + 1}:`, uploadError.message)
            return { index: slideIdx, url: '' }
          }

          const { data: publicUrlData } = serviceClient.storage
            .from('A47')
            .getPublicUrl(storagePath)

          console.log(`[render-figma-slides] Slide ${slideIdx + 1} image done`)
          return { index: slideIdx, url: publicUrlData.publicUrl }
        } catch (err) {
          console.error(`[render-figma-slides] Slide ${slideIdx + 1} FAILED:`, err instanceof Error ? err.message : err)
          return { index: slideIdx, url: '' }
        }
      }

      // Run in batches of 3 concurrent
      const batchSize = 3
      for (let batchStart = 0; batchStart < slidesNeedingImages.length; batchStart += batchSize) {
        const batchEnd = Math.min(batchStart + batchSize, slidesNeedingImages.length)
        const batchIndices = slidesNeedingImages.slice(batchStart, batchEnd)
        const results = await Promise.allSettled(batchIndices.map(idx => generateSlideImage(idx)))
        for (const result of results) {
          if (result.status === 'fulfilled') {
            sourceImageUrls[result.value.index] = result.value.url
          }
        }
      }

      const imgSuccessCount = sourceImageUrls.filter(u => u).length
      console.log(`[render-figma-slides] ${imgSuccessCount}/${slidesNeedingImages.length} images generated`)
    }

    // 7. Compose final template slides using sharp (server-side)
    console.log(`[render-figma-slides] Composing ${slides.length} template slides...`)
    const composedUrls: string[] = []

    for (let i = 0; i < slides.length; i++) {
      const slide = slides[i]
      const template = templateMap.get(slide.template_id)

      if (!template) {
        console.warn(`[render-figma-slides] Slide ${i + 1}: no template found, using source image`)
        composedUrls.push(sourceImageUrls[i] || '')
        continue
      }

      // Build values map: layer.id → content
      const values: Record<string, string> = {}
      const slideContent = (slide.content || {}) as Record<string, string>

      for (const layer of template.layers) {
        if (layer.type === 'text' && layer.requiresInput && layer.inputName) {
          const value = slideContent[layer.inputName]
          if (value) values[layer.id] = value
        }
        if (layer.type === 'image' && layer.requiresInput) {
          const sourceUrl = sourceImageUrls[i] || slideContent.image_url || ''
          if (sourceUrl) values[layer.id] = sourceUrl
        }
      }

      try {
        console.log(`[render-figma-slides] Composing slide ${i + 1}: "${template.name}" (${template.width}x${template.height}, ${template.layers.length} layers)`)

        const composedBuffer = await composeSlideServer({
          width: template.width,
          height: template.height,
          layers: template.layers,
          values,
          background: template.background,
        })

        // Upload composed slide
        const storagePath = `Graphic/${runId}/slide-${i + 1}-composed.png`
        const { error: uploadError } = await serviceClient.storage
          .from('A47')
          .upload(storagePath, new Uint8Array(composedBuffer), {
            contentType: 'image/png',
            upsert: true,
          })

        if (uploadError) {
          console.error(`[render-figma-slides] Compose upload failed slide ${i + 1}:`, uploadError.message)
          composedUrls.push(sourceImageUrls[i] || '')
          continue
        }

        const { data: publicUrlData } = serviceClient.storage
          .from('A47')
          .getPublicUrl(storagePath)

        composedUrls.push(publicUrlData.publicUrl)
        console.log(`[render-figma-slides] Slide ${i + 1} composed OK: ${publicUrlData.publicUrl.slice(-60)}`)
      } catch (err) {
        console.error(`[render-figma-slides] Slide ${i + 1} compose failed:`, err instanceof Error ? err.message : err)
        composedUrls.push(sourceImageUrls[i] || '')
      }
    }

    const composeSuccessCount = composedUrls.filter(u => u).length
    console.log(`[render-figma-slides] ${composeSuccessCount}/${slides.length} slides composed successfully`)

    // 8. Save source image URLs into carousel_copy for editor
    let carouselUpdated = false
    for (let i = 0; i < slides.length; i++) {
      if (sourceImageUrls[i]) {
        if (!carouselCopy.slides[i].content) {
          carouselCopy.slides[i].content = {}
        }
        carouselCopy.slides[i].content.image_url = sourceImageUrls[i]
        carouselUpdated = true
      }
    }

    // 9. Save to DB — generated_image_urls now contains COMPOSED slides (not raw photos)
    const updatePayload: Record<string, unknown> = {}
    if (composeSuccessCount > 0) {
      updatePayload.generated_image_urls = composedUrls
    }
    if (carouselUpdated) {
      updatePayload.carousel_copy = carouselCopy
    }

    if (Object.keys(updatePayload).length > 0) {
      const { error: updateError } = await serviceClient
        .from('content_outputs')
        .update(updatePayload)
        .eq('id', contentOutput.id)

      if (updateError) {
        console.error('[render-figma-slides] DB update error:', updateError.message)
        return NextResponse.json({ error: 'Failed to save' }, { status: 500 })
      }
    }

    return NextResponse.json({
      success: true,
      image_urls: composedUrls,
      rendered: composeSuccessCount,
      total: slides.length,
    })
  } catch (error) {
    console.error('[render-figma-slides] Error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
