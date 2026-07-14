import { NextResponse } from 'next/server'
import { callOpenRouter, parseAIResponse, GENERATE_CAROUSEL_STRUCTURE_DYNAMIC, GENERATE_CAROUSEL_COPY } from '@/lib/ai'
import { getTemplatesForCarousel, formatTemplatesForPrompt, buildTemplateLimitsLookup, enforceTextLimits } from '@/lib/templates'
import { formatFigmaTemplatesForPrompt, buildFigmaTemplateLimitsLookup } from '@/lib/figma/format-for-prompt'
import { normalizeFigmaSlideContent } from '@/lib/figma/content-mapper'
import type { DbFigmaTemplateLayer } from '@/lib/figma/types'
import type { ContentGenContext } from './types'

/**
 * CAROUSEL FORMAT: two-step generation.
 * Two sub-paths: (1) Figma template assignments → generate copy only, or
 * (2) standard path where the AI selects A47 templates then writes copy.
 */
export async function generateCarousel(ctx: ContentGenContext): Promise<NextResponse> {
  const { runId, supabase, serviceClient, user, run, news, format, storyboard, storyboardArtifact, lensMarkdown, brandContext, language = 'en', refundCredits } = ctx

  // Language directive (U5 / KTD8). No-op for the default 'en'; instructs non-English copy for
  // later locales. Scoped to the spoken/visible copy — image prompts stay English by design.
  const languageDirective =
    language && language !== 'en'
      ? `\nIMPORTANT: Write all slide copy in ${language} (BCP-47). Keep numbers and percentages in Latin digits.\n`
      : ''

  // Check if this run has Figma template assignments (user-selected templates)
  const { data: runMeta } = await supabase.from('runs').select('metadata').eq('id', runId).single()
  const figmaAssignments = (runMeta?.metadata as Record<string, unknown> | null)?.slideTemplateAssignments as
    { slideIndex: number; templateId: string }[] | undefined

  if (figmaAssignments && figmaAssignments.length > 0) {
    // ========================================
    // FIGMA TEMPLATE PATH: Skip structure, generate copy only
    // ========================================

    // Fetch all unique Figma templates and their layers (user's + system)
    const uniqueTemplateIds = Array.from(new Set(figmaAssignments.map(a => a.templateId)))
    const templatesWithLayers = new Map<string, { name: string; width: number; height: number; layers: DbFigmaTemplateLayer[] }>()

    // Try user's figma_templates first
    const { data: tplRows } = await serviceClient
      .from('figma_templates')
      .select('*')
      .in('id', uniqueTemplateIds)
      .eq('publisher_id', user.id)

    if (tplRows) {
      const foundIds = tplRows.map(t => t.id)
      const { data: layerRows } = await serviceClient
        .from('figma_template_layers')
        .select('*')
        .in('template_id', foundIds)
        .order('layer_order')

      for (const tpl of tplRows) {
        const tplLayers = (layerRows || []).filter((l: DbFigmaTemplateLayer) => l.template_id === tpl.id)
        templatesWithLayers.set(tpl.id, {
          name: tpl.name,
          width: tpl.width,
          height: tpl.height,
          layers: tplLayers,
        })
      }
    }

    // For any not found in figma_templates, check system_templates (A47 defaults)
    const stillMissing = uniqueTemplateIds.filter(id => !templatesWithLayers.has(id))
    if (stillMissing.length > 0) {
      const { data: sysTplRows } = await serviceClient
        .from('system_templates')
        .select('*')
        .in('id', stillMissing)

      if (sysTplRows) {
        const sysIds = sysTplRows.map(t => t.id)
        const { data: sysLayerRows } = await serviceClient
          .from('system_template_layers')
          .select('*')
          .in('template_id', sysIds)
          .order('layer_order')

        for (const tpl of sysTplRows) {
          const tplLayers = (sysLayerRows || []).filter((l: DbFigmaTemplateLayer) => l.template_id === tpl.id)
          templatesWithLayers.set(tpl.id, {
            name: tpl.name,
            width: tpl.width,
            height: tpl.height,
            layers: tplLayers,
          })
        }
      }
    }

    // Verify all requested templates were found
    const missingTemplates = uniqueTemplateIds.filter(id => !templatesWithLayers.has(id))
    if (missingTemplates.length > 0) {
      console.warn(`[content] Templates not found or not owned by user: ${missingTemplates.join(', ')}`)
      await refundCredits('figma template access denied')
      return NextResponse.json(
        { error: 'One or more templates not found. Please select valid templates.' },
        { status: 403 }
      )
    }

    // Build AI prompt context from Figma templates
    const figmaTemplateContext = formatFigmaTemplatesForPrompt(figmaAssignments, templatesWithLayers)
    const figmaTemplateLimits = buildFigmaTemplateLimitsLookup(templatesWithLayers)

    // Build carousel structure from user assignments (no AI needed)
    const carouselStructure = {
      graphic_format: `carousel_${figmaAssignments.length}`,
      total_slides: figmaAssignments.length,
      news_id: news.id,
      artifact_id: storyboardArtifact?.id,
      slides: figmaAssignments.map((a, idx) => {
        const tpl = templatesWithLayers.get(a.templateId)
        const hasImageInput = tpl?.layers.some(l => l.layer_type === 'image' && l.requires_input)
        return {
          position: idx + 1,
          slide_type: idx === 0 ? 'intro' : idx === figmaAssignments.length - 1 ? 'end_slide' : 'content',
          template_id: a.templateId,
          figma_template_name: tpl?.name || '',
          requires_image: !!hasImageInput,
        }
      }),
      figma_template_mode: true,
    }

    // Generate copy with AI (single step — structure is already defined)
    const figmaCopyPrompt = `
Write copy for each slide based on this news article and template assignments.

## NEWS ARTICLE
**Title:** ${news?.title || 'Untitled Article'}

**Content:**
${news?.deep_research_article || news?.summary || '(No article content available)'}

## APPROVED STORYBOARD
${JSON.stringify(storyboard, null, 2)}

## TEMPLATE ASSIGNMENTS AND TEXT FIELDS
${figmaTemplateContext}

## TEMPLATE TEXT LIMITS (CRITICAL — use these exact limits)
${JSON.stringify(figmaTemplateLimits, null, 2)}

## CREATOR LENS
${lensMarkdown}
${brandContext ? `\n${brandContext}\n` : ''}${languageDirective}
## INSTRUCTIONS
1. For each slide, write copy for ALL text fields defined in the template
2. Use the field names EXACTLY as shown (e.g., "headline", "subtitle", "body")
3. Respect word count and character limits strictly
4. Tell a coherent story across all slides
5. Do NOT include image_url — images are generated separately by the system
6. For the LAST slide (end slide): the "cta_text" or "subtitle" field MUST be a story-specific call-to-action of at least 10-15 words that references the article topic. Do NOT write a generic short CTA like "Follow for research". Write something like "Follow for the latest updates on [specific topic from this article]". The headline on end slides is handled by the template — skip or leave blank.

## OUTPUT FORMAT
Return JSON:
{
  "story_summary": "2-sentence summary",
  "slides": [
    {
      "position": 1,
      "template_id": "<figma template ID>",
      "content": {
        "<field_name>": "text content here",
        ...
      },
      "word_counts": { "<field_name>": <count>, ... }
    }
  ]
}

IMPORTANT: Use the EXACT template IDs from the assignments. Field names must match the template definitions.
`.trim()

    const copyResponse = await callOpenRouter(
      GENERATE_CAROUSEL_COPY,
      figmaCopyPrompt,
      {
        temperature: 0.7,
        maxTokens: 8192,
        responseFormat: { type: 'json_object' },
      }
    )

    const carouselCopy = parseAIResponse(copyResponse)
    if (!carouselCopy) {
      await refundCredits('figma carousel copy parse failed')
      return NextResponse.json(
        { error: 'Failed to parse carousel copy. Please try again.' },
        { status: 500 }
      )
    }

    // Enforce correct template IDs and normalize field names
    if (carouselCopy.slides && Array.isArray(carouselCopy.slides)) {
      for (let i = 0; i < carouselCopy.slides.length; i++) {
        const assignment = figmaAssignments[i]
        if (assignment) {
          carouselCopy.slides[i].template_id = assignment.templateId
          carouselCopy.slides[i].position = i + 1

          // Normalize content field names to match template layer input_names
          const tpl = templatesWithLayers.get(assignment.templateId)
          if (tpl && carouselCopy.slides[i].content) {
            carouselCopy.slides[i].content = normalizeFigmaSlideContent(
              carouselCopy.slides[i].content,
              tpl.layers
            )
          }
        }
      }
    }

    // Enforce text limits server-side (AI may exceed character/word limits)
    if (carouselCopy.slides) {
      const { slides: enforcedSlides, violations } = enforceTextLimits(carouselCopy, figmaTemplateLimits)
      if (violations.length > 0) {
        console.log(`[content] Figma text limit violations enforced: ${violations.length}`)
      }
      carouselCopy.slides = enforcedSlides
    }

    // Enforce credit field = "A47 News" on all slides (AI may generate varying text)
    if (carouselCopy.slides) {
      for (const slide of carouselCopy.slides) {
        if (slide.content) {
          slide.content.credit = 'A47 News'
        }
      }
    }

    // Strip slide-level image_url AND content.image_url set by AI
    // (these are just the article's image_scrape_url).
    // render-figma-slides will generate proper Seedream images.
    if (carouselCopy.slides) {
      for (const slide of carouselCopy.slides) {
        delete slide.image_url
        if (slide.content?.image_url) delete slide.content.image_url
      }
    }

    // Inject source IDs
    carouselCopy.news_id = news.id
    carouselCopy.artifact_id = storyboardArtifact?.id
    carouselCopy.figma_template_mode = true

    // Determine next version number and insert atomically via serviceClient
    // Mark previous current as non-current FIRST, then insert new version
    // Use serviceClient to bypass RLS for consistent read+write
    await serviceClient
      .from('content_outputs')
      .update({ is_current: false })
      .eq('run_id', runId)
      .eq('is_current', true)

    const { data: existingFigmaOutputs } = await serviceClient
      .from('content_outputs')
      .select('version_number')
      .eq('run_id', runId)
      .order('version_number', { ascending: false })
      .limit(1)

    const nextFigmaVersion = existingFigmaOutputs && existingFigmaOutputs.length > 0
      ? existingFigmaOutputs[0].version_number + 1
      : 1

    // Save to content_outputs
    const { error: contentError } = await serviceClient
      .from('content_outputs')
      .insert({
        run_id: runId,
        client_workspace_id: run.client_workspace_id ?? null,
        carousel_structure: carouselStructure,
        carousel_copy: carouselCopy,
        content: 'CAROUSEL_FORMAT',
        version_number: nextFigmaVersion,
        is_current: true,
        status: 'final',
      })

    if (contentError) {
      console.error('Failed to save figma carousel content:', contentError)
      await refundCredits('figma carousel DB save failed')
      return NextResponse.json(
        { error: 'Failed to save content. Please try again.' },
        { status: 500 }
      )
    }

    // Update run status
    await supabase
      .from('runs')
      .update({ status: 'completed', completed_at: new Date().toISOString() })
      .eq('id', runId)

    return NextResponse.json({
      success: true,
      data: {
        carousel_structure: carouselStructure,
        carousel_copy: carouselCopy,
      },
    })
  }

  // ========================================
  // STANDARD CAROUSEL PATH: AI selects templates
  // ========================================

  // Fetch templates from database dynamically
  const templates = await getTemplatesForCarousel()
  const templateContext = formatTemplatesForPrompt(templates)

  // Map spec_name to graphic_format for AI
  const graphicFormatMap: Record<string, string> = {
    'Carousel 5': 'carousel_5',
    'Carousel 7': 'carousel_7',
    'Carousel 10': 'carousel_10',
    'Quote Card': 'quote_card',
    'Single-page carousel': 'single_page'
  }
  const graphicFormat = graphicFormatMap[format.spec_name] || 'carousel_10'

  // Step 1: Generate carousel structure (template assignments)
  const structurePrompt = `
Generate carousel content for this news article.

## INPUTS
**News Title:** ${news?.title || 'Untitled Article'}

**Graphic Format:** ${graphicFormat}

**News Article:**
${news?.deep_research_article || news?.summary || '(No article content available)'}

**Storyboard Context:**
${JSON.stringify(storyboard, null, 2)}

## CREATOR LENS
${lensMarkdown}
${brandContext ? `\n${brandContext}\n` : ''}${languageDirective}
## INSTRUCTIONS
1. Analyze the article content, tone, and category
2. Identify content signals (quotes, timeline, explainer content, etc.)
3. Based on the graphic format, select the most appropriate template for each slide
4. **COUNT YOUR WORDS! Each template has STRICT word limits.**
5. Ensure template variety - don't repeat the same content template more than twice
6. Return the structured JSON response

Generate the carousel content now.
`.trim()

  // Use dynamic prompt with templates from database
  const structureResponse = await callOpenRouter(
    GENERATE_CAROUSEL_STRUCTURE_DYNAMIC(templateContext),
    structurePrompt,
    {
      temperature: 0.7,
      maxTokens: 8192,
      responseFormat: { type: 'json_object' },
    }
  )

  const carouselStructure = parseAIResponse(structureResponse)
  if (!carouselStructure) {
    await refundCredits('carousel structure parse failed')
    return NextResponse.json(
      { error: 'Failed to parse carousel structure. Please try again.' },
      { status: 500 }
    )
  }
  // Inject source IDs for traceability
  carouselStructure.news_id = news.id
  carouselStructure.artifact_id = storyboardArtifact?.id

  // Step 2: Generate carousel copy (actual text content)
  // Build a per-template text limits lookup so the copy AI knows exact character limits
  const templateLimitsLookup = buildTemplateLimitsLookup(templates)

  const copyPrompt = `
Write copy for each slide based on this news article, storyboard, and template assignments.

## NEWS ARTICLE
**Title:** ${news?.title || 'Untitled Article'}

**Content:**
${news?.deep_research_article || news?.summary || '(No article content available)'}

## APPROVED STORYBOARD
This storyboard was approved by the user. Follow its narrative strategy and key points.
${JSON.stringify(storyboard, null, 2)}

## ASSIGNED TEMPLATES WITH WORD LIMITS
${JSON.stringify(carouselStructure, null, 2)}

## TEMPLATE TEXT LIMITS REFERENCE (CRITICAL — use these exact limits)
Each template's fields have strict word count ranges and character limits. Character limits (max_characters) OVERRIDE word counts — if your text fits the word count but exceeds the character limit, use shorter words.
${JSON.stringify(templateLimitsLookup, null, 2)}

## CREATOR LENS
${lensMarkdown}
${brandContext ? `\n${brandContext}\n` : ''}${languageDirective}
## INSTRUCTIONS
1. Read the article carefully
2. Follow the storyboard's narrative strategy and slide direction
3. For each slide, write copy that EXACTLY matches the word limits
4. Tell a coherent story across all slides
5. Extract actual quotes for quote templates
6. Include word_counts in your output
7. Do NOT include image_url — images are generated separately by the system

## NOTES
Do NOT include filler text like "..." or ".."
Write complete, polished sentences
Every piece of text should be publication-ready

Generate the copy now.
`.trim()

  const copyResponse = await callOpenRouter(
    GENERATE_CAROUSEL_COPY,
    copyPrompt,
    {
      temperature: 0.7,
      maxTokens: 8192,
      responseFormat: { type: 'json_object' },
    }
  )

  const carouselCopy = parseAIResponse(copyResponse)
  if (!carouselCopy) {
    await refundCredits('carousel copy parse failed')
    return NextResponse.json(
      { error: 'Failed to parse carousel copy. Please try again.' },
      { status: 500 }
    )
  }

  // Enforce text limits server-side (AI sometimes exceeds max_characters/max_words)
  if (carouselCopy.slides) {
    const { slides: enforcedSlides, violations } = enforceTextLimits(carouselCopy, templateLimitsLookup)
    if (violations.length > 0) {
      console.warn('[Content Route] Text limit violations enforced:', JSON.stringify(violations))
    }
    carouselCopy.slides = enforcedSlides
  }

  // Inject template-specific defaults and normalize field names
  if (carouselCopy.slides) {
    for (const slide of carouselCopy.slides) {
      if (!slide.content) slide.content = {}

      // Normalize: AI may output "banner" but template expects "banner_text"
      if (slide.content.banner && !slide.content.banner_text) {
        slide.content.banner_text = slide.content.banner
        delete slide.content.banner
      }

      // breaking_news templates need "BREAKING NEWS" banner text
      if (slide.template_id?.startsWith('breaking_news_') && !slide.content.banner_text) {
        slide.content.banner_text = 'BREAKING NEWS'
      }

      // All templates: credit is always "A47 News" (AI may generate varying text)
      slide.content.credit = 'A47 News'
    }
  }

  // Strip slide-level image_url and content.image_url set by AI
  // (these are just the article's image_scrape_url).
  // render-figma-slides will generate proper Seedream images.
  if (carouselCopy.slides) {
    for (const slide of carouselCopy.slides) {
      delete slide.image_url
      if (slide.content?.image_url) delete slide.content.image_url
    }
  }

  // Inject source IDs for traceability
  carouselCopy.news_id = news.id
  carouselCopy.artifact_id = storyboardArtifact?.id
  // Enable Figma rendering pipeline (render-figma-slides) for system templates
  carouselCopy.figma_template_mode = true
  carouselStructure.figma_template_mode = true

  // Determine next version number
  const { data: existingCarouselOutputs } = await supabase
    .from('content_outputs')
    .select('version_number')
    .eq('run_id', runId)
    .order('version_number', { ascending: false })
    .limit(1)

  const nextCarouselVersion = existingCarouselOutputs && existingCarouselOutputs.length > 0
    ? existingCarouselOutputs[0].version_number + 1
    : 1

  // Mark existing versions as not current
  if (nextCarouselVersion > 1) {
    await supabase
      .from('content_outputs')
      .update({ is_current: false })
      .eq('run_id', runId)
      .eq('is_current', true)
  }

  // Save to content_outputs table with carousel columns
  const { error: contentError } = await supabase
    .from('content_outputs')
    .insert({
      run_id: runId,
      client_workspace_id: run.client_workspace_id ?? null,
      carousel_structure: carouselStructure,
      carousel_copy: carouselCopy,
      content: 'CAROUSEL_FORMAT', // Placeholder - actual data in carousel_structure/carousel_copy columns
      version_number: nextCarouselVersion,
      is_current: true,
      status: 'final'
    })

  if (contentError) {
    console.error('Failed to save carousel content:', contentError)
    await refundCredits('carousel DB save failed')
    return NextResponse.json(
      { error: 'Failed to save content. Please try again.' },
      { status: 500 }
    )
  }

  // Update run status to completed
  await supabase
    .from('runs')
    .update({
      status: 'completed',
      completed_at: new Date().toISOString()
    })
    .eq('id', runId)

  return NextResponse.json({
    success: true,
    data: {
      carousel_structure: carouselStructure,
      carousel_copy: carouselCopy
    }
  })
}
