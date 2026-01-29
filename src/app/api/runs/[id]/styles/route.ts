import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { callOpenRouter, parseAIResponse } from '@/lib/ai/openrouter'
import { SYSTEM_PROMPTS } from '@/lib/ai/system-prompts'
import { lensDataToMarkdown } from '@/lib/lens/lens-parser'

/**
 * Generate story styles for a run based on selected angle
 * POST /api/runs/[id]/styles
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: runId } = await params
    const supabase = await createClient()

    // Fetch run with all related data including selected angle
    const { data: run, error: runError } = await supabase
      .from('runs')
      .select(`
        *,
        news!runs_news_id_fkey (
          news_id,
          title,
          deep_research_article,
          sources,
          date
        ),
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

    // Fetch the ACTIVE angles artifact to get the selected angle
    const { data: anglesArtifact, error: anglesError } = await supabase
      .from('artifacts')
      .select('content, version_number')
      .eq('run_id', runId)
      .eq('artifact_type', 'angles')
      .eq('is_active', true)
      .single()

    if (anglesError || !anglesArtifact) {
      return NextResponse.json(
        { error: 'Angles not found. Please generate angles first.' },
        { status: 404 }
      )
    }

    // Get the selected angle
    const angles = anglesArtifact.content as any
    const selectedAngleIndex = run.selected_angle_index

    if (selectedAngleIndex === null || selectedAngleIndex === undefined) {
      return NextResponse.json(
        { error: 'No angle selected. Please select an angle first.' },
        { status: 400 }
      )
    }

    const selectedAngle = angles.angle_menu?.[selectedAngleIndex] || angles[selectedAngleIndex]

    // Build user prompt with all context
    const article = run.news
    const lensVersion = run.lens_versions
    const format = run.format_specs

    // Convert json_payload to markdown format for AI prompt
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

Selected Angle:
${JSON.stringify(selectedAngle, null, 2)}

---

Generate exactly 3 story style options (1 recommended, 2 alternatives) for this selected angle.
`.trim()

    // Call OpenRouter API (non-streaming)
    const aiResponse = await callOpenRouter(
      SYSTEM_PROMPTS.GENERATE_STYLES,
      userPrompt,
      {
        temperature: 0.7,
        maxTokens: 8192
      }
    )

    // Parse the AI response
    const parsed = parseAIResponse(aiResponse)
    console.log('[Styles API] Response parsed successfully')

    // Get existing style versions to determine next version number
    const { data: existingVersions, error: versionsError } = await supabase
      .from('artifacts')
      .select('version_number')
      .eq('run_id', runId)
      .eq('artifact_type', 'styles')
      .order('version_number', { ascending: false })

    if (versionsError) {
      console.error('[Styles API] Failed to fetch existing versions:', versionsError)
    }

    const maxVersion = existingVersions?.[0]?.version_number || 0
    const newVersionNumber = maxVersion + 1

    // Check max 5 versions limit
    if (newVersionNumber > 5) {
      return NextResponse.json(
        { error: 'Maximum 5 style versions reached. Delete an old version to generate more.' },
        { status: 400 }
      )
    }

    console.log('[Styles API] Creating version', newVersionNumber)

    // Mark all existing versions as not active
    if (maxVersion > 0) {
      const { error: deactivateError } = await supabase
        .from('artifacts')
        .update({ is_active: false, superseded_at: new Date().toISOString() })
        .eq('run_id', runId)
        .eq('artifact_type', 'styles')

      if (deactivateError) {
        console.error('[Styles API] Failed to deactivate old versions:', deactivateError)
        return NextResponse.json(
          { error: 'Failed to update existing versions. Please try again.' },
          { status: 500 }
        )
      }
    }

    // Insert new artifact with incremented version number
    const { error: insertError } = await supabase
      .from('artifacts')
      .insert({
        run_id: runId,
        artifact_type: 'styles',
        content: parsed,
        version_number: newVersionNumber,
        is_active: true
      })

    if (insertError) {
      console.error('[Styles API] Failed to insert artifact:', insertError)
      return NextResponse.json(
        { error: 'Failed to save styles. Please try again.' },
        { status: 500 }
      )
    }

    console.log('[Styles API] Artifact saved successfully as version', newVersionNumber)

    return NextResponse.json({
      success: true,
      data: parsed,
      version: newVersionNumber
    })
  } catch (error) {
    console.error('Styles generation error:', error)
    return NextResponse.json(
      { error: 'Platform is facing technical issues. Please try again later.' },
      { status: 500 }
    )
  }
}
