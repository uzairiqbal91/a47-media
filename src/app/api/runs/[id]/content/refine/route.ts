import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { callOpenRouter, callOpenRouterImageGen, parseAIResponse } from '@/lib/ai/openrouter'

function getFormatConstraints(specName: string): string {
  const constraints: Record<string, string> = {
    'Blog Post Long': '\nFORMAT CONSTRAINTS: 1000 words MAX. Keep the same section structure (title, introduction, sections[], conclusion). Preserve meta_description and tags.',
    'Blog Post Short': '\nFORMAT CONSTRAINTS: 500 words MAX. Keep the same section structure. Every sentence must earn its spot.',
    'LinkedIn Post': '\nFORMAT CONSTRAINTS: 150 words MAX. Keep hook/body/closing/full_text structure. Single-sentence paragraphs. No hashtags, no links.',
    'Newsletter': '\nFORMAT CONSTRAINTS: 500 words MAX. Keep subject_line, preview_text, greeting, sections[], cta, sign_off structure. Subject line max 8 words.',
  }

  // Tweet thread match
  if (specName.match(/^Tweet Thread/i)) {
    return '\nFORMAT CONSTRAINTS: 280 characters MAX per tweet (HARD LIMIT). Keep the tweets[] array structure with position, text, character_count, tweet_type. Recount characters after any text change.'
  }

  // Audio format match
  if (specName.toLowerCase().includes('short audio')) {
    return '\nFORMAT CONSTRAINTS: Keep the same JSON structure with generation_meta, script.segments[], script.sound_design[], and quality_checks. Each segment must have segment_name, timing, duration_minutes, script (TTS-ready text), and optional article_anchor. Control pacing through punctuation: "..." for pauses, short sentences for emphasis, em dashes for beats. NO parenthetical cues like (PAUSE) — the TTS engine reads them literally. Total duration 1.5-3 minutes.'
  }

  // Podcast format match
  if (specName.toLowerCase().includes('podcast')) {
    return '\nFORMAT CONSTRAINTS: Keep the same JSON structure with generation_meta (including speakers[]), script.segments[] with dialogue[] turns, script.sound_design[], and quality_checks. Each dialogue turn must have speaker (HOST/GUEST) and text (TTS-ready). Keep the same speaker names and personalities. Control pacing through punctuation — NO parenthetical cues. Total duration 5-10 minutes.'
  }

  return constraints[specName] || ''
}

/**
 * Refine existing content based on user preset
 * POST /api/runs/[id]/content/refine
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: runId } = await params
    const body = await request.json()
    const { instruction } = body

    if (!instruction) {
      return NextResponse.json(
        { error: 'Refinement instruction is required' },
        { status: 400 }
      )
    }

    const supabase = await createClient()

    // Fetch run with lens data
    const { data: run, error: runError } = await supabase
      .from('runs')
      .select(`
        *,
        lens_versions!runs_lens_version_id_fkey (
          id,
          json_payload
        ),
        format_specs!runs_format_spec_id_fkey (
          id,
          spec_name,
          format,
          spec_details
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

    // Fetch current content
    const { data: currentContent, error: contentError } = await supabase
      .from('content_outputs')
      .select('*')
      .eq('run_id', runId)
      .eq('is_current', true)
      .single()

    if (contentError || !currentContent) {
      return NextResponse.json(
        { error: 'Current content not found. Please generate content first.' },
        { status: 404 }
      )
    }

    // Check if this is an infographic refinement
    if (currentContent.infographic_image) {
      const originalPrompt = currentContent.infographic_image.prompt_used
      const refinedPrompt = `${originalPrompt}\n\nAdditional instruction: ${instruction}`

      // Generate new image with refined prompt
      const { base64Data, mimeType, textResponse } = await callOpenRouterImageGen(refinedPrompt)

      // Convert base64 to Uint8Array
      const imageBuffer = Buffer.from(base64Data, 'base64')
      const imageBytes = new Uint8Array(imageBuffer)

      // Get next version number
      const nextVersion = currentContent.version_number + 1

      // Upload to storage
      const ext = mimeType === 'image/jpeg' ? 'jpg' : 'png'
      const storagePath = `${runId}/v${nextVersion}.${ext}`

      const { error: uploadError } = await supabase.storage
        .from('infographics')
        .upload(storagePath, imageBytes, {
          contentType: mimeType,
          upsert: false,
        })

      if (uploadError) {
        console.error('Failed to upload refined infographic:', uploadError)
        return NextResponse.json(
          { error: 'Failed to upload refined infographic. Please try again.' },
          { status: 500 }
        )
      }

      // Get public URL
      const { data: urlData } = supabase.storage
        .from('infographics')
        .getPublicUrl(storagePath)

      const infographicImage = {
        image_url: urlData.publicUrl,
        storage_path: storagePath,
        prompt_used: refinedPrompt,
        model: 'google/gemini-3-pro-image-preview',
        mime_type: mimeType,
        generated_at: new Date().toISOString(),
        news_id: currentContent.infographic_image.news_id,
        artifact_id: currentContent.infographic_image.artifact_id,
        text_response: textResponse || null,
      }

      // Mark current as not current
      await supabase
        .from('content_outputs')
        .update({ is_current: false })
        .eq('run_id', runId)
        .eq('is_current', true)

      // Insert new version
      const { error: insertError } = await supabase
        .from('content_outputs')
        .insert({
          run_id: runId,
          content: 'INFOGRAPHIC_FORMAT',
          infographic_image: infographicImage,
          version_number: nextVersion,
          is_current: true,
          status: 'final',
        })

      if (insertError) {
        console.error('Failed to save refined infographic:', insertError)
        return NextResponse.json(
          { error: 'Failed to save refined infographic. Please try again.' },
          { status: 500 }
        )
      }

      return NextResponse.json({
        success: true,
        data: { infographic_image: infographicImage },
        version: nextVersion,
      })
    }

    // Build refinement prompt
    const lensVersion = run.lens_versions
    const format = run.format_specs

    // Convert json_payload to markdown for AI
    const lensMarkdown = lensVersion.json_payload
      ? Object.entries(lensVersion.json_payload)
          .map(([section, data]: [string, any]) => {
            const title = data.title || section
            const content = Array.isArray(data.content)
              ? data.content.join('\n')
              : data.content || ''
            return `## ${title}\n${content}`
          })
          .join('\n\n')
      : '(No creator lens defined)'

    // Format-specific constraints for text formats
    const formatConstraints = getFormatConstraints(format.spec_name)

    const systemPrompt = `You are a content refinement specialist.

Your job: Apply the user's refinement instruction to existing content while maintaining:
1. Creator's House Lens voice and style
2. Output format requirements
3. Core narrative structure and key facts
4. Overall quality and professionalism

Rules:
- Only apply the specific refinement requested
- Do NOT change unrelated aspects of the content
- Maintain the creator's authentic voice
- Keep format constraints (word count targets, structure, platform specs)
- Preserve all factual accuracy
${formatConstraints}

WRITING QUALITY RULES (preserve these in refined output):
- NEVER use AI vocabulary: delve, tapestry, landscape (abstract), pivotal, crucial, testament, underscore, foster, garner, vibrant, nestled, groundbreaking, renowned, showcase, interplay, intricate
- NEVER use: "serves as," "stands as," "boasts" — use "is," "are," "has"
- NEVER use: "It's not just X, it's Y" parallelisms
- Write at 10th grade reading level or below
- Sound like a human wrote it

Output the same JSON structure as the original content with the refinement applied.`

    const userPrompt = `
Current Content:
${JSON.stringify(currentContent.content, null, 2)}

---

Creator House Lens:
${lensMarkdown}

---

Output Format Specification:
Format: ${format.spec_name}
Category: ${format.format}
Spec Details: ${JSON.stringify(format.spec_details, null, 2)}

---

Refinement Instruction:
${instruction}

---

Apply this refinement to the content. Return the complete refined content in the same JSON structure.
`.trim()

    // Call OpenRouter API
    const aiResponse = await callOpenRouter(
      systemPrompt,
      userPrompt,
      {
        temperature: 0.7,
        maxTokens: 8192
      }
    )

    // Parse the AI response
    const refined = parseAIResponse(aiResponse)

    // Get next version number
    const nextVersion = currentContent.version_number + 1

    // Mark current content as not current
    const { error: updateError } = await supabase
      .from('content_outputs')
      .update({ is_current: false })
      .eq('run_id', runId)
      .eq('is_current', true)

    if (updateError) {
      console.error('Failed to update current content:', updateError)
      return NextResponse.json(
        { error: 'Failed to save refined content. Please try again.' },
        { status: 500 }
      )
    }

    // Insert new refined version (audio_file explicitly null — stale audio not carried over)
    const { error: insertError } = await supabase
      .from('content_outputs')
      .insert({
        run_id: runId,
        content: refined,
        audio_file: null,
        version_number: nextVersion,
        is_current: true,
        status: 'final'
      })

    if (insertError) {
      console.error('Failed to save refined content:', insertError)
      return NextResponse.json(
        { error: 'Failed to save refined content. Please try again.' },
        { status: 500 }
      )
    }

    return NextResponse.json({
      success: true,
      data: refined,
      version: nextVersion
    })
  } catch (error) {
    console.error('Content refinement error:', error)
    return NextResponse.json(
      { error: 'Platform is facing technical issues. Please try again later.' },
      { status: 500 }
    )
  }
}
