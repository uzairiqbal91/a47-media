import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { callOpenRouter, parseAIResponse } from '@/lib/ai/openrouter'
import { SYSTEM_PROMPTS } from '@/lib/ai/system-prompts'
import { lensDataToMarkdown } from '@/lib/lens/lens-parser'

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

    // Fetch run with all related data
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
      .select('content')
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

    // Convert JSON payload to markdown for AI consumption
    const lensMarkdown = lensVersion.json_payload
      ? lensDataToMarkdown(lensVersion.json_payload)
      : '(No creator lens defined)'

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
      SYSTEM_PROMPTS.GENERATE_CONTENT,
      userPrompt,
      {
        temperature: 0.7,
        maxTokens: 8192
      }
    )

    // Parse the AI response
    const parsed = parseAIResponse(aiResponse)

    // Save to content_outputs table
    const { error: contentError } = await supabase
      .from('content_outputs')
      .insert({
        run_id: runId,
        content: parsed,
        version_number: 1,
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
  } catch (error) {
    console.error('Content generation error:', error)
    return NextResponse.json(
      { error: 'Platform is facing technical issues. Please try again later.' },
      { status: 500 }
    )
  }
}
