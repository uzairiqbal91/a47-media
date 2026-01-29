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

Selected Story Style:
${JSON.stringify(selectedStyle, null, 2)}

---

Please generate a storyboard outline (at least 500 words) that combines this angle and style.
`.trim()

    // Call OpenRouter API (non-streaming)
    const aiResponse = await callOpenRouter(
      SYSTEM_PROMPTS.GENERATE_STORYBOARD,
      userPrompt,
      {
        temperature: 0.7,
        maxTokens: 8192
      }
    )

    // Parse the AI response
    const parsed = parseAIResponse(aiResponse)

    // Save to artifacts table
    const { error: artifactError } = await supabase
      .from('artifacts')
      .insert({
        run_id: runId,
        artifact_type: 'storyboard',
        content: parsed
      })

    if (artifactError) {
      console.error('Failed to save storyboard artifact:', artifactError)
      return NextResponse.json(
        { error: 'Failed to save storyboard. Please try again.' },
        { status: 500 }
      )
    }

    return NextResponse.json({
      success: true,
      data: parsed
    })
  } catch (error) {
    console.error('Storyboard generation error:', error)
    return NextResponse.json(
      { error: 'Platform is facing technical issues. Please try again later.' },
      { status: 500 }
    )
  }
}
