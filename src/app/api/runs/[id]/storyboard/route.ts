import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { callOpenRouter, parseAIResponse } from '@/lib/ai/openrouter'
import { SYSTEM_PROMPTS } from '@/lib/ai/system-prompts'
import { lensDataToMarkdown } from '@/lib/lens/lens-parser'

/**
 * Generate storyboard for a run based on selected angle and style
 * POST /api/runs/[id]/storyboard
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

    // Fetch angles artifact
    const { data: anglesArtifact, error: anglesError } = await supabase
      .from('artifacts')
      .select('content')
      .eq('run_id', runId)
      .eq('artifact_type', 'angles')
      .order('created_at', { ascending: false })
      .limit(1)
      .single()

    if (anglesError || !anglesArtifact) {
      return NextResponse.json(
        { error: 'Angles not found. Please generate angles first.' },
        { status: 404 }
      )
    }

    // Fetch styles artifact
    const { data: stylesArtifact, error: stylesError } = await supabase
      .from('artifacts')
      .select('content')
      .eq('run_id', runId)
      .eq('artifact_type', 'styles')
      .order('created_at', { ascending: false })
      .limit(1)
      .single()

    if (stylesError || !stylesArtifact) {
      return NextResponse.json(
        { error: 'Styles not found. Please generate styles first.' },
        { status: 404 }
      )
    }

    // Get selected angle and style
    const angles = anglesArtifact.content as any
    const styles = stylesArtifact.content as any

    const selectedAngleIndex = run.selected_angle_index
    const selectedStyleIndex = run.selected_style_index

    if (selectedAngleIndex === null || selectedAngleIndex === undefined) {
      return NextResponse.json(
        { error: 'No angle selected. Please select an angle first.' },
        { status: 400 }
      )
    }

    if (selectedStyleIndex === null || selectedStyleIndex === undefined) {
      return NextResponse.json(
        { error: 'No style selected. Please select a style first.' },
        { status: 400 }
      )
    }

    const selectedAngle = angles.angle_menu?.[selectedAngleIndex] || angles[selectedAngleIndex]
    const selectedStyle = styles.story_style_options?.[selectedStyleIndex] || styles[selectedStyleIndex]

    // Build user prompt
    const article = run.news
    const lensVersion = run.lens_versions
    const format = run.format_specs

    // Convert json_payload to markdown format for AI prompt
    const lensMarkdown = lensVersion.json_payload
      ? lensDataToMarkdown(lensVersion.json_payload)
      : '(No creator lens defined)'

    // Determine format type for storyboard structure
    const formatType = format.format.toLowerCase() // 'video', 'audio', 'text', or 'graphic'

    // Extract target length/duration from spec_details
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

Selected Story Style:
${JSON.stringify(selectedStyle, null, 2)}

---

Generate a production-ready storyboard blueprint for this ${formatType} format.
Follow the ${formatType.toUpperCase()} storyboard structure defined in the system prompt.
Include all universal elements (narrative strategy, audience starting point, key facts, pacing notes, quality checks).
Make it actionable for content creators to execute from.
`.trim()

    // Call OpenRouter API (non-streaming)
    const aiResponse = await callOpenRouter(
      SYSTEM_PROMPTS.GENERATE_STORYBOARD,
      userPrompt,
      {
        temperature: 0.7,
        maxTokens: 6144  // Increased from 5120 to prevent JSON truncation on detailed storyboards
      }
    )

    // Parse the AI response
    const parsed = parseAIResponse(aiResponse)

    // Get existing storyboard versions to determine next version number
    const { data: existingVersions, error: versionsError } = await supabase
      .from('artifacts')
      .select('version_number')
      .eq('run_id', runId)
      .eq('artifact_type', 'storyboard')
      .order('version_number', { ascending: false })

    if (versionsError) {
      console.error('[Storyboard API] Failed to fetch existing versions:', versionsError)
    }

    const maxVersion = existingVersions?.[0]?.version_number || 0
    const newVersionNumber = maxVersion + 1

    // Check max 5 versions limit
    if (newVersionNumber > 5) {
      return NextResponse.json(
        { error: 'Maximum 5 storyboard versions reached. Delete an old version to generate more.' },
        { status: 400 }
      )
    }

    console.log('[Storyboard API] Creating version', newVersionNumber)

    // Mark all existing versions as not active
    if (maxVersion > 0) {
      const { error: deactivateError } = await supabase
        .from('artifacts')
        .update({ is_active: false, superseded_at: new Date().toISOString() })
        .eq('run_id', runId)
        .eq('artifact_type', 'storyboard')

      if (deactivateError) {
        console.error('[Storyboard API] Failed to deactivate old versions:', deactivateError)
        return NextResponse.json(
          { error: 'Failed to update existing versions. Please try again.' },
          { status: 500 }
        )
      }
    }

    // Insert new storyboard artifact with incremented version number
    const { error: artifactError } = await supabase
      .from('artifacts')
      .insert({
        run_id: runId,
        artifact_type: 'storyboard',
        content: parsed,
        version_number: newVersionNumber,
        is_active: true
      })

    if (artifactError) {
      console.error('[Storyboard API] Failed to save storyboard artifact:', artifactError)
      return NextResponse.json(
        { error: 'Failed to save storyboard. Please try again.' },
        { status: 500 }
      )
    }

    console.log('[Storyboard API] Artifact saved successfully as version', newVersionNumber)

    return NextResponse.json({
      success: true,
      data: parsed,
      version: newVersionNumber
    })
  } catch (error) {
    console.error('Storyboard generation error:', error)
    return NextResponse.json(
      { error: 'Platform is facing technical issues. Please try again later.' },
      { status: 500 }
    )
  }
}
