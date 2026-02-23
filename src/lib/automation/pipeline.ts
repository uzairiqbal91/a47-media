/**
 * Content generation pipeline for automation runs.
 * Extracted from the wizard API routes to be callable by both
 * the wizard (cookie auth) and automation scheduler (service role).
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
} from '@/lib/ai'
import { lensDataToMarkdown } from '@/lib/lens/lens-parser'
import { getTemplatesForCarousel, formatTemplatesForPrompt } from '@/lib/templates'
import {
  synthesizeSpeech,
  chunkTextForTTS,
  stripPacingCues,
  concatenateWavBuffers,
  interleaveWithSilence,
} from '@/lib/ai/dashscope-tts'
import type { QwenTTSVoice } from '@/lib/ai/dashscope-tts'
import {
  isAudioScriptOutput,
  isPodcastScriptOutput,
} from '@/types/audio-content'
import type { AudioFileMetadata } from '@/types/database'
import type { AudioScriptOutput, PodcastScriptOutput, PodcastSegment } from '@/types/audio-content'

// Carousel format spec names that trigger two-step generation
const CAROUSEL_FORMATS = ['Carousel 5', 'Carousel 7', 'Carousel 10', 'Quote Card', 'Single-page carousel']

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

  const userPrompt = `
Base Article:
Title: ${article.title}
Sources: ${JSON.stringify(article.sources)}
Published: ${new Date(article.date).toLocaleDateString()}

Full Article Content:
${article.deep_research_article}

---

Creator Lens Document (Full Markdown):
${lensMarkdown}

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
  })

  const parsed = parseAIResponse(aiResponse)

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

Creator Lens Document (Full Markdown):
${lensMarkdown}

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
  })

  const parsed = parseAIResponse(aiResponse)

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

  const isInfographicFormat = format.spec_name === 'Infographic'
  const isCarouselFormat = CAROUSEL_FORMATS.includes(format.spec_name)
  const isAudioFormat = format.format === 'audio'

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

    const structureResponse = await callOpenRouter(
      GENERATE_CAROUSEL_STRUCTURE_DYNAMIC(templateContext),
      structurePrompt,
      { temperature: 0.7, maxTokens: 4096 }
    )

    const carouselStructure = parseAIResponse(structureResponse)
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
      maxTokens: 4096,
    })

    const carouselCopy = parseAIResponse(copyResponse)
    carouselCopy.news_id = news.id
    carouselCopy.artifact_id = storyboardArtifact.id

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
    const formatCategory = (format.format || '').toLowerCase()
    const isTextFormat = formatCategory === 'text'
    const audioPrompt = isAudioFormat ? getAudioFormatPrompt(format.spec_name) : null
    const textPrompt = isTextFormat ? getTextFormatPrompt(format.spec_name) : null

    console.log(`[generateContentForRun] Branch debug:`, {
      formatCategory,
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
    }

    const aiResponse = await callOpenRouter(systemPrompt, userPrompt, {
      temperature: 0.7,
      maxTokens,
    })

    const parsed = parseAIResponse(aiResponse)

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
    }
  }

  // Insert content output
  const { error: contentError } = await client
    .from('content_outputs')
    .insert(insertPayload)

  if (contentError) {
    throw new Error(`Failed to save content: ${contentError.message}`)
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

/** Default voices for automated TTS when no user is present to choose */
const DEFAULT_VOICE: QwenTTSVoice = 'Cherry'
const DEFAULT_GUEST_VOICE: QwenTTSVoice = 'Neil'

/**
 * Synthesize audio (TTS) for a completed audio run.
 * Mirrors the logic in /api/runs/[id]/audio/route.ts but runs server-side
 * with service client (no cookie auth needed).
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

  // Synthesize all segments
  const allSegmentBuffers: ArrayBuffer[] = []

  if (isPodcast) {
    const podcastScript = contentOutput.content as PodcastScriptOutput
    for (const segment of podcastScript.script.segments) {
      for (const turn of segment.dialogue) {
        const turnVoice = turn.speaker === 'HOST' ? DEFAULT_VOICE : DEFAULT_GUEST_VOICE
        const cleanText = stripPacingCues(turn.text)
        const textChunks = chunkTextForTTS(cleanText)

        const chunkBuffers: ArrayBuffer[] = []
        for (const chunk of textChunks) {
          const result = await synthesizeSpeech({ text: chunk, voice: turnVoice })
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
      const cleanText = stripPacingCues(segment.script)
      const textChunks = chunkTextForTTS(cleanText)

      const chunkBuffers: ArrayBuffer[] = []
      for (const chunk of textChunks) {
        const result = await synthesizeSpeech({ text: chunk, voice: DEFAULT_VOICE })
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

  const audioFileMetadata: AudioFileMetadata = {
    file_url: signedUrlData.signedUrl,
    storage_path: storagePath,
    voice_id: DEFAULT_VOICE,
    guest_voice_id: isPodcast ? DEFAULT_GUEST_VOICE : undefined,
    model: 'qwen3-tts-instruct-flash',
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
