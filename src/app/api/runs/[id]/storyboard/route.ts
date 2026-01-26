import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { callOpenRouterStream, parseAIResponse } from '@/lib/ai/openrouter'
import { SYSTEM_PROMPTS } from '@/lib/ai/system-prompts'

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
          lens_content,
          lenses!lens_versions_lens_id_fkey (
            name,
            description
          )
        ),
        format_specs!runs_format_spec_id_fkey (
          id,
          spec_name,
          spec_category,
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

    const userPrompt = `
Base Article:
Title: ${article.title}
Sources: ${JSON.stringify(article.sources)}
Published: ${new Date(article.date).toLocaleDateString()}

${article.deep_research_article}

---

Creator Lens (JSON):
${JSON.stringify({
  name: lensVersion.lenses.name,
  description: lensVersion.lenses.description,
  lens_content: lensVersion.lens_content
}, null, 2)}

---

Output Format:
Format: ${format.spec_name}
Category: ${format.spec_category}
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

    // Create streaming response
    const encoder = new TextEncoder()
    let fullResponse = ''

    const stream = new TransformStream({
      async start(controller) {
        try {
          const openRouterStream = await callOpenRouterStream(
            SYSTEM_PROMPTS.GENERATE_STORYBOARD,
            userPrompt,
            {
              onChunk: (chunk: string) => {
                fullResponse += chunk
                controller.enqueue(encoder.encode(`data: ${JSON.stringify({ chunk })}\n\n`))
              },
              onComplete: (fullText: string) => {
                try {
                  const parsed = parseAIResponse(fullText)

                  controller.enqueue(
                    encoder.encode(`data: ${JSON.stringify({
                      type: 'complete',
                      data: parsed
                    })}\n\n`)
                  )
                  controller.enqueue(encoder.encode('data: [DONE]\n\n'))
                  controller.close()
                } catch (parseError) {
                  console.error('Failed to parse AI response:', parseError)
                  controller.enqueue(
                    encoder.encode(`data: ${JSON.stringify({
                      type: 'error',
                      error: 'Failed to parse AI response. Please try again.'
                    })}\n\n`)
                  )
                  controller.close()
                }
              },
              onError: (error: Error) => {
                console.error('OpenRouter stream error:', error)
                controller.enqueue(
                  encoder.encode(`data: ${JSON.stringify({
                    type: 'error',
                    error: 'Platform is facing technical issues. Please try again later.'
                  })}\n\n`)
                )
                controller.close()
              }
            },
            {
              temperature: 0.7,
              maxTokens: 4096
            }
          )

          const reader = openRouterStream.getReader()
          while (true) {
            const { done } = await reader.read()
            if (done) break
          }
        } catch (error) {
          console.error('Stream initialization error:', error)
          controller.enqueue(
            encoder.encode(`data: ${JSON.stringify({
              type: 'error',
              error: 'Platform is facing technical issues. Please try again later.'
            })}\n\n`)
          )
          controller.close()
        }
      }
    })

    return new Response(stream.readable, {
      headers: {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive',
      },
    })
  } catch (error) {
    console.error('Storyboard generation error:', error)
    return NextResponse.json(
      { error: 'Platform is facing technical issues. Please try again later.' },
      { status: 500 }
    )
  }
}
