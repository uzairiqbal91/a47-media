import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { callOpenRouter, parseAIResponse, GENERATE_ANGLES } from '@/lib/ai'
import { lensDataToMarkdown } from '@/lib/lens/lens-parser'

/**
 * Generate story angles for a run
 * POST /api/runs/[id]/angles
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: runId } = await params
    const supabase = await createClient()

    // Auth check
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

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

    console.log('[Angles API] Database query result:', { run: !!run, error: runError })

    if (runError || !run) {
      console.error('[Angles API] Run not found:', runError)
      return NextResponse.json(
        { error: 'Run not found' },
        { status: 404 }
      )
    }

    // Ownership check
    if (run.publisher_id !== user.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // Build user prompt with all context
    const article = run.news
    const lensVersion = run.lens_versions
    const format = run.format_specs

    // Convert json_payload to markdown format for AI prompt
    const lensMarkdown = lensVersion.json_payload
      ? lensDataToMarkdown(lensVersion.json_payload)
      : '(No creator lens defined)'

    // Brand RAG is gone. Its retrieval was scoped to a PUBLISHER, so every document a staff
    // member had uploaded — for ANY client — was pooled into one index. Now that any staff
    // member can act in any client workspace, that pool would bleed one client's brand into
    // another's content.
    //
    // The `brandContext` seam stays. It is what the Editorial Guideline refills, per client,
    // once the brand kit lands — tearing the plumbing out here would only mean rebuilding it.
    const brandContext = ''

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

    // Call OpenRouter API (non-streaming)
    console.log('[Angles API] Calling OpenRouter API...')
    const aiResponse = await callOpenRouter(
      GENERATE_ANGLES,
      userPrompt,
      {
        temperature: 0.8,  // Increased for faster, more creative responses
        maxTokens: 4096,   // Reduced to encourage conciseness
        responseFormat: { type: 'json_object' },
      }
    )

    console.log('[Angles API] OpenRouter API response received')

    // Parse the AI response
    const parsed = parseAIResponse(aiResponse)
    if (!parsed) {
      console.error('[Angles API] JSON parse failed. Raw response (first 500 chars):', aiResponse.substring(0, 500))
      return NextResponse.json(
        { error: 'Failed to parse AI response. Please try again.' },
        { status: 500 }
      )
    }
    console.log('[Angles API] Response parsed successfully')

    // Get existing angle versions to determine next version number
    const { data: existingVersions, error: versionsError } = await supabase
      .from('artifacts')
      .select('version_number')
      .eq('run_id', runId)
      .eq('artifact_type', 'angles')
      .order('version_number', { ascending: false })

    if (versionsError) {
      console.error('[Angles API] Failed to fetch existing versions:', versionsError)
    }

    const maxVersion = existingVersions?.[0]?.version_number || 0
    const newVersionNumber = maxVersion + 1

    // Check max 5 versions limit
    if (newVersionNumber > 5) {
      return NextResponse.json(
        { error: 'Maximum 5 angle versions reached. Delete an old version to generate more.' },
        { status: 400 }
      )
    }

    console.log('[Angles API] Creating version', newVersionNumber)

    // Mark all existing versions as not active
    if (maxVersion > 0) {
      const { error: deactivateError } = await supabase
        .from('artifacts')
        .update({ is_active: false, superseded_at: new Date().toISOString() })
        .eq('run_id', runId)
        .eq('artifact_type', 'angles')

      if (deactivateError) {
        console.error('[Angles API] Failed to deactivate old versions:', deactivateError)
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
        artifact_type: 'angles',
        content: parsed,
        version_number: newVersionNumber,
        is_active: true
      })

    if (insertError) {
      console.error('[Angles API] Failed to insert artifact:', insertError)
      return NextResponse.json(
        { error: 'Failed to save angles. Please try again.' },
        { status: 500 }
      )
    }

    console.log('[Angles API] Artifact saved successfully as version', newVersionNumber)

    return NextResponse.json({
      success: true,
      data: parsed,
      version: newVersionNumber
    })
  } catch (error) {
    console.error('Angles generation error:', error)
    return NextResponse.json(
      { error: 'Platform is facing technical issues. Please try again later.' },
      { status: 500 }
    )
  }
}
