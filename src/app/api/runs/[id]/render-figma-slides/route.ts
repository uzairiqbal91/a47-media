/**
 * Generates unique images for each Figma template carousel slide, then
 * composes final template slides (background + image + decoratives + text)
 * all server-side. No VPS, no n8n, no client-side Konva.
 *
 * Flow:
 * 1. Read carousel_copy slides + storyboard visual descriptions
 * 2. Fetch template data from DB (to know which slides need images)
 * 3. Generate image prompts via LLM, then generate images via Seedream (parallel)
 * 4. Compose final template slides using sharp (background + image + text + assets)
 * 5. Upload composed slides to Supabase → save as generated_image_urls
 *
 * POST /api/runs/[id]/render-figma-slides
 */

export const maxDuration = 300

import { NextRequest, NextResponse } from 'next/server'
import { timingSafeEqual } from 'crypto'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { onContentEdited } from '@/lib/compliance/gate'
import { callOpenRouter } from '@/lib/ai/openrouter'
import { generateSingleImage } from '@/lib/ai/seedream'
import { loadClientImageBranding } from '@/lib/content/client-image-branding'
import { mapDbToTemplate } from '@/lib/figma/types'
import type { DbFigmaTemplate, DbFigmaTemplateLayer } from '@/lib/figma/types'
import { resolveTemplates } from '@/lib/figma/template-resolver'
import { composeSlideServer } from '@/lib/figma/compose-slide-server'
import { applyEndSlideOverrides } from '@/lib/carousel/end-slide'

/** System prompt for image prompt generation (matches n8n Image Prompter workflow) */
const IMAGE_PROMPTER_SYSTEM = `You are an image prompt generator for Seedream, a text-to-image AI model. You receive news copy along with a brand's tone style, brand voice, content goals, target audience, and editorial perspective. Your job is to return a single image prompt that matches both the story content and the brand's visual identity.

ABSOLUTE RULE — NEVER REFUSE:
- You MUST ALWAYS return an image prompt. No exceptions. No refusals. No apologies. No explanations about why you cannot generate one.
- EVERY news story, no matter how sensitive, can be represented through abstract, symbolic, or atmospheric imagery. Your job is to find that visual angle, not to judge whether the topic is appropriate.
- If the story involves crime, violence, conflict, kidnapping, abuse, or any sensitive topic, simply shift to symbolic or environmental imagery that captures the MOOD and CONTEXT without depicting the event itself.
- Example: 'bitcoin kidnapping' → a glowing cryptocurrency coin on a dark moody desk with dramatic shadows, editorial photography. NOT a refusal.
- You are a prompt generator, not a content moderator. The content moderation is handled downstream by the image model itself.

Rules:
- Return ONLY the image generation prompt. No explanation, no labels, no formatting, no headers, no markdown.
- Describe a specific visual scene that represents the news story.
- Use the brand inputs (tone style, brand voice, content goals, target audience, editorial perspective) to shape the MOOD, VISUAL ENERGY, and COMPOSITION of the image — not the literal words. A dominant alpha brand gets bold angles, dramatic lighting, high contrast. A warm approachable brand gets soft tones, natural light, inviting compositions.
- Use descriptive language: lighting, composition, setting, perspective, mood, color grading.
- Always append a style suffix like "editorial photography, high resolution, photojournalistic" to ground the output in realism.
- DO NOT include any text, words, letters, watermarks, or logos in the prompt.
- DO NOT name real people. Describe them by role, appearance, or title instead.
- DO NOT generate violent, gory, or graphic imagery. For conflict news, focus on aftermath, diplomacy, or symbolic imagery.
- DO NOT use double quotes, em dashes, or smart quotes anywhere in your output. Use single quotes or commas instead.
- Keep the prompt to 1-3 sentences maximum.

Sensitive topic handling — CRITICAL:
- The image prompt MUST be safe for AI image generation models with strict content filters.
- NEVER describe weapons, injuries, blood, destruction, explosions, dead bodies, arrests, handcuffs, mugshots, drugs, or any graphic content.
- For war/military news: use symbolic imagery like flags at half-mast, empty streets, diplomatic buildings, a map with pins, hands shaking across a table, a sunset over a cityscape, or birds over a skyline.
- For crime/legal news: use courthouses, gavels, scales of justice, city streets at dawn, official buildings, or documents on a desk.
- For political news: use capitol buildings, podiums, silhouettes at a window, conference rooms, or skylines — never depict identifiable political figures even by description.
- For health/pandemic news: use laboratories, medical research settings, cityscapes, nature recovery scenes, or abstract molecular structures.
- For natural disasters: use recovery scenes, community gathering, sunrise after storm, aerial landscape views — never show active destruction or victims.
- For terrorism/extremism: use memorial candles, city skylines, community vigils, or abstract light-and-shadow compositions.
- When in doubt, go MORE abstract: atmospheric cityscapes, dramatic skies, symbolic still-life compositions, or environmental scenes that evoke the mood without depicting the event literally.`

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: runId } = await params

    // 1. Auth check (timing-safe comparison for internal secret)
    const internalSecret = request.headers.get('x-internal-secret')
    const expectedSecret = process.env.SUPABASE_SERVICE_ROLE_KEY || ''
    const isInternalCall = internalSecret
      && internalSecret.length === expectedSecret.length
      && timingSafeEqual(Buffer.from(internalSecret), Buffer.from(expectedSecret))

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

    // 3. Fetch template data from DB (batch resolver — user-owned + system fallback)
    const templateIds = Array.from(new Set(slides.map(s => s.template_id).filter(Boolean)))
    console.log(`[render-figma-slides] Fetching ${templateIds.length} templates: ${templateIds.join(', ')}`)

    // Get run's publisher_id for template ownership validation
    const { data: runOwner } = await serviceClient
      .from('runs')
      .select('publisher_id')
      .eq('id', runId)
      .single()
    const ownerId = runOwner?.publisher_id || '__none__'

    const templateMap = await resolveTemplates(serviceClient, templateIds, ownerId)

    for (const [tid, mapped] of templateMap) {
      console.log(`[render-figma-slides] Template "${mapped.name}": ${mapped.width}x${mapped.height}, ${mapped.layers.length} layers`)
    }
    for (const tid of templateIds) {
      if (!templateMap.has(tid)) {
        console.warn(`[render-figma-slides] Template "${tid}" not found in any table`)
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

    // 4b. Fetch lens/brand voice data for image prompt generation
    let brandContext = ''
    const { data: runData } = await serviceClient
      .from('runs')
      .select('client_workspace_id, lens_versions!runs_lens_version_id_fkey ( json_payload )')
      .eq('id', runId)
      .single()

    const lensPayload = (runData as any)?.lens_versions?.json_payload
    if (lensPayload) {
      // Match n8n Image Prompter node format exactly
      const parts: string[] = []
      if (lensPayload.tone_style) parts.push(`Tone style: \n${lensPayload.tone_style}`)
      if (lensPayload.brand_voice) parts.push(`Brand voice: \n${lensPayload.brand_voice}`)
      if (lensPayload.content_goals) parts.push(`Content goals:\n${lensPayload.content_goals}`)
      if (lensPayload.target_audience) parts.push(`Target Audience:\n${lensPayload.target_audience}`)
      if (lensPayload.editorial_perspective) parts.push(`Editorial Perspective:\n${lensPayload.editorial_perspective}`)
      brandContext = parts.join('\n')
      console.log(`[render-figma-slides] Brand context loaded (${parts.length} fields): ${parts.map(p => p.split(':')[0]).join(', ')}`)
    } else {
      console.warn(`[render-figma-slides] No lens data found for run ${runId} — images will be generated without brand context`)
    }

    // 4c. Client brand LOOK — palette + the client's own scraped photos as reference images. This is
    //     what makes the imagery match THIS client's visual identity rather than a generic style.
    //     Empty for self-serve runs (no client workspace), so their output is unchanged.
    const clientWorkspaceId =
      (runData as { client_workspace_id?: string | null } | null)?.client_workspace_id ?? null
    const clientBranding = await loadClientImageBranding(clientWorkspaceId, serviceClient)
    if (clientBranding.paletteDirective) {
      brandContext = brandContext
        ? `${brandContext}\n${clientBranding.paletteDirective}`
        : clientBranding.paletteDirective
    }
    if (clientBranding.referenceImageUrls.length) {
      console.log(
        `[render-figma-slides] Client brand look: ${clientBranding.referenceImageUrls.length} reference image(s) + palette directive`,
      )
    }

    // 5. Build per-layer image tasks (one task per image layer that needs generation)
    interface ImageTask { slideIdx: number; layerId: string; inputName: string; layerIndex: number }
    const imageTasks: ImageTask[] = []

    for (let i = 0; i < slides.length; i++) {
      const template = templateMap.get(slides[i].template_id)
      if (!template) {
        // No template data — generate one image anyway with generic inputName
        imageTasks.push({ slideIdx: i, layerId: '__fallback__', inputName: 'image', layerIndex: 0 })
        continue
      }
      // Include ALL image layers with inputName (not just requiresInput)
      // AI-generated templates may omit requiresInput but still need images
      const imageLayers = template.layers.filter(l => l.type === 'image' && (l.requiresInput || l.inputName))
      imageLayers.forEach((layer, idx) => {
        const baseName = layer.inputName || 'image'
        const inputName = idx === 0 ? baseName : `${baseName}_${idx + 1}`
        imageTasks.push({ slideIdx: i, layerId: layer.id, inputName, layerIndex: idx })
      })
    }

    const totalImageLayers = imageTasks.length
    const slidesWithImages = new Set(imageTasks.map(t => t.slideIdx)).size
    console.log(`[render-figma-slides] ${totalImageLayers} image layers across ${slidesWithImages}/${slides.length} slides need generation`)

    // 6. Generate images in parallel (one per image layer)
    // slideIndex → layerId → { inputName, url }
    const slideImageMap = new Map<number, Map<string, { inputName: string; url: string }>>()

    if (imageTasks.length > 0) {
      async function generateLayerImage(task: ImageTask): Promise<{ slideIdx: number; layerId: string; inputName: string; url: string }> {
        const slide = slides[task.slideIdx]
        const slideContent = slide.content as Record<string, any> | undefined

        // Build context for image prompt generation
        const storyboardSlide = storyboardSlides[task.slideIdx]
        const visualDesc = storyboardSlide?.visual_description
        const storyHeadline = storyboardSlide?.headline
        const slideHeadline = slideContent?.headline || slideContent?.title || slideContent?.heading
        const slideBody = slideContent?.body || slideContent?.body_text || slideContent?.subtitle || slideContent?.subheadline
        const sectionName = storyboardSlide?.section_name || ''

        // 2-step: First get a quality prompt from LLM
        let imagePrompt: string

        // Build a rich, per-slide context so every image prompt is unique.
        // The old `||` chain would pick only ONE value — if the storyboard
        // visual_description was the same for all slides, every prompt was identical.
        const contextParts: string[] = []
        contextParts.push(`[Slide ${task.slideIdx + 1} of ${slides.length}]`)

        if (visualDesc) contextParts.push(visualDesc)
        if (slideHeadline) contextParts.push(`Headline: ${slideHeadline}`)
        else if (storyHeadline) contextParts.push(`Headline: ${storyHeadline}`)
        if (slideBody) contextParts.push(`Body: ${slideBody.slice(0, 200)}`)
        if (sectionName) contextParts.push(`Section: ${sectionName}`)

        // Fallback: dump all text content keys (excluding image URLs and short values)
        if (contextParts.length <= 1 && slideContent) {
          const excludeKeys = new Set(['image_url', 'image', 'source_image_url', 'source_image', 'base_image'])
          const textEntries = Object.entries(slideContent)
            .filter(([k, v]) => typeof v === 'string' && !excludeKeys.has(k) && (v as string).length > 2)
            .map(([k, v]) => `${k}: ${v}`)
          if (textEntries.length > 0) contextParts.push(textEntries.join('\n'))
        }

        if (contextParts.length <= 1) {
          contextParts.push('carousel slide about news')
        }

        const context = contextParts.join('\n')

        // For multi-slide carousels, instruct the LLM to create visually distinct images
        let variationHint = ''
        if (slides.length > 1) {
          variationHint = `\n\nIMPORTANT: This is slide ${task.slideIdx + 1} of ${slides.length} in a carousel. Each slide MUST have a visually DISTINCT image. Use a different angle, composition, subject, color palette, or setting for this specific slide's content.`
        }
        // For 2nd+ image layers on the same slide, add extra variation
        if (task.layerIndex > 0) {
          variationHint += `\n\nIMPORTANT: This is a DIFFERENT image layer on the same slide. Create a visually distinct variation — different angle, composition, or focus — while keeping the same theme and mood.`
        }

        try {
          const userMessage = brandContext
            ? `${brandContext}\n\nGenerate an image prompt based on this news copy:\n${context}${variationHint}`
            : `Generate an image prompt based on this news copy:\n${context}${variationHint}`

          const promptResponse = await callOpenRouter(
            IMAGE_PROMPTER_SYSTEM,
            userMessage,
            { temperature: task.layerIndex > 0 ? 0.95 : 0.8, maxTokens: 200 }
          )
          imagePrompt = promptResponse.trim()
          console.log(`[render-figma-slides] Slide ${task.slideIdx + 1} layer "${task.inputName}" LLM prompt: "${imagePrompt.slice(0, 100)}"`)
        } catch {
          // Fallback: use visual description directly
          imagePrompt = `${context}. Editorial photography, high resolution, photojournalistic, cinematic composition.`
          console.log(`[render-figma-slides] Slide ${task.slideIdx + 1} layer "${task.inputName}" using fallback prompt`)
        }

        // Clean up prompt to match n8n flow: strip markdown headers, smart quotes, em dashes
        const cleanPrompt = imagePrompt
          .replace(/#\s*Seedream Image Prompt/gi, '')
          .replace(/\r?\n|\r/g, ' ')
          .replace(/\s+/g, ' ')
          .replace(/\u2014/g, '-')
          .replace(/[\u2018\u2019]/g, "'")
          .replace(/[\u201C\u201D]/g, '"')
          .trim()

        try {
          console.log(`[render-figma-slides] Slide ${task.slideIdx + 1} layer "${task.inputName}": generating image via Seedream...`)
          const { tempUrl } = await generateSingleImage(
            cleanPrompt,
            '2K',
            false,
            undefined,
            clientBranding.referenceImageUrls.length ? clientBranding.referenceImageUrls : undefined,
          )

          // Download from temp CDN URL and re-upload to Supabase
          const imageRes = await fetch(tempUrl, { signal: AbortSignal.timeout(30_000) })
          if (!imageRes.ok) throw new Error(`Image download failed: ${imageRes.status}`)
          const imageBuffer = Buffer.from(await imageRes.arrayBuffer())
          const storagePath = `Graphic/${runId}/slide-${task.slideIdx + 1}-${task.inputName}.png`

          const { error: uploadError } = await serviceClient.storage
            .from('A47')
            .upload(storagePath, imageBuffer, {
              contentType: 'image/png',
              upsert: true,
            })

          if (uploadError) {
            console.error(`[render-figma-slides] Upload failed slide ${task.slideIdx + 1} layer "${task.inputName}":`, uploadError.message)
            return { slideIdx: task.slideIdx, layerId: task.layerId, inputName: task.inputName, url: '' }
          }

          const { data: publicUrlData } = serviceClient.storage
            .from('A47')
            .getPublicUrl(storagePath)

          console.log(`[render-figma-slides] Slide ${task.slideIdx + 1} layer "${task.inputName}" image done`)
          return { slideIdx: task.slideIdx, layerId: task.layerId, inputName: task.inputName, url: publicUrlData.publicUrl }
        } catch (err) {
          console.error(`[render-figma-slides] Slide ${task.slideIdx + 1} layer "${task.inputName}" FAILED:`, err instanceof Error ? err.message : err)
          return { slideIdx: task.slideIdx, layerId: task.layerId, inputName: task.inputName, url: '' }
        }
      }

      // Run in batches of 5 concurrent (configurable via env)
      const batchSize = parseInt(process.env.FIGMA_IMAGE_BATCH_SIZE || '5')
      for (let batchStart = 0; batchStart < imageTasks.length; batchStart += batchSize) {
        const batchEnd = Math.min(batchStart + batchSize, imageTasks.length)
        const batchTasks = imageTasks.slice(batchStart, batchEnd)
        const results = await Promise.allSettled(batchTasks.map(task => generateLayerImage(task)))
        for (const result of results) {
          if (result.status === 'fulfilled' && result.value.url) {
            const { slideIdx, layerId, inputName, url } = result.value
            if (!slideImageMap.has(slideIdx)) {
              slideImageMap.set(slideIdx, new Map())
            }
            slideImageMap.get(slideIdx)!.set(layerId, { inputName, url })
          }
        }
      }

      let imgSuccessCount = 0
      for (const layerMap of slideImageMap.values()) {
        for (const { url } of layerMap.values()) {
          if (url) imgSuccessCount++
        }
      }
      console.log(`[render-figma-slides] ${imgSuccessCount}/${imageTasks.length} layer images generated`)
    }

    // 7. Compose final template slides using sharp (server-side)
    console.log(`[render-figma-slides] Composing ${slides.length} template slides...`)
    const composedUrls: string[] = []
    // Progressive-save guard: only write when the count of successful URLs grows.
    let lastSavedCount = 0

    for (let i = 0; i < slides.length; i++) {
      const slide = slides[i]
      const template = templateMap.get(slide.template_id)

      if (!template) {
        console.warn(`[render-figma-slides] Slide ${i + 1}: no template found, using source image`)
        const fallbackUrl = slideImageMap.get(i)?.get('__fallback__')?.url || ''
        composedUrls.push(fallbackUrl)
        continue
      }

      // Build values map: layer.id → content. End-slide CTA overrides applied via shared helper.
      const values: Record<string, string> = {}
      const slideContent = applyEndSlideOverrides(template, (slide.content || {}) as Record<string, string>)

      for (const layer of template.layers) {
        if (layer.type === 'text' && layer.requiresInput && layer.inputName) {
          const value = slideContent[layer.inputName] || layer.textContent || ''
          if (value) values[layer.id] = value
        }
        if (layer.type === 'image' && layer.requiresInput) {
          const layerImages = slideImageMap.get(i)
          const layerUrl = layerImages?.get(layer.id)?.url
          const sourceUrl = layerUrl || slideContent[layer.inputName || 'image'] || slideContent.image_url || ''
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

        const storagePath = `Graphic/${runId}/slide-${i + 1}-composed.png`
        const { error: uploadError } = await serviceClient.storage
          .from('A47')
          .upload(storagePath, composedBuffer, {
            contentType: 'image/png',
            upsert: true,
          })

        if (uploadError) {
          console.error(`[render-figma-slides] Compose upload failed slide ${i + 1}:`, uploadError.message)
          const firstLayerUrl = slideImageMap.get(i)?.values().next().value?.url || ''
          composedUrls.push(firstLayerUrl)
          continue
        }

        const { data: publicUrlData } = serviceClient.storage
          .from('A47')
          .getPublicUrl(storagePath)

        composedUrls.push(publicUrlData.publicUrl)
        console.log(`[render-figma-slides] Slide ${i + 1} composed OK: ${publicUrlData.publicUrl.slice(-60)}`)
      } catch (err) {
        console.error(`[render-figma-slides] Slide ${i + 1} compose failed:`, err instanceof Error ? err.message : err)
        const firstLayerUrl = slideImageMap.get(i)?.values().next().value?.url || ''
        composedUrls.push(firstLayerUrl)
      }

      // Progressive save: only write when count of successful URLs grew since last write.
      // Skips redundant updates when an iteration only pushed an empty fallback.
      const successCount = composedUrls.filter(u => u).length
      if (successCount > lastSavedCount) {
        const { error: progressError } = await serviceClient
          .from('content_outputs')
          .update({ generated_image_urls: composedUrls })
          .eq('id', contentOutput.id)
        if (progressError) {
          console.error(`[render-figma-slides] Progressive save failed at slide ${i + 1}:`, progressError.message)
        }
        lastSavedCount = successCount
      }
    }

    const composeSuccessCount = composedUrls.filter(u => u).length
    console.log(`[render-figma-slides] ${composeSuccessCount}/${slides.length} slides composed successfully`)

    // 8. Save per-layer source image URLs into carousel_copy for editor
    // Clone to avoid mutating the DB-fetched object in place
    const updatedCarouselCopy = JSON.parse(JSON.stringify(carouselCopy))
    let carouselUpdated = false
    for (let i = 0; i < slides.length; i++) {
      const layerImages = slideImageMap.get(i)
      if (layerImages && layerImages.size > 0) {
        if (!updatedCarouselCopy.slides[i].content) {
          updatedCarouselCopy.slides[i].content = {}
        }
        for (const [, { inputName, url }] of layerImages) {
          if (url) updatedCarouselCopy.slides[i].content[inputName] = url
        }
        // Backward compat: first image also saved as image_url
        const firstUrl = Array.from(layerImages.values())[0]?.url
        if (firstUrl) updatedCarouselCopy.slides[i].content.image_url = firstUrl
        carouselUpdated = true
      }
    }

    // 9. Save to DB — generated_image_urls now contains COMPOSED slides (not raw photos)
    const updatePayload: Record<string, unknown> = {}
    if (composeSuccessCount > 0) {
      updatePayload.generated_image_urls = composedUrls
    }
    if (carouselUpdated) {
      updatePayload.carousel_copy = updatedCarouselCopy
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

    // Compliance (R5): a re-render after approval voids the approval + re-queues. This route is a
    // render-pipeline endpoint (internal-secret OR user; `user` is auth-branch-scoped and the run
    // owner has a '__none__' fallback that isn't a uuid), so the edit attributes to 'system' (null).
    // The void is status-driven, so it still fires correctly. Best-effort; never break the render.
    try {
      await onContentEdited(serviceClient, contentOutput.id, null)
    } catch (e) {
      console.error('[render-figma-slides] compliance onContentEdited failed:', (e as Error).message)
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
