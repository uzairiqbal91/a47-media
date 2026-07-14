import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { getContentCreditCost } from '@/lib/credits/content-costs'
import { callOpenRouter, callOpenRouterImageGen, parseAIResponse } from '@/lib/ai/openrouter'
import { VALID_ASPECT_RATIOS } from '@/lib/wizard/format-config'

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
  // Hoisted so the catch can refund the exact amount charged (was a broken ad-hoc refund).
  let refundAmount = 0
  let refundPublisherId = ''
  try { // rpc-trycatch-ok: handler-wide error boundary; the deduct_credits inside checks { error }
    const { id: runId } = await params
    const body = await request.json()
    const { instruction, aspect_ratio: aspectRatio } = body

    if (!instruction || typeof instruction !== 'string') {
      return NextResponse.json(
        { error: 'Refinement instruction is required' },
        { status: 400 }
      )
    }

    // Sanitize instruction: limit length and strip control characters
    const sanitizedInstruction = instruction
      .slice(0, 500)
      .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '')
      .trim()

    if (!sanitizedInstruction) {
      return NextResponse.json(
        { error: 'Invalid refinement instruction' },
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

    // Auth + ownership check
    const { data: { user } } = await supabase.auth.getUser()
    if (!user || run.publisher_id !== user.id) {
      return NextResponse.json(
        { error: 'Unauthorized' },
        { status: 401 }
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

    // Deduct credits before refinement (atomic — prevents race conditions)
    // Cost varies by format: text=1, graphic=5, audio=10, video=30
    const creditCost = getContentCreditCost(run.format_specs.format)

    const serviceClient = await createServiceClient()
    const { data: deductResult, error: deductError } = await serviceClient.rpc('deduct_credits', {
      p_publisher_id: run.publisher_id,
      p_amount: creditCost,
      p_description: `Content refinement: ${run.format_specs.spec_name} (${creditCost} credits) — ${sanitizedInstruction}`,
      p_related_id: runId,
    })

    if (deductError) {
      console.error('[Refine Route] Credit deduction failed:', deductError)
      return NextResponse.json(
        { error: `Insufficient credits. You need ${creditCost} credits to refine ${run.format_specs.spec_name}.` },
        { status: 402 }
      )
    }
    // Charge committed — record what to refund if anything below throws.
    refundAmount = creditCost
    refundPublisherId = run.publisher_id

    // Check if this is an infographic refinement
    if (currentContent.infographic_image) {
      const originalPrompt = currentContent.infographic_image.prompt_used
      const refinedPrompt = `${originalPrompt}\n\nAdditional instruction: ${sanitizedInstruction}`

      // Generate new image with refined prompt
      const validRatio = aspectRatio && VALID_ASPECT_RATIOS.includes(aspectRatio) ? aspectRatio : '9:16'
      const { base64Data, mimeType, textResponse } = await callOpenRouterImageGen(refinedPrompt, validRatio)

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
          client_workspace_id: run.client_workspace_id ?? null,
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
${sanitizedInstruction}

---

Apply this refinement to the content. Return the complete refined content in the same JSON structure.
`.trim()

    // Call OpenRouter API
    const aiResponse = await callOpenRouter(
      systemPrompt,
      userPrompt,
      {
        temperature: 0.7,
        maxTokens: 8192,
        responseFormat: { type: 'json_object' },
      }
    )

    // Parse the AI response
    const refined = parseAIResponse(aiResponse)
    if (!refined) {
      return NextResponse.json(
        { error: 'Failed to parse refined content. Please try again.' },
        { status: 500 }
      )
    }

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
    // hero_image carried over from current version (user can manually regenerate if needed)
    const { error: insertError } = await supabase
      .from('content_outputs')
      .insert({
        run_id: runId,
        client_workspace_id: run.client_workspace_id ?? null,
        content: refined,
        audio_file: null,
        hero_image: currentContent.hero_image || null,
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

    // Refund the credit since refinement failed. Was calling a non-existent RPC
    // (`refund_credit` singular, with a `p_run_id` param that doesn't exist) and
    // discarding the result, so refinement-failure refunds silently never happened.
    // Use the real refund_credits(p_publisher_id, p_amount, …) and check { error }.
    if (refundAmount > 0 && refundPublisherId) {
      try { // rpc-trycatch-ok: best-effort refund in the failure path — { error } logged below; try guards a network throw
        const refundClient = await createServiceClient()
        const { error: refundRpcError } = await refundClient.rpc('refund_credits', {
          p_publisher_id: refundPublisherId,
          p_amount: refundAmount,
          p_description: 'Content refinement failed — refund',
        })
        if (refundRpcError) console.error('[Refine Route] Failed to refund credits:', refundRpcError)
        else console.log(`[Refine Route] ${refundAmount} credit(s) refunded after refinement failure`)
      } catch (refundError) {
        console.error('[Refine Route] Failed to refund credits (threw):', refundError)
      }
    }

    return NextResponse.json(
      { error: 'Platform is facing technical issues. Please try again later.' },
      { status: 500 }
    )
  }
}
