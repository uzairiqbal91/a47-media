import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { researchTopicToArticle } from '@/lib/ai/research-topic'

export const maxDuration = 120

/**
 * Create content from a topic: live web research (Grok :online) → synthesized reference article.
 * POST /api/search/topic
 *
 * The research + synthesis + persistence now live in `researchTopicToArticle` so the agent's
 * `research_topic` tool and this wizard route share one engine. This route is the thin auth +
 * HTTP wrapper; the response shape is unchanged for the wizard consumer.
 */
export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const body = await request.json()
    if (!body.topic || typeof body.topic !== 'string') {
      return NextResponse.json({ error: 'Topic is required' }, { status: 400 })
    }

    const serviceClient = await createServiceClient()
    const result = await researchTopicToArticle({
      topic: body.topic,
      userId: user.id,
      serviceClient,
    })

    if (!result.ok) {
      // `result.error` is already an operator-renderable message per reason (an outage says "try
      // again", a no-survivors says "couldn't verify sources"). Surface `reason` too so the wizard can
      // branch (e.g. offer a retry on `backend_unavailable`) without string-matching the message.
      return NextResponse.json(
        { error: result.error, reason: result.reason },
        { status: result.status },
      )
    }

    return NextResponse.json({
      success: true,
      article: {
        news_id: result.article.news_id,
        title: result.article.title,
        summary: result.article.summary,
        category: 'Business',
        date: new Date().toISOString(),
        trending_velocity: 'medium',
        'Geo region': 'Global',
        source_type: 'user_topic',
        publisher_id: user.id,
        deep_research_article: result.article.deep_research_article,
        sources: result.article.sources,
      },
    })
  } catch (error) {
    console.error('[Topic] Error:', error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Topic creation failed' },
      { status: 500 },
    )
  }
}
