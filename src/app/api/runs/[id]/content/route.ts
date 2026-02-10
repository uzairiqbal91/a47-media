import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { callOpenRouter, callOpenRouterImageGen, parseAIResponse, GENERATE_CONTENT, GENERATE_CAROUSEL_STRUCTURE_DYNAMIC, GENERATE_CAROUSEL_COPY, GENERATE_INFOGRAPHIC_PROMPT } from '@/lib/ai'
import { lensDataToMarkdown } from '@/lib/lens/lens-parser'
import { getTemplatesForCarousel, formatTemplatesForPrompt } from '@/lib/templates'

// Carousel format spec names that trigger two-step generation
const CAROUSEL_FORMATS = ['Carousel 5', 'Carousel 7', 'Carousel 10', 'Quote Card', 'Single-page carousel']

/**
 * Generate final content for a run based on approved storyboard
 * POST /api/runs/[id]/content
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: runId } = await params
    const supabase = await createClient()

    // Fetch run with all related data including news article
    const { data: run, error: runError } = await supabase
      .from('runs')
      .select(`
        *,
        lens_versions!runs_lens_version_id_fkey (
          id,
          json_payload,
          is_definitive,
          lenses!lens_versions_lens_id_fkey (
            id,
            name
          )
        ),
        format_specs!runs_format_spec_id_fkey (
          id,
          spec_name,
          format,
          spec_details
        ),
        news!runs_news_id_fkey (
          id,
          title,
          summary,
          deep_research_article,
          image_scrape_url
        )
      `)
      .eq('id', runId)
      .single()

    if (runError || !run) {
      return NextResponse.json(
        { error: 'Run not found' },
        { status: 404 }
      )
    }

    // Fetch storyboard artifact
    const { data: storyboardArtifact, error: storyboardError } = await supabase
      .from('artifacts')
      .select('id, content')
      .eq('run_id', runId)
      .eq('artifact_type', 'storyboard')
      .order('created_at', { ascending: false })
      .limit(1)
      .single()

    if (storyboardError || !storyboardArtifact) {
      return NextResponse.json(
        { error: 'Storyboard not found. Please generate storyboard first.' },
        { status: 404 }
      )
    }

    // For first-time generation, ensure storyboard is approved
    // For regeneration (content already exists), allow without status check
    const { count: existingContentCount } = await supabase
      .from('content_outputs')
      .select('*', { count: 'exact', head: true })
      .eq('run_id', runId)

    const isRegeneration = (existingContentCount || 0) > 0

    if (!isRegeneration && run.status !== 'complete') {
      return NextResponse.json(
        { error: 'Storyboard must be approved before generating content.' },
        { status: 400 }
      )
    }

    // Build user prompt
    const storyboard = storyboardArtifact.content
    const lensVersion = run.lens_versions
    const format = run.format_specs
    const news = run.news

    // Convert JSON payload to markdown for AI consumption
    const lensMarkdown = lensVersion.json_payload
      ? lensDataToMarkdown(lensVersion.json_payload)
      : '(No creator lens defined)'

    // Check format type
    const isInfographicFormat = format.spec_name === 'Infographic'
    const isCarouselFormat = CAROUSEL_FORMATS.includes(format.spec_name)

    if (isInfographicFormat) {
      // ========================================
      // INFOGRAPHIC FORMAT: AI image generation
      // ========================================

      const graphicStructure = storyboard.graphic_structure
      if (!graphicStructure) {
        return NextResponse.json(
          { error: 'Storyboard must have graphic_structure for infographic generation.' },
          { status: 400 }
        )
      }

      // Build the image generation prompt
      const prompt = GENERATE_INFOGRAPHIC_PROMPT(
        graphicStructure,
        news?.title || 'Untitled Article',
        news?.summary || ''
      )

      // Generate image via OpenRouter (Gemini 3 Pro Image)
      const { base64Data, mimeType, textResponse } = await callOpenRouterImageGen(prompt)

      // Convert base64 to Uint8Array for storage upload
      const imageBuffer = Buffer.from(base64Data, 'base64')
      const imageBytes = new Uint8Array(imageBuffer)

      // Determine next version number
      const { data: existingOutputs } = await supabase
        .from('content_outputs')
        .select('version_number')
        .eq('run_id', runId)
        .order('version_number', { ascending: false })
        .limit(1)

      const nextVersion = existingOutputs && existingOutputs.length > 0
        ? existingOutputs[0].version_number + 1
        : 1

      // Determine file extension from mime type
      const ext = mimeType === 'image/jpeg' ? 'jpg' : 'png'
      const storagePath = `${runId}/v${nextVersion}.${ext}`

      // Upload to Supabase Storage
      const { error: uploadError } = await supabase.storage
        .from('infographics')
        .upload(storagePath, imageBytes, {
          contentType: mimeType,
          upsert: false,
        })

      if (uploadError) {
        console.error('Failed to upload infographic:', uploadError)
        return NextResponse.json(
          { error: 'Failed to upload infographic image. Please try again.' },
          { status: 500 }
        )
      }

      // Get public URL
      const { data: urlData } = supabase.storage
        .from('infographics')
        .getPublicUrl(storagePath)

      const imageUrl = urlData.publicUrl

      // Build infographic metadata
      const infographicImage = {
        image_url: imageUrl,
        storage_path: storagePath,
        prompt_used: prompt,
        model: 'google/gemini-3-pro-image-preview',
        mime_type: mimeType,
        generated_at: new Date().toISOString(),
        news_id: news?.id || '',
        artifact_id: storyboardArtifact.id,
        text_response: textResponse || null,
      }

      // Mark existing versions as not current
      if (nextVersion > 1) {
        await supabase
          .from('content_outputs')
          .update({ is_current: false })
          .eq('run_id', runId)
          .eq('is_current', true)
      }

      // Insert content_output
      const { error: contentError } = await supabase
        .from('content_outputs')
        .insert({
          run_id: runId,
          content: 'INFOGRAPHIC_FORMAT',
          infographic_image: infographicImage,
          version_number: nextVersion,
          is_current: true,
          status: 'final',
        })

      if (contentError) {
        console.error('Failed to save infographic content:', contentError)
        return NextResponse.json(
          { error: 'Failed to save infographic. Please try again.' },
          { status: 500 }
        )
      }

      // Update run status to completed
      await supabase
        .from('runs')
        .update({
          status: 'completed',
          completed_at: new Date().toISOString(),
        })
        .eq('id', runId)

      return NextResponse.json({
        success: true,
        data: {
          infographic_image: infographicImage,
        },
      })
    } else if (isCarouselFormat) {
      // ========================================
      // CAROUSEL FORMAT: Two-step generation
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

**Creator Lens:**
${lensMarkdown}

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
          maxTokens: 4096
        }
      )

      const carouselStructure = parseAIResponse(structureResponse)
      // Inject source IDs for traceability
      carouselStructure.news_id = news.id
      carouselStructure.artifact_id = storyboardArtifact.id

      // Step 2: Generate carousel copy (actual text content)

      // Build per-template word limits reference from the database
      // This is critical — Step 1's output does NOT include exact word limits
      const assignedTemplateIds: string[] = Array.from(new Set(
        (carouselStructure.slides || []).map((s: any) => s.template_id).filter(Boolean)
      )) as string[]
      const wordLimitsRef = assignedTemplateIds.map((tid: string) => {
        const tpl = templates.find(t => t.id === tid)
        if (!tpl) return `**${tid}**: (template not found in database)`
        const fields = Object.entries(tpl.text_limits).map(([field, limit]) => {
          const l = limit as { min: number; max: number; max_characters?: number }
          const charNote = l.max_characters ? ` (max ${l.max_characters} chars)` : ''
          return `  - ${field}: ${l.min}-${l.max} words${charNote}`
        })
        return `**${tid}**:\n${fields.join('\n')}`
      }).join('\n\n')

      const copyPrompt = `
Write copy for each slide based on this news article, storyboard, and template assignments.

## NEWS ARTICLE
**Title:** ${news?.title || 'Untitled Article'}

**Content:**
${news?.deep_research_article || news?.summary || '(No article content available)'}

## APPROVED STORYBOARD
This storyboard was approved by the user. Follow its narrative strategy and key points.
${JSON.stringify(storyboard, null, 2)}

## CAROUSEL STRUCTURE (template assignments per slide)
${JSON.stringify(carouselStructure, null, 2)}

## EXACT WORD LIMITS PER TEMPLATE (from database — you MUST follow these)
${wordLimitsRef}

IMPORTANT: The word limits above are the EXACT requirements from the template database.
Every field MUST hit its minimum word count. Under-filling looks broken on the rendered slide.
For example, if a subtitle requires 60-64 words, you MUST write 60-64 words — not 5, not 35.

## IMAGE URL
${news?.image_scrape_url || '(No image available)'}

## CREATOR LENS
${lensMarkdown}

## INSTRUCTIONS
1. Read the article carefully
2. Follow the storyboard's narrative strategy and slide direction
3. For EVERY field in EVERY slide, check the EXACT WORD LIMITS section above and write copy that matches
4. Tell a coherent story across all slides
5. Extract actual quotes for quote templates
6. Include word_counts in your output — verify each count matches the limits above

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
          maxTokens: 4096
        }
      )

      const carouselCopy = parseAIResponse(copyResponse)
      // Inject source IDs for traceability
      carouselCopy.news_id = news.id
      carouselCopy.artifact_id = storyboardArtifact.id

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
          carousel_structure: carouselStructure,
          carousel_copy: carouselCopy,
          content: 'CAROUSEL_FORMAT', // Placeholder - actual data in carousel_structure/carousel_copy columns
          version_number: nextCarouselVersion,
          is_current: true,
          status: 'final'
        })

      if (contentError) {
        console.error('Failed to save carousel content:', contentError)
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
    } else {
      // ========================================
      // NON-CAROUSEL FORMAT: Existing behavior
      // ========================================

      const userPrompt = `
Approved Storyboard:
${JSON.stringify(storyboard, null, 2)}

---

Creator Lens Document (Full Markdown):
${lensMarkdown}

---

Output Format Specification:
Format: ${format.spec_name}
Category: ${format.format}
Spec Details: ${JSON.stringify(format.spec_details, null, 2)}

---

Transform this storyboard into publish-ready content that matches the creator's voice and the specified format.
`.trim()

      // Call OpenRouter API (non-streaming)
      const aiResponse = await callOpenRouter(
        GENERATE_CONTENT,
        userPrompt,
        {
          temperature: 0.7,
          maxTokens: 8192
        }
      )

      // Parse the AI response
      const parsed = parseAIResponse(aiResponse)

      // Determine next version number
      const { data: existingRegularOutputs } = await supabase
        .from('content_outputs')
        .select('version_number')
        .eq('run_id', runId)
        .order('version_number', { ascending: false })
        .limit(1)

      const nextRegularVersion = existingRegularOutputs && existingRegularOutputs.length > 0
        ? existingRegularOutputs[0].version_number + 1
        : 1

      // Mark existing versions as not current
      if (nextRegularVersion > 1) {
        await supabase
          .from('content_outputs')
          .update({ is_current: false })
          .eq('run_id', runId)
          .eq('is_current', true)
      }

      // Save to content_outputs table
      const { error: contentError } = await supabase
        .from('content_outputs')
        .insert({
          run_id: runId,
          content: parsed,
          version_number: nextRegularVersion,
          is_current: true,
          status: 'final'
        })

      if (contentError) {
        console.error('Failed to save content:', contentError)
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
        data: parsed
      })
    }
  } catch (error) {
    console.error('Content generation error:', error)
    return NextResponse.json(
      { error: 'Platform is facing technical issues. Please try again later.' },
      { status: 500 }
    )
  }
}
