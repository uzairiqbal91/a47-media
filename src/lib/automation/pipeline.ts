/**
 * Automation pipeline — single source of truth for automated content generation.
 *
 * Contains both:
 *   - Pipeline functions (angles, storyboard, content, audio, n8n)
 *   - Execution orchestrator (executeAutomation) used by cron + "Run Now"
 *
 * Called by:
 *   - Vercel Cron route (scheduled execution)
 *   - "Run Now" endpoint (manual trigger)
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import {
  callOpenRouter,
  callOpenRouterImageGen,
  parseAIResponse,
  GENERATE_ANGLES,
  GENERATE_STORYBOARD,
  GENERATE_CONTENT,
  GENERATE_CAROUSEL_STRUCTURE_DYNAMIC,
  GENERATE_CAROUSEL_COPY,
  GENERATE_INFOGRAPHIC_PROMPT,
  getTextFormatPrompt,
  getTextFormatMaxTokens,
  getAudioFormatPrompt,
  getAudioFormatMaxTokens,
  getTTSInstructions,
  buildHeroImagePrompt,
} from '@/lib/ai'
import { lensDataToMarkdown } from '@/lib/lens/lens-parser'
import { getTemplatesForCarousel, formatTemplatesForPrompt, buildTemplateLimitsLookup, enforceTextLimits } from '@/lib/templates'
import {
  synthesizeSpeechWithConfig,
  chunkTextForTTS,
  prepareTTSText,
  concatenateWavBuffers,
  interleaveWithSilence,
} from '@/lib/ai/dashscope-tts'
import type { QwenTTSVoice, VoiceConfig } from '@/lib/ai/dashscope-tts'
import {
  isAudioScriptOutput,
  isPodcastScriptOutput,
} from '@/types/audio-content'
import type { AudioFileMetadata } from '@/types/database'
import type { AudioScriptOutput, PodcastScriptOutput, PodcastSegment } from '@/types/audio-content'
import { selectArticle } from './article-selector'
import { selectBestAngle } from './angle-selector'
import { CAROUSEL_FORMATS } from '@/lib/wizard/format-config'
import { fetchBrandContext } from '@/lib/rag/brand-context'

// Map spec_name to graphic_format identifier for AI
const GRAPHIC_FORMAT_MAP: Record<string, string> = {
  'Carousel 5': 'carousel_5',
  'Carousel 7': 'carousel_7',
  'Carousel 10': 'carousel_10',
  'Quote Card': 'quote_card',
  'Single-page carousel': 'single_page',
}

export interface PipelineResult {
  data: any
  version: number
}

// ============================================
// ANGLES GENERATION
// ============================================

/**
 * Generate story angles for a run.
 * Extracted from /api/runs/[id]/angles/route.ts
 */
export async function generateAnglesForRun(
  runId: string,
  client: SupabaseClient
): Promise<PipelineResult> {
  // Fetch run with all related data
  const { data: run, error: runError } = await client
    .from('runs')
    .select(`
      *,
      news!runs_news_id_fkey (
        news_id, title, deep_research_article, sources, date
      ),
      lens_versions!runs_lens_version_id_fkey (
        id, json_payload, is_definitive,
        lenses!lens_versions_lens_id_fkey ( id, name )
      ),
      format_specs!runs_format_spec_id_fkey (
        id, spec_name, format, spec_details
      )
    `)
    .eq('id', runId)
    .single()

  if (runError || !run) {
    throw new Error(`Run not found: ${runError?.message || runId}`)
  }

  const article = run.news
  const lensVersion = run.lens_versions
  const format = run.format_specs

  const lensMarkdown = lensVersion.json_payload
    ? lensDataToMarkdown(lensVersion.json_payload)
    : '(No creator lens defined)'

  const brandContext = run.brand_context_cache || ''

  const userPrompt = `
Base Article:
Title: ${article.title}
Sources: ${JSON.stringify(article.sources)}
Published: ${new Date(article.date).toLocaleDateString()}

Full Article Content:
${article.deep_research_article}

---

## CREATOR LENS
${lensMarkdown}
${brandContext ? `\n${brandContext}\n` : ''}
---

Output Format Specification:
Format: ${format.spec_name}
Category: ${format.format}
Spec Details: ${JSON.stringify(format.spec_details, null, 2)}

---

Generate 3-5 distinct story angles for this article based on the creator lens and output format.
`.trim()

  const aiResponse = await callOpenRouter(GENERATE_ANGLES, userPrompt, {
    temperature: 0.8,
    maxTokens: 4096,
    responseFormat: { type: 'json_object' },
  })

  const parsed = parseAIResponse(aiResponse)
  if (!parsed) {
    throw new Error('Failed to parse angles: AI returned invalid JSON')
  }

  // Version management: always version 1 for automation (first-time generation)
  const { error: insertError } = await client
    .from('artifacts')
    .insert({
      run_id: runId,
      artifact_type: 'angles',
      content: parsed,
      version_number: 1,
      is_active: true,
    })

  if (insertError) {
    throw new Error(`Failed to save angles: ${insertError.message}`)
  }

  return { data: parsed, version: 1 }
}

// ============================================
// STORYBOARD GENERATION
// ============================================

/**
 * Generate storyboard for a run based on selected angle.
 * Extracted from /api/runs/[id]/storyboard/route.ts
 */
export async function generateStoryboardForRun(
  runId: string,
  client: SupabaseClient
): Promise<PipelineResult> {
  // Fetch run with all related data
  const { data: run, error: runError } = await client
    .from('runs')
    .select(`
      *,
      news!runs_news_id_fkey (
        news_id, title, deep_research_article, sources, date
      ),
      lens_versions!runs_lens_version_id_fkey (
        id, json_payload,
        lenses!lens_versions_lens_id_fkey ( id, name )
      ),
      format_specs!runs_format_spec_id_fkey (
        id, spec_name, format, spec_details
      )
    `)
    .eq('id', runId)
    .single()

  if (runError || !run) {
    throw new Error(`Run not found: ${runError?.message || runId}`)
  }

  // Fetch angles artifact
  const { data: anglesArtifact, error: anglesError } = await client
    .from('artifacts')
    .select('content')
    .eq('run_id', runId)
    .eq('artifact_type', 'angles')
    .order('created_at', { ascending: false })
    .limit(1)
    .single()

  if (anglesError || !anglesArtifact) {
    throw new Error('Angles not found. Generate angles first.')
  }

  const angles = anglesArtifact.content as any
  const selectedAngleIndex = run.selected_angle_index

  if (selectedAngleIndex === null || selectedAngleIndex === undefined) {
    throw new Error('No angle selected on this run.')
  }

  const selectedAngle = angles.angle_menu?.[selectedAngleIndex] || angles[selectedAngleIndex]

  const article = run.news
  const lensVersion = run.lens_versions
  const format = run.format_specs

  const lensMarkdown = lensVersion.json_payload
    ? lensDataToMarkdown(lensVersion.json_payload)
    : '(No creator lens defined)'

  const brandContext = run.brand_context_cache || ''
  const formatType = format.format.toLowerCase()
  const specDetails = format.spec_details || {}
  const targetLength = specDetails.duration || specDetails.length || specDetails.word_count || format.spec_name

  const userPrompt = `
Base Article:
Title: ${article.title}
Sources: ${JSON.stringify(article.sources)}
Published: ${new Date(article.date).toLocaleDateString()}

Full Article Content:
${article.deep_research_article}

---

## CREATOR LENS
${lensMarkdown}
${brandContext ? `\n${brandContext}\n` : ''}
---

Output Format Specification:
**FORMAT TYPE: ${formatType.toUpperCase()}** (Generate ${formatType}_structure in your response)
Format Name: ${format.spec_name}
Category: ${format.format}
Target Length: ${targetLength}
Detailed Specs: ${JSON.stringify(specDetails, null, 2)}

IMPORTANT: Based on the FORMAT TYPE above, generate the appropriate format-specific structure:
- If VIDEO: Generate "video_structure" with acts/beats, timing, shot descriptions
- If AUDIO: Generate "audio_structure" with segments, scripts/points, timing
- If TEXT: Generate "text_structure" with heading hierarchy, word counts
- If GRAPHIC: Generate "graphic_structure" with slides/sections, visual specs

---

Selected Angle:
${JSON.stringify(selectedAngle, null, 2)}

---

Generate a production-ready storyboard blueprint for this ${formatType} format.
First, design the best narrative framework for this story based on the article content, creator lens, selected angle, and format constraints.
Then follow the ${formatType.toUpperCase()} storyboard structure defined in the system prompt.
Include all universal elements (narrative_framework, narrative strategy, audience starting point, key facts, pacing notes, quality checks).
Make it actionable for content creators to execute from.
`.trim()

  const aiResponse = await callOpenRouter(GENERATE_STORYBOARD, userPrompt, {
    temperature: 0.7,
    maxTokens: 6144,
    timeout: 240_000,
    responseFormat: { type: 'json_object' },
  })

  const parsed = parseAIResponse(aiResponse)
  if (!parsed) {
    throw new Error('Failed to parse storyboard: AI returned invalid JSON')
  }

  // Version 1 for automation (first-time generation)
  const { error: artifactError } = await client
    .from('artifacts')
    .insert({
      run_id: runId,
      artifact_type: 'storyboard',
      content: parsed,
      version_number: 1,
      is_active: true,
    })

  if (artifactError) {
    throw new Error(`Failed to save storyboard: ${artifactError.message}`)
  }

  return { data: parsed, version: 1 }
}

// ============================================
// CONTENT GENERATION
// ============================================

export interface ContentResult {
  data: any
  version: number
  format: string
  isCarousel: boolean
  isAudio: boolean
}

/**
 * Generate final content for a run based on approved storyboard.
 * Extracted from /api/runs/[id]/content/route.ts
 * Handles all format types: infographic, carousel, text/audio/video.
 */
export async function generateContentForRun(
  runId: string,
  client: SupabaseClient
): Promise<ContentResult> {
  // Fetch run with all related data
  const { data: run, error: runError } = await client
    .from('runs')
    .select(`
      *,
      lens_versions!runs_lens_version_id_fkey (
        id, json_payload, is_definitive,
        lenses!lens_versions_lens_id_fkey ( id, name )
      ),
      format_specs!runs_format_spec_id_fkey (
        id, spec_name, format, spec_details
      ),
      news!runs_news_id_fkey (
        id, title, summary, deep_research_article, image_scrape_url
      )
    `)
    .eq('id', runId)
    .single()

  if (runError || !run) {
    throw new Error(`Run not found: ${runError?.message || runId}`)
  }

  // Fetch storyboard artifact
  const { data: storyboardArtifact, error: storyboardError } = await client
    .from('artifacts')
    .select('id, content')
    .eq('run_id', runId)
    .eq('artifact_type', 'storyboard')
    .order('created_at', { ascending: false })
    .limit(1)
    .single()

  if (storyboardError || !storyboardArtifact) {
    throw new Error('Storyboard not found. Generate storyboard first.')
  }

  const storyboard = storyboardArtifact.content
  const lensVersion = run.lens_versions
  const format = run.format_specs
  const news = run.news

  const lensMarkdown = lensVersion.json_payload
    ? lensDataToMarkdown(lensVersion.json_payload)
    : '(No creator lens defined)'

  const brandContext = run.brand_context_cache || ''

  const isInfographicFormat = format.spec_name === 'Infographic'
  const isCarouselFormat = CAROUSEL_FORMATS.includes(format.spec_name)
  const isAudioFormat = format.format === 'audio'
  const isTextFormat = (format.format || '').toLowerCase() === 'text'

  console.log(`[generateContentForRun] Format debug:`, {
    format_id: format.id,
    spec_name: format.spec_name,
    format_category: format.format,
    isAudioFormat,
    isCarouselFormat,
    isInfographicFormat,
  })

  let contentData: any
  let insertPayload: Record<string, any>

  if (isInfographicFormat) {
    // INFOGRAPHIC: AI image generation
    const graphicStructure = storyboard.graphic_structure
    if (!graphicStructure) {
      throw new Error('Storyboard must have graphic_structure for infographic generation.')
    }

    const prompt = GENERATE_INFOGRAPHIC_PROMPT(
      graphicStructure,
      news?.title || 'Untitled Article',
      news?.summary || ''
    )

    const { base64Data, mimeType, textResponse } = await callOpenRouterImageGen(prompt)
    const imageBuffer = Buffer.from(base64Data, 'base64')
    const imageBytes = new Uint8Array(imageBuffer)

    const ext = mimeType === 'image/jpeg' ? 'jpg' : 'png'
    const storagePath = `${runId}/v1.${ext}`

    const { error: uploadError } = await client.storage
      .from('infographics')
      .upload(storagePath, imageBytes, {
        contentType: mimeType,
        upsert: false,
      })

    if (uploadError) {
      throw new Error(`Failed to upload infographic: ${uploadError.message}`)
    }

    const { data: urlData } = client.storage
      .from('infographics')
      .getPublicUrl(storagePath)

    const infographicImage = {
      image_url: urlData.publicUrl,
      storage_path: storagePath,
      prompt_used: prompt,
      model: 'google/gemini-3-pro-image-preview',
      mime_type: mimeType,
      generated_at: new Date().toISOString(),
      news_id: news?.id || '',
      artifact_id: storyboardArtifact.id,
      text_response: textResponse || null,
    }

    contentData = { infographic_image: infographicImage }
    insertPayload = {
      run_id: runId,
      content: 'INFOGRAPHIC_FORMAT',
      infographic_image: infographicImage,
      version_number: 1,
      is_current: true,
      status: 'final',
    }
  } else if (isCarouselFormat) {
    // CAROUSEL: Two-step generation (structure + copy)
    const templates = await getTemplatesForCarousel()
    const templateContext = formatTemplatesForPrompt(templates)
    const graphicFormat = GRAPHIC_FORMAT_MAP[format.spec_name] || 'carousel_10'

    // Step 1: Generate carousel structure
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
${brandContext ? `\n${brandContext}\n` : ''}
## INSTRUCTIONS
1. Analyze the article content, tone, and category
2. Identify content signals (quotes, timeline, explainer content, etc.)
3. Based on the graphic format, select the most appropriate template for each slide
4. **COUNT YOUR WORDS! Each template has STRICT word limits.**
5. Ensure template variety - don't repeat the same content template more than twice
6. Return the structured JSON response

Generate the carousel content now.
`.trim()

    const structureResponse = await callOpenRouter(
      GENERATE_CAROUSEL_STRUCTURE_DYNAMIC(templateContext),
      structurePrompt,
      { temperature: 0.7, maxTokens: 8192, responseFormat: { type: 'json_object' } }
    )

    const carouselStructure = parseAIResponse(structureResponse)
    if (!carouselStructure) {
      throw new Error('Failed to parse carousel structure: AI returned invalid JSON')
    }
    carouselStructure.news_id = news.id
    carouselStructure.artifact_id = storyboardArtifact.id

    // Step 2: Generate carousel copy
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
${JSON.stringify(storyboard, null, 2)}

## CAROUSEL STRUCTURE (template assignments per slide)
${JSON.stringify(carouselStructure, null, 2)}

## EXACT WORD LIMITS PER TEMPLATE (from database — you MUST follow these)
${wordLimitsRef}

IMPORTANT: The word limits above are the EXACT requirements from the template database.
Every field MUST hit its minimum word count. Under-filling looks broken on the rendered slide.

## IMAGE URL
${news?.image_scrape_url || '(No image available)'}

## CREATOR LENS
${lensMarkdown}
${brandContext ? `\n${brandContext}\n` : ''}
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

    const copyResponse = await callOpenRouter(GENERATE_CAROUSEL_COPY, copyPrompt, {
      temperature: 0.7,
      maxTokens: 8192,
      responseFormat: { type: 'json_object' },
    })

    const carouselCopy = parseAIResponse(copyResponse)
    if (!carouselCopy) {
      throw new Error('Failed to parse carousel copy: AI returned invalid JSON')
    }

    // Enforce text limits server-side (AI sometimes exceeds max_characters/max_words)
    if (carouselCopy.slides) {
      const templateLimitsLookup = buildTemplateLimitsLookup(templates)
      const { slides: enforcedSlides, violations } = enforceTextLimits(carouselCopy, templateLimitsLookup)
      if (violations.length > 0) {
        console.warn('[Pipeline] Text limit violations enforced:', JSON.stringify(violations))
      }
      carouselCopy.slides = enforcedSlides
    }

    carouselCopy.news_id = news.id
    carouselCopy.artifact_id = storyboardArtifact.id

    // NOTE: image_url for slides is injected by the n8n callback handler (/api/webhook/n8n-callback)
    // which provides Seedream AI-generated URLs from Supabase storage (reachable from VPS).
    // Do NOT inject news.image_scrape_url here — those are external URLs unreachable from VPS.

    contentData = { carousel_structure: carouselStructure, carousel_copy: carouselCopy }
    insertPayload = {
      run_id: runId,
      carousel_structure: carouselStructure,
      carousel_copy: carouselCopy,
      content: 'CAROUSEL_FORMAT',
      version_number: 1,
      is_current: true,
      status: 'final',
    }
  } else {
    // TEXT / AUDIO / VIDEO: Format-specific branching (mirrors wizard route)
    const audioPrompt = isAudioFormat ? getAudioFormatPrompt(format.spec_name) : null
    const textPrompt = isTextFormat ? getTextFormatPrompt(format.spec_name) : null

    console.log(`[generateContentForRun] Branch debug:`, {
      formatCategory: format.format,
      isTextFormat,
      hasAudioPrompt: !!audioPrompt,
      hasTextPrompt: !!textPrompt,
      willUseAudioBranch: !!(audioPrompt && isAudioFormat),
      willUseTextBranch: !!(textPrompt && isTextFormat),
      willUseFallback: !(audioPrompt && isAudioFormat) && !(textPrompt && isTextFormat),
    })

    let userPrompt: string
    let systemPrompt: string
    let maxTokens: number

    if (audioPrompt && isAudioFormat) {
      // AUDIO FORMAT: Use format-specific audio prompt
      systemPrompt = audioPrompt
      maxTokens = getAudioFormatMaxTokens(format.spec_name)

      const articleContent = news?.deep_research_article || news?.summary || '(No article content available)'

      userPrompt = `
## SOURCE ARTICLE
**Title:** ${news?.title || 'Untitled Article'}

${articleContent}

---

## APPROVED STORYBOARD
${JSON.stringify(storyboard, null, 2)}

---

## CREATOR LENS
${lensMarkdown}
${brandContext ? `\n${brandContext}\n` : ''}
---

## FORMAT SPECIFICATION
Format: ${format.spec_name}
${JSON.stringify(format.spec_details, null, 2)}

---

Using the storyboard as your narrative outline, produce a word-for-word broadcast script following the segment count and duration targets specified in your system prompt. Return structured JSON matching the schema defined in your system prompt.
`.trim()

    } else if (textPrompt && isTextFormat) {
      // TEXT FORMAT: Use format-specific text prompt with angle context
      systemPrompt = textPrompt
      maxTokens = getTextFormatMaxTokens(format.spec_name)

      const articleContent = news?.deep_research_article || news?.summary || '(No article content available)'

      // Fetch selected angle for context
      let angleContext = ''
      if (run.selected_angle_index !== null && run.selected_angle_index !== undefined) {
        const { data: anglesArtifact } = await client
          .from('artifacts')
          .select('content')
          .eq('run_id', runId)
          .eq('artifact_type', 'angles')
          .order('created_at', { ascending: false })
          .limit(1)
          .single()

        if (anglesArtifact) {
          const angles = anglesArtifact.content as any
          const angleData = angles.angle_menu?.[run.selected_angle_index] || angles[run.selected_angle_index]
          if (angleData) {
            angleContext = `
## SELECTED ANGLE
- **Angle Type**: ${angleData.angle_type || 'N/A'}
- **Title**: ${angleData.angle_title || 'N/A'}
- **Thesis**: ${angleData.one_sentence_thesis || 'N/A'}
- **Key Focus**: ${(angleData.key_focus || []).join(', ')}
- **Suggested Hook**: ${angleData.suggested_hook || 'N/A'}
- **Key Quote**: ${angleData.key_quote || 'N/A'}
- **Emotional Arc**: ${angleData.emotional_arc || 'N/A'}
- **Supporting Evidence**: ${(angleData.explicit_support || []).join('; ')}
`
          }
        }
      }

      const storyboardContext = storyboard ? `
## STORYBOARD (approved outline)
${JSON.stringify(storyboard, null, 2)}
` : ''

      userPrompt = `
## SOURCE ARTICLE
**Title:** ${news?.title || 'Untitled Article'}

${articleContent}

---
${angleContext}
${storyboardContext}
## CREATOR LENS
${lensMarkdown}
${brandContext ? `\n${brandContext}\n` : ''}
---

## FORMAT SPECIFICATION
Format: ${format.spec_name}
${JSON.stringify(format.spec_details, null, 2)}

---

Generate publish-ready content following the format structure defined in your system prompt. Use the selected angle as your creative brief. Match the creator's lens voice exactly.
`.trim()

    } else {
      // VIDEO / OTHER: Generic content generation
      systemPrompt = GENERATE_CONTENT
      maxTokens = 8192

      userPrompt = `
Approved Storyboard:
${JSON.stringify(storyboard, null, 2)}

---

## CREATOR LENS
${lensMarkdown}
${brandContext ? `\n${brandContext}\n` : ''}
---

Output Format Specification:
Format: ${format.spec_name}
Category: ${format.format}
Spec Details: ${JSON.stringify(format.spec_details, null, 2)}

---

Transform this storyboard into publish-ready content that matches the creator's voice and the specified format.
`.trim()
    }

    const aiResponse = await callOpenRouter(systemPrompt, userPrompt, {
      temperature: 0.7,
      maxTokens,
      timeout: 240_000,
      responseFormat: { type: 'json_object' },
    })

    const parsed = parseAIResponse(aiResponse)
    if (!parsed) {
      throw new Error('Failed to parse content: AI returned invalid JSON')
    }

    console.log(`[generateContentForRun] AI output schema:`, {
      topLevelKeys: Object.keys(parsed || {}),
      hasScript: !!parsed?.script,
      hasScriptSegments: !!parsed?.script?.segments,
      hasContent: !!parsed?.content,
      hasSSML: typeof parsed?.content?.script_with_ssml === 'string',
    })

    contentData = parsed
    insertPayload = {
      run_id: runId,
      content: parsed,
      version_number: 1,
      is_current: true,
      status: 'final',
      ...(isTextFormat ? { hero_image: { status: 'generating' as const } } : {}),
    }
  }

  // Insert content output
  const { data: insertedRow, error: contentError } = await client
    .from('content_outputs')
    .insert(insertPayload)
    .select('id')
    .single()

  if (contentError || !insertedRow) {
    throw new Error(`Failed to save content: ${contentError?.message}`)
  }

  // Generate hero image for text formats (awaited — no timeout constraint in automation)
  if (isTextFormat && insertedRow.id) {
    try {
      const headline = contentData?.title || contentData?.headline || news?.title || 'Untitled'
      const themes: string[] = contentData?.tags || contentData?.key_themes || []
      const prompt = buildHeroImagePrompt(
        news?.title || 'Untitled Article',
        news?.summary || '',
        headline,
        themes,
        lensMarkdown
      )

      const { base64Data, mimeType } = await callOpenRouterImageGen(prompt, '4:3')
      const imageBuffer = Buffer.from(base64Data, 'base64')
      const imageBytes = new Uint8Array(imageBuffer)

      const ext = mimeType === 'image/jpeg' ? 'jpg' : 'png'
      const storagePath = `${runId}/hero-v1.${ext}`

      const { error: uploadError } = await client.storage
        .from('hero-images')
        .upload(storagePath, imageBytes, { contentType: mimeType, upsert: false })

      if (uploadError) {
        throw new Error(`Upload failed: ${uploadError.message}`)
      }

      const { data: urlData } = client.storage.from('hero-images').getPublicUrl(storagePath)

      await client
        .from('content_outputs')
        .update({
          hero_image: {
            status: 'completed',
            image_url: urlData.publicUrl,
            storage_path: storagePath,
            prompt_used: prompt,
            model: 'google/gemini-3-pro-image-preview',
            mime_type: mimeType,
            generated_at: new Date().toISOString(),
          },
        })
        .eq('id', insertedRow.id)

      console.log(`[generateContentForRun] Hero image generated for run ${runId}`)
    } catch (heroErr) {
      console.error(`[generateContentForRun] Hero image failed for run ${runId}:`, heroErr)
      await client
        .from('content_outputs')
        .update({
          hero_image: {
            status: 'failed',
            error: heroErr instanceof Error ? heroErr.message : 'Hero image generation failed',
          },
        })
        .eq('id', insertedRow.id)
      // Don't throw — text content was saved successfully
    }
  }

  // Mark run as completed
  await client
    .from('runs')
    .update({
      status: 'completed',
      completed_at: new Date().toISOString(),
    })
    .eq('id', runId)

  return {
    data: contentData,
    version: 1,
    format: format.spec_name,
    isCarousel: isCarouselFormat,
    isAudio: isAudioFormat,
  }
}

// ============================================
// AUDIO TTS SYNTHESIS
// ============================================

/** Default voices for automated TTS when no cloned voice is configured */
const DEFAULT_VOICE: QwenTTSVoice = 'Aiden'
const DEFAULT_GUEST_VOICE: QwenTTSVoice = 'Jennifer'

/**
 * Look up the publisher's brand kit cloned voice, if linked.
 * Returns a VoiceConfig for the cloned voice, or a stock fallback.
 */
async function resolveAutomationVoice(
  publisherId: string,
  client: SupabaseClient
): Promise<VoiceConfig> {
  try {
    const { data: brandKit } = await client
      .from('brand_kits')
      .select('cloned_voice_id')
      .eq('publisher_id', publisherId)
      .single()

    if (brandKit?.cloned_voice_id) {
      const { data: voice } = await client
        .from('cloned_voices')
        .select('dashscope_voice_id, dashscope_model, status')
        .eq('id', brandKit.cloned_voice_id)
        .eq('status', 'ready')
        .single()

      if (voice?.dashscope_voice_id) {
        return {
          type: 'clone',
          dashscopeVoiceId: voice.dashscope_voice_id,
          model: voice.dashscope_model,
        }
      }
    }
  } catch {
    // Non-fatal — fall back to stock voice
  }

  return { type: 'stock', voiceId: DEFAULT_VOICE }
}

/**
 * Synthesize audio (TTS) for a completed audio run.
 * Mirrors the logic in /api/runs/[id]/audio/route.ts but runs server-side
 * with service client (no cookie auth needed).
 *
 * Automatically uses the publisher's brand kit cloned voice if available.
 */
export async function synthesizeAudioForRun(
  runId: string,
  publisherId: string,
  client: SupabaseClient
): Promise<AudioFileMetadata> {
  // Fetch current content output
  const { data: contentOutput, error: contentError } = await client
    .from('content_outputs')
    .select('*')
    .eq('run_id', runId)
    .eq('is_current', true)
    .single()

  if (contentError || !contentOutput) {
    throw new Error('Content output not found for audio synthesis')
  }

  const isPodcast = isPodcastScriptOutput(contentOutput.content)
  const isAudio = isAudioScriptOutput(contentOutput.content)

  if (!isPodcast && !isAudio) {
    throw new Error('Content is not an audio script format — cannot synthesize')
  }

  // Fetch run to get news_id
  const { data: run } = await client
    .from('runs')
    .select('news_id')
    .eq('id', runId)
    .single()

  // Resolve voice: prefer cloned voice from brand kit, fall back to stock
  const hostConfig = await resolveAutomationVoice(publisherId, client)
  const guestConfig: VoiceConfig = { type: 'stock', voiceId: DEFAULT_GUEST_VOICE }

  // Derive TTS instructions from format name
  const audioContentMeta = (contentOutput.content as Record<string, unknown>)?.generation_meta as Record<string, unknown> | undefined
  const audioFormatName = (audioContentMeta?.format as string) || ''
  const ttsInstructions = getTTSInstructions(audioFormatName)

  console.log(`[synthesizeAudioForRun] Voice config:`, {
    host: hostConfig.type === 'clone' ? `clone:${hostConfig.dashscopeVoiceId}` : hostConfig.type === 'design' ? `design:${hostConfig.dashscopeVoiceId}` : `stock:${hostConfig.voiceId}`,
    guest: `stock:${guestConfig.voiceId}`,
    instructions: ttsInstructions ? `${audioFormatName} default` : 'none',
  })

  // Synthesize all segments
  const allSegmentBuffers: ArrayBuffer[] = []

  if (isPodcast) {
    const podcastScript = contentOutput.content as PodcastScriptOutput
    for (const segment of podcastScript.script.segments) {
      for (const turn of segment.dialogue) {
        const turnConfig = turn.speaker === 'HOST' ? hostConfig : guestConfig
        const turnInstructions = turn.tts_instructions || ttsInstructions
        const cleanText = prepareTTSText(turn.text)
        const textChunks = chunkTextForTTS(cleanText)

        const chunkBuffers: ArrayBuffer[] = []
        for (const chunk of textChunks) {
          const result = await synthesizeSpeechWithConfig(chunk, turnConfig, {
            instructions: turnInstructions,
          })
          chunkBuffers.push(result.audioBuffer)
        }

        const turnBuffer = chunkBuffers.length === 1
          ? chunkBuffers[0]
          : concatenateWavBuffers(chunkBuffers)

        allSegmentBuffers.push(turnBuffer)
      }
    }
  } else {
    const audioScript = contentOutput.content as AudioScriptOutput
    for (const segment of audioScript.script.segments) {
      const segmentInstructions = segment.tts_instructions || ttsInstructions
      const cleanText = prepareTTSText(segment.script)
      const textChunks = chunkTextForTTS(cleanText)

      const chunkBuffers: ArrayBuffer[] = []
      for (const chunk of textChunks) {
        const result = await synthesizeSpeechWithConfig(chunk, hostConfig, {
          instructions: segmentInstructions,
        })
        chunkBuffers.push(result.audioBuffer)
      }

      const segmentBuffer = chunkBuffers.length === 1
        ? chunkBuffers[0]
        : concatenateWavBuffers(chunkBuffers)

      allSegmentBuffers.push(segmentBuffer)
    }
  }

  // Interleave silence between segments
  const contentMeta = (contentOutput.content as Record<string, unknown>)?.generation_meta as Record<string, unknown> | undefined
  const isLongAudio = contentMeta?.format === 'Audio Essay'
  const silenceDuration = isPodcast ? 0.5 : isLongAudio ? 1.0 : 0.75
  const withSilence = interleaveWithSilence(allSegmentBuffers, silenceDuration)
  const finalBuffer = withSilence.length === 1
    ? withSilence[0]
    : concatenateWavBuffers(withSilence)

  // Upload WAV to Supabase storage
  const storagePath = `${publisherId}/${runId}/v${contentOutput.version_number}/audio.wav`

  const { error: uploadError } = await client.storage
    .from('audio-files')
    .upload(storagePath, new Uint8Array(finalBuffer), {
      contentType: 'audio/wav',
      upsert: true,
    })

  if (uploadError) {
    throw new Error(`Failed to upload audio: ${uploadError.message}`)
  }

  // Create signed URL for playback (1 hour)
  const { data: signedUrlData, error: signedUrlError } = await client.storage
    .from('audio-files')
    .createSignedUrl(storagePath, 3600)

  if (signedUrlError || !signedUrlData?.signedUrl) {
    throw new Error('Failed to create audio playback URL')
  }

  // Build metadata
  const totalSegments = isPodcast
    ? (contentOutput.content as PodcastScriptOutput).script.segments.reduce(
        (acc: number, seg: PodcastSegment) => acc + seg.dialogue.length, 0
      )
    : (contentOutput.content as AudioScriptOutput).script.segments.length

  let hostVoiceLabel: string
  let provider: 'dashscope' | 'elevenlabs'
  let modelUsed: string
  if (hostConfig.type === 'clone') {
    hostVoiceLabel = `clone:${hostConfig.dashscopeVoiceId}`
    provider = 'dashscope'
    modelUsed = 'qwen3-tts-vc-2026-01-22'
  } else if (hostConfig.type === 'design') {
    hostVoiceLabel = hostConfig.dashscopeVoiceId
    provider = 'dashscope'
    modelUsed = 'qwen3-tts-vd-2026-01-26'
  } else if (hostConfig.type === 'elevenlabs') {
    hostVoiceLabel = hostConfig.voiceId
    provider = 'elevenlabs'
    modelUsed = 'eleven_multilingual_v2'
  } else {
    hostVoiceLabel = hostConfig.voiceId
    provider = 'dashscope'
    modelUsed = 'qwen3-tts-instruct-flash'
  }

  const audioFileMetadata: AudioFileMetadata = {
    file_url: signedUrlData.signedUrl,
    storage_path: storagePath,
    voice_id: hostVoiceLabel,
    guest_voice_id: isPodcast ? DEFAULT_GUEST_VOICE : undefined,
    provider,
    model: modelUsed,
    generated_at: new Date().toISOString(),
    total_segments: totalSegments,
    news_id: run?.news_id || '',
    content_version: contentOutput.version_number,
  }

  // Store in content_outputs.audio_file
  const { error: updateError } = await client
    .from('content_outputs')
    .update({ audio_file: audioFileMetadata })
    .eq('id', contentOutput.id)

  if (updateError) {
    throw new Error(`Failed to save audio metadata: ${updateError.message}`)
  }

  return audioFileMetadata
}

// ============================================
// N8N WEBHOOK (SERVER-SIDE DIRECT)
// ============================================

/**
 * Trigger n8n graphic generation webhook directly (server-side).
 * This bypasses the /api/webhook/n8n-images proxy since we're already on the server.
 * Fire-and-forget: does not wait for n8n response.
 */
export async function triggerN8nImageGeneration(payload: {
  runId: string
  newsId: string
  newsTitle: string
  formatSpecName: string
  storyboard: any
  narrativeStrategy: string[]
  lensVersion?: any
}): Promise<void> {
  const webhookUrl = process.env.N8N_GRAPHIC_WEBHOOK_URL
  if (!webhookUrl) {
    console.warn('[Pipeline] N8N_GRAPHIC_WEBHOOK_URL not set, skipping image generation')
    return
  }

  const body = {
    ...payload,
    triggeredAt: new Date().toISOString(),
  }

  // Fire-and-forget
  fetch(webhookUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }).catch((err) => {
    console.error('[Pipeline] n8n webhook fire-and-forget error:', err instanceof Error ? err.message : err)
  })

  console.log('[Pipeline] n8n webhook triggered for run:', payload.runId)
}

// ============================================
// EXECUTION ORCHESTRATOR
// ============================================

export interface ExecutionResult {
  automationId: string
  runId: string | null
  success: boolean
  error?: string
}

interface AutomationStatsUpdateOptions {
  incrementRunCount?: boolean
}

interface NotificationParams {
  publisherId: string
  type: 'automation_complete' | 'automation_failed' | 'system'
  title: string
  message: string
  runId?: string
  automationId?: string
  previewData?: Record<string, any>
}

/**
 * Run the full content generation pipeline for an automation.
 * Used by both Vercel Cron (scheduled) and "Run Now" (manual trigger).
 *
 * Status lifecycle: generating → completed (success) | failed (error)
 */
export async function executeAutomation(
  automation: any,
  client: SupabaseClient
): Promise<ExecutionResult> {
  const automationId = automation.id
  let runId: string | null = null
  let statsUpdatedForThisExecution = false

  console.log(`[AutomationExecute] Running automation "${automation.name}" (${automationId})`)

  try {
    // Expire stale runs stuck in 'generating' for over 10 minutes (e.g., Vercel timeout)
    const tenMinutesAgo = new Date(Date.now() - 10 * 60 * 1000).toISOString()
    await client
      .from('runs')
      .update({ status: 'failed', skip_reason: 'Expired: stuck in generating for over 10 minutes' })
      .eq('automation_id', automationId)
      .eq('status', 'generating')
      .lt('created_at', tenMinutesAgo)

    // Guard: check if a run is already in progress for this automation
    const { count: inProgressCount } = await client
      .from('runs')
      .select('*', { count: 'exact', head: true })
      .eq('automation_id', automationId)
      .eq('status', 'generating')

    if (inProgressCount && inProgressCount > 0) {
      console.log(`[AutomationExecute] Skipping "${automation.name}" — run already in progress`)
      return { automationId, runId: null, success: true, error: 'skipped: run in progress' }
    }

    // Step 1: Load the automation's House Lens (needed for AI article scoring)
    if (!automation.lens_id) {
      console.log(`[AutomationExecute] No lens_id set for "${automation.name}"`)
      await createNotification(client, {
        publisherId: automation.publisher_id,
        type: 'automation_failed',
        title: `${automation.name}: No House Lens`,
        message: 'Edit this automation to select a House Lens.',
        automationId,
      })
      await updateAutomationStats(automationId, client, { incrementRunCount: false })
      return { automationId, runId: null, success: false, error: 'no House Lens configured' }
    }

    const { data: lensData, error: lensError } = await client
      .from('lenses')
      .select(`
        id, name,
        lens_versions!inner (
          id, version_number, json_payload
        )
      `)
      .eq('id', automation.lens_id)
      .is('archived_at', null)
      .eq('lens_versions.is_current', true)
      .eq('lens_versions.is_definitive', true)
      .single()

    if (lensError || !lensData) {
      console.log(`[AutomationExecute] House Lens not found or archived for "${automation.name}" (lens_id: ${automation.lens_id})`)
      await createNotification(client, {
        publisherId: automation.publisher_id,
        type: 'automation_failed',
        title: `${automation.name}: House Lens unavailable`,
        message: 'The selected House Lens has been archived. Edit this automation to select a new one.',
        automationId,
      })
      await updateAutomationStats(automationId, client, { incrementRunCount: false })
      return { automationId, runId: null, success: false, error: 'House Lens not found or archived' }
    }

    const lensVersion = lensData.lens_versions[0]
    const lensMarkdown = lensVersion.json_payload
      ? lensDataToMarkdown(lensVersion.json_payload)
      : '(No creator lens defined)'

    // Step 2: Select article (with lens context for AI scoring)
    const article = await selectArticle(
      automation.selection_criteria,
      automation.publisher_id,
      client,
      lensMarkdown
    )

    if (!article) {
      const criteria = automation.selection_criteria
      console.log(`[AutomationExecute] No matching articles for "${automation.name}"`)
      await createNotification(client, {
        publisherId: automation.publisher_id,
        type: 'system',
        title: `${automation.name} skipped`,
        message: criteria.topic_description
          ? 'No articles matched your topic criteria in the selected time period.'
          : 'No articles matched your criteria in the selected time period.',
        automationId,
      })
      await updateAutomationStats(automationId, client, { incrementRunCount: false })
      return { automationId, runId: null, success: true, error: 'skipped: no matching articles' }
    }

    // Guard: check if this article was already used by this automation recently
    // Exclude failed runs so the same article can be retried after fixing issues
    const twentyFourHoursAgo = new Date(Date.now() - 24 * 60 * 60 * 1000)
    const { count: duplicateCount } = await client
      .from('runs')
      .select('*', { count: 'exact', head: true })
      .eq('automation_id', automationId)
      .eq('news_id', article.news_id)
      .gte('created_at', twentyFourHoursAgo.toISOString())
      .neq('status', 'failed')

    if (duplicateCount && duplicateCount > 0) {
      console.log(`[AutomationExecute] Skipping "${automation.name}" — duplicate article "${article.title}"`)
      await createNotification(client, {
        publisherId: automation.publisher_id,
        type: 'system',
        title: `${automation.name} skipped`,
        message: `Article "${article.title}" was already used in the last 24 hours.`,
        automationId,
      })
      await updateAutomationStats(automationId, client, { incrementRunCount: false })
      return { automationId, runId: null, success: true, error: 'skipped: duplicate article' }
    }

    // Step 3: Create run record
    const { data: run, error: runError } = await client
      .from('runs')
      .insert({
        publisher_id: automation.publisher_id,
        news_id: article.news_id,
        lens_version_id: lensVersion.id,
        format_spec_id: automation.format_spec_id,
        status: 'generating',
        automation_id: automationId,
      })
      .select()
      .single()

    if (runError || !run) {
      throw new Error(`Failed to create run: ${runError?.message}`)
    }

    runId = run.id
    const currentRunId: string = run.id
    console.log(`[AutomationExecute] Run created: ${currentRunId}`)

    // Fetch brand context once and cache on runs table
    const brandQueryText = [article.title, article.summary].filter(Boolean).join(' ').slice(0, 500)
    const brandContext = await fetchBrandContext(brandQueryText, automation.publisher_id)
    if (brandContext) {
      await client.from('runs').update({ brand_context_cache: brandContext }).eq('id', currentRunId)
      console.log(`[AutomationExecute] Brand context cached on run`)
    }

    // Count this execution attempt immediately after creating a run record.
    // This avoids stale dashboard stats if execution is interrupted mid-pipeline.
    await updateAutomationStats(automationId, client)
    statsUpdatedForThisExecution = true

    // Step 4: Generate angles
    const anglesResult = await generateAnglesForRun(currentRunId, client)
    console.log(`[AutomationExecute] Angles generated (${anglesResult.data.angle_menu?.length || 0} angles)`)

    // Step 5: AI selects best angle (reuse lensMarkdown from Step 1)
    const selectedIndex = await selectBestAngle(anglesResult.data, lensMarkdown)

    await client
      .from('runs')
      .update({ selected_angle_index: selectedIndex })
      .eq('id', currentRunId)

    console.log(`[AutomationExecute] Angle selected: index ${selectedIndex}`)

    // Step 6: Generate storyboard
    const storyboardResult = await generateStoryboardForRun(currentRunId, client)
    console.log(`[AutomationExecute] Storyboard generated`)

    // Step 7: Generate content (sets status to 'completed' internally)
    const contentResult = await generateContentForRun(currentRunId, client)
    console.log(`[AutomationExecute] Content generated (${contentResult.format})`)

    // Step 8: Trigger n8n for carousel image generation
    if (contentResult.isCarousel && contentResult.data.carousel_structure) {
      const storyboard = storyboardResult.data
      await triggerN8nImageGeneration({
        runId: currentRunId,
        newsId: article.news_id,
        newsTitle: article.title,
        formatSpecName: contentResult.format,
        storyboard: storyboard.graphic_structure || storyboard,
        narrativeStrategy: storyboard.narrative_strategy || [],
        lensVersion: {
          id: lensVersion.id,
          versionNumber: lensVersion.version_number,
          jsonPayload: lensVersion.json_payload,
          lensName: lensData.name,
        },
      })
      console.log(`[AutomationExecute] n8n image generation triggered`)
    }

    // Step 8b: Synthesize audio (TTS) for audio formats
    if (contentResult.isAudio) {
      try {
        const audioMeta = await synthesizeAudioForRun(currentRunId, automation.publisher_id, client)
        console.log(`[AutomationExecute] Audio synthesized (${audioMeta.total_segments} segments, voice: ${audioMeta.voice_id})`)
      } catch (ttsError) {
        // TTS failure is non-fatal — the script content is still usable
        console.error(`[AutomationExecute] TTS synthesis failed (non-fatal):`, ttsError instanceof Error ? ttsError.message : ttsError)
      }
    }

    // Step 9: Create success notification
    await createNotification(client, {
      publisherId: automation.publisher_id,
      type: 'automation_complete',
      title: `${automation.name} completed`,
      message: `New ${contentResult.format} content ready: "${article.title}"`,
      runId: currentRunId,
      automationId,
      previewData: {
        article_title: article.title,
        format: contentResult.format,
      },
    })

    console.log(`[AutomationExecute] Automation "${automation.name}" completed successfully`)
    return { automationId, runId, success: true }

  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : 'Unknown error'
    console.error(`[AutomationExecute] Automation "${automation.name}" failed:`, errorMessage)

    // Mark the run as failed if it was created (unblocks in-progress guard)
    if (runId) {
      await client
        .from('runs')
        .update({ status: 'failed', skip_reason: errorMessage })
        .eq('id', runId)
        .then(null, (dbErr: Error) => {
          console.error('[AutomationExecute] Failed to mark run as failed:', dbErr.message)
        })
    }

    // Update stats if this execution path didn't already do it after run creation.
    if (!statsUpdatedForThisExecution) {
      await updateAutomationStats(automationId, client, { incrementRunCount: !!runId }).catch((statsErr: Error) => {
        console.error('[AutomationExecute] Failed to update stats after failure:', statsErr.message)
      })
    }

    // Create failure notification (with runId so user can navigate to partial run)
    await createNotification(client, {
      publisherId: automation.publisher_id,
      type: 'automation_failed',
      title: `${automation.name} failed`,
      message: errorMessage,
      runId: runId ?? undefined,
      automationId,
    }).catch(notifError => {
      console.error('[AutomationExecute] Failed to create error notification:', notifError)
    })

    return { automationId, runId, success: false, error: errorMessage }
  }
}

export async function updateAutomationStats(
  automationId: string,
  client: SupabaseClient,
  options?: AutomationStatsUpdateOptions
): Promise<void> {
  const { data: automation } = await client
    .from('automations')
    .select('run_count, schedule_type, schedule_time, timezone')
    .eq('id', automationId)
    .single()

  const currentCount = automation?.run_count || 0
  const incrementRunCount = options?.incrementRunCount ?? true

  let nextRunAt: string | null = null
  if (automation) {
    if (automation.schedule_type === 'hourly') {
      const nextRun = new Date(Date.now() + 60 * 60 * 1000)
      nextRunAt = nextRun.toISOString()
    } else if (automation.schedule_type === 'daily') {
      const nextRun = new Date(Date.now() + 24 * 60 * 60 * 1000)
      nextRunAt = nextRun.toISOString()
    }
  }

  await client
    .from('automations')
    .update({
      last_run_at: new Date().toISOString(),
      next_run_at: nextRunAt,
      run_count: incrementRunCount ? currentCount + 1 : currentCount,
      updated_at: new Date().toISOString(),
    })
    .eq('id', automationId)
}

export async function createNotification(
  client: SupabaseClient,
  params: NotificationParams
): Promise<void> {
  const { error } = await client
    .from('notifications')
    .insert({
      publisher_id: params.publisherId,
      type: params.type,
      title: params.title,
      message: params.message,
      related_run_id: params.runId || null,
      related_automation_id: params.automationId || null,
      preview_data: params.previewData || {},
      is_read: false,
    })

  if (error) {
    console.error('[AutomationExecute] Notification insert failed:', error)
    // Don't throw - notifications are best-effort
  }
}
