import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { callOpenRouterStream, parseAIResponse } from '@/lib/ai/openrouter'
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

Please generate 3-5 distinct story angles for this article based on the creator lens and output format.
`.trim()

    // Create a TransformStream to handle the streaming response
    const encoder = new TextEncoder()
    let fullResponse = ''

    const stream = new TransformStream({
      async start(controller) {
        try {
          const openRouterStream = await callOpenRouterStream(
            SYSTEM_PROMPTS.GENERATE_ANGLES,
            userPrompt,
            {
              onChunk: (chunk: string) => {
                fullResponse += chunk
                // Send chunk to client
                controller.enqueue(encoder.encode(`data: ${JSON.stringify({ chunk })}\n\n`))
              },
              onComplete: (fullText: string) => {
                try {
                  // Parse the final JSON response
                  const parsed = parseAIResponse(fullText)

                  // Send the complete parsed data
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

          // Pipe the OpenRouter stream through our transform
          const reader = openRouterStream.getReader()

          while (true) {
            const { done, value } = await reader.read()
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
    console.error('Angles generation error:', error)
    return NextResponse.json(
      { error: 'Platform is facing technical issues. Please try again later.' },
      { status: 500 }
    )
  }
}
