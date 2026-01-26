import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { callOpenRouter, parseAIResponse } from '@/lib/ai/openrouter'
import { SYSTEM_PROMPTS } from '@/lib/ai/system-prompts'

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
    console.log('[Angles API] POST request received for runId:', runId)

    const supabase = await createClient()
    console.log('[Angles API] Supabase client created')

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
          markdown_content,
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

    // Build user prompt with all context
    const article = run.news
    const lensVersion = run.lens_versions
    const format = run.format_specs

    const userPrompt = `
Base Article:
Title: ${article.title}
Sources: ${JSON.stringify(article.sources)}
Published: ${new Date(article.date).toLocaleDateString()}

Full Article Content:
${article.deep_research_article}

---

Creator Lens Document (Full Markdown):
${lensVersion.markdown_content}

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
      SYSTEM_PROMPTS.GENERATE_ANGLES,
      userPrompt,
      {
        temperature: 0.7,
        maxTokens: 8192
      }
    )

    console.log('[Angles API] OpenRouter API response received')

    // Parse the AI response
    const parsed = parseAIResponse(aiResponse)
    console.log('[Angles API] Response parsed successfully')

    // Save to artifacts table
    const { error: artifactError } = await supabase
      .from('artifacts')
      .insert({
        run_id: runId,
        artifact_type: 'angles',
        content: parsed
      })

    if (artifactError) {
      console.error('[Angles API] Failed to save artifact:', artifactError)
      return NextResponse.json(
        { error: 'Failed to save angles. Please try again.' },
        { status: 500 }
      )
    }

    console.log('[Angles API] Artifact saved successfully')

    return NextResponse.json({
      success: true,
      data: parsed
    })
  } catch (error) {
    console.error('Angles generation error:', error)
    return NextResponse.json(
      { error: 'Platform is facing technical issues. Please try again later.' },
      { status: 500 }
    )
  }
}
