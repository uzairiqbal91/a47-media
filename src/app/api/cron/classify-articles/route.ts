/**
 * Ongoing classification cron — classifies newly ingested editorial articles.
 * Triggered by Vercel Cron every 10 minutes (defined in vercel.json).
 * Processes up to 20 articles per run (sequential, ~5s each = 100s max < 120s maxDuration).
 *
 * Auth: Vercel sends Authorization: Bearer <CRON_SECRET> automatically.
 */

import { NextRequest, NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'
import { classifyArticleTopics } from '@/lib/ai/article-classifier'

export const maxDuration = 120

const BATCH_LIMIT = 20

export async function GET(request: NextRequest) {
  // Auth: verify Vercel Cron secret
  const cronSecret = process.env.CRON_SECRET
  const authHeader = request.headers.get('authorization')
  if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const serviceClient = await createServiceClient()

  // Fetch unclassified editorial articles (newest first)
  const { data: articles, error: fetchError } = await serviceClient
    .from('news')
    .select('news_id, title, summary')
    .eq('source_type', 'editorial')
    .is('topic_tags', null)
    .order('created_at', { ascending: false })
    .limit(BATCH_LIMIT)

  if (fetchError) {
    console.error('[classify-articles-cron] Fetch error:', fetchError.message)
    return NextResponse.json({ error: fetchError.message }, { status: 500 })
  }

  if (!articles || articles.length === 0) {
    return NextResponse.json({ classified: 0, errors: 0, message: 'No unclassified articles' })
  }

  let classified = 0
  let errors = 0

  for (const article of articles) {
    try {
      const tags = await classifyArticleTopics(article.title, article.summary)

      if (tags.length === 0) {
        console.warn(`[classify-articles-cron] Empty tags for ${article.news_id}`)
        errors++
        continue
      }

      const { error: updateError } = await serviceClient
        .from('news')
        .update({ topic_tags: tags })
        .eq('news_id', article.news_id)

      if (updateError) {
        console.error(`[classify-articles-cron] Update error for ${article.news_id}:`, updateError.message)
        errors++
        continue
      }

      classified++
    } catch (err) {
      console.error(`[classify-articles-cron] Error classifying ${article.news_id}:`, err instanceof Error ? err.message : 'Unknown error')
      errors++
    }
  }

  console.log(`[classify-articles-cron] Classified ${classified}, errors ${errors}`)

  return NextResponse.json({ classified, errors })
}
