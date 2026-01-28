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

    // Get ALL artifacts for this run/type to determine proper version number
    const { data: allArtifacts, error: fetchError } = await supabase
      .from('artifacts')
      .select('id, version_number, is_active')
      .eq('run_id', runId)
      .eq('artifact_type', 'styles')
      .order('version_number', { ascending: false })

    if (fetchError) {
      console.error('[Styles API] Failed to fetch existing artifacts:', fetchError)
      return NextResponse.json(
        { error: 'Failed to check existing versions. Please try again.' },
        { status: 500 }
      )
    }

    // Determine new version number based on highest existing version
    const highestVersion = allArtifacts && allArtifacts.length > 0
      ? allArtifacts[0].version_number
      : 0
    const newVersionNumber = highestVersion + 1

    console.log('[Styles API] Highest existing version:', highestVersion, '| Creating version:', newVersionNumber)

    // Use upsert approach: Try to insert first, if constraint violation, fetch existing version
    const { data: insertedArtifact, error: artifactError } = await supabase
      .from('artifacts')
      .insert({
        run_id: runId,
        artifact_type: 'styles',
        content: parsed,
        version_number: newVersionNumber,
        is_active: true
      })
      .select()
      .single()

    if (artifactError) {
      console.error('[Styles API] Failed to save artifact:', artifactError)

      // If this is a duplicate key constraint violation (23505), it means another concurrent request
      // already created this version. Fetch it and return success.
      if (artifactError.code === '23505') {
        console.log('[Styles API] Version', newVersionNumber, 'already exists (race condition), fetching existing version')

        // Fetch the existing version that was just created by the other request
        // Don't filter by is_active because the other request might not have deactivated old versions yet
        const { data: existingArtifact, error: fetchError } = await supabase
          .from('artifacts')
          .select('content')
          .eq('run_id', runId)
          .eq('artifact_type', 'styles')
          .eq('version_number', newVersionNumber)
          .single()

        if (existingArtifact) {
          console.log('[Styles API] Found existing version', newVersionNumber, ', returning its data')
          return NextResponse.json({
            success: true,
            data: existingArtifact.content
          })
        }

        // If we still can't find it, log the error and fall through to 500
        console.error('[Styles API] Could not fetch existing version:', fetchError)
      }

      // For other errors, return error response
      return NextResponse.json(
        { error: 'Failed to save styles. Please try again.' },
        { status: 500 }
      )
    }

    // Successfully inserted new version - now deactivate old ones
    if (allArtifacts && allArtifacts.length > 0) {
      const { error: deactivateError } = await supabase
        .from('artifacts')
        .update({
          is_active: false,
          superseded_at: new Date().toISOString()
        })
        .eq('run_id', runId)
        .eq('artifact_type', 'styles')
        .neq('version_number', newVersionNumber) // Don't deactivate the one we just created

      if (deactivateError) {
        console.error('[Styles API] Failed to deactivate old versions:', deactivateError)
        // Non-critical error - the new version is already inserted, so continue
      } else {
        console.log('[Styles API] Deactivated', allArtifacts.length, 'old version(s)')
      }
    }

    console.log('[Styles API] Artifact saved successfully as version', newVersionNumber)

    return NextResponse.json({
      success: true,
      data: parsed
    })
  } catch (error) {
    console.error('Styles generation error:', error)
    return NextResponse.json(
      { error: 'Platform is facing technical issues. Please try again later.' },
      { status: 500 }
    )
  }
}
