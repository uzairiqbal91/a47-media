import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import {
  callOpenRouter,
  parseAIResponse,
  sanitizeForPrompt,
  TOPIC_RESEARCH_SYSTEM_PROMPT,
  TOPIC_SYNTHESIS_PROMPT,
} from '@/lib/ai'

export const maxDuration = 120

const GROK_MODEL = 'x-ai/grok-4.1-fast:online'

/**
 * Create content from a topic: parallel web research + RAG, then synthesis.
 * POST /api/search/topic
 */
export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const body = await request.json()
    const rawTopic = body.topic

    if (!rawTopic || typeof rawTopic !== 'string') {
      return NextResponse.json({ error: 'Topic is required' }, { status: 400 })
    }

    // Sanitize topic input (length limit + injection defense)
    const topic = sanitizeForPrompt(rawTopic, 200)
    if (topic.length < 3) {
      return NextResponse.json({ error: 'Topic must be at least 3 characters' }, { status: 400 })
    }

    console.log('[Topic] Starting research for:', topic)

    // ── Step 1: Parallel web research + RAG brand knowledge ──
    const [webResearchResult, brandContext] = await Promise.all([
      // Grok web research
      callOpenRouter(
        TOPIC_RESEARCH_SYSTEM_PROMPT,
        `Research this topic thoroughly: ${topic}`,
        {
          model: GROK_MODEL,
          temperature: 0.3,
          maxTokens: 4096,
        }
      ),
      // RAG brand knowledge (never throws)
      Promise.resolve('') /* Brand RAG torn down — its index pooled a publisher's documents across every client. The Editorial Guideline refills this seam, per client. */,
    ])

    // Parse web research results
    const webSources = parseAIResponse(webResearchResult)
    if (!webSources || !Array.isArray(webSources) || webSources.length === 0) {
      console.warn('[Topic] No web sources found for:', topic)
      return NextResponse.json(
        { error: 'Limited information found about this topic. Try a more specific description.' },
        { status: 400 }
      )
    }

    console.log('[Topic] Web sources found:', webSources.length, '| Brand context:', brandContext ? 'yes' : 'no')

    // ── Step 2: Synthesize reference article ──
    const synthesisInput = `
Topic: ${topic}

## Web Research Results
${webSources.map((s: Record<string, unknown>, i: number) => `
### Source ${i + 1}: ${s.title || 'Untitled'}
- Source: ${s.source_name || 'Unknown'}
- URL: ${s.url || 'N/A'}
- Summary: ${s.summary || ''}
- Key facts: ${Array.isArray(s.key_facts) ? s.key_facts.join('; ') : 'N/A'}
`).join('\n')}

${brandContext ? `## Brand Knowledge\n${brandContext}` : '(No brand documents available)'}

Synthesize the above into a structured reference article about "${topic}".
`.trim()

    const synthesizedArticle = await callOpenRouter(
      TOPIC_SYNTHESIS_PROMPT,
      synthesisInput,
      {
        temperature: 0.4,
        maxTokens: 2048,
      }
    )

    if (!synthesizedArticle || synthesizedArticle.length < 100) {
      console.error('[Topic] Synthesis produced insufficient output:', synthesizedArticle?.length)
      return NextResponse.json(
        { error: 'Topic synthesis failed. Please try again.' },
        { status: 500 }
      )
    }

    console.log('[Topic] Synthesis complete:', synthesizedArticle.length, 'chars')

    // Extract title from markdown (first # heading)
    const titleMatch = synthesizedArticle.match(/^#\s+(.+)$/m)
    const articleTitle = titleMatch ? titleMatch[1].trim() : topic

    // Build summary from first paragraph after title
    const afterTitle = synthesizedArticle.replace(/^#\s+.+$/m, '').trim()
    const overviewMatch = afterTitle.match(/## Overview\s*\n([\s\S]*?)(?=\n##|\n$)/i)
    const summary = overviewMatch
      ? overviewMatch[1].trim().slice(0, 300)
      : afterTitle.slice(0, 300)

    // Build sources array from web research
    const sources = webSources
      .filter((s: Record<string, unknown>) => s.url && s.title)
      .slice(0, 5)
      .map((s: Record<string, unknown>) => ({
        url: s.url as string,
        title: s.title as string,
        source_name: (s.source_name as string) || 'Web',
      }))

    // ── Step 3: Insert into news table ──
    const serviceClient = await createServiceClient()
    const newsId = crypto.randomUUID()
    const safeId = Math.floor(Date.now() / 1000) + Math.floor(Math.random() * 1000)

    const { error: insertError } = await serviceClient
      .from('news')
      .insert({
        id: safeId,
        news_id: newsId,
        title: articleTitle,
        summary,
        deep_research_article: synthesizedArticle,
        category: 'Business', // Default — user can adjust downstream
        'Geo region': 'Global',
        sources,
        date: new Date().toISOString(),
        trending_velocity: 'medium',
        editor_approved: true,
        source_type: 'user_topic',
        publisher_id: user.id,
        search_keyword: topic,
      })

    if (insertError) {
      console.error('[Topic] Insert failed:', insertError)
      return NextResponse.json(
        { error: 'Failed to save synthesized article' },
        { status: 500 }
      )
    }

    console.log('[Topic] Article saved:', newsId)

    return NextResponse.json({
      success: true,
      article: {
        news_id: newsId,
        title: articleTitle,
        summary,
        category: 'Business',
        date: new Date().toISOString(),
        trending_velocity: 'medium',
        'Geo region': 'Global',
        source_type: 'user_topic',
        publisher_id: user.id,
        deep_research_article: synthesizedArticle,
        sources,
      },
    })
  } catch (error) {
    console.error('[Topic] Error:', error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Topic creation failed' },
      { status: 500 }
    )
  }
}
