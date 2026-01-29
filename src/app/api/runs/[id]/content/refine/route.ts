import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { callOpenRouter, parseAIResponse } from '@/lib/ai/openrouter'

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

    // Insert new refined version
    const { error: insertError } = await supabase
      .from('content_outputs')
      .insert({
        run_id: runId,
        content: refined,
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
