export const maxDuration = 120

import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { callOpenRouter, parseAIResponse, SEARCH_SYSTEM_PROMPT, GROK_SEARCH_MODEL } from '@/lib/ai'

const GROK_MODEL = GROK_SEARCH_MODEL

/**
 * POST /api/runs/[id]/discover-articles
 *
 * Discovers related articles for a News Roundup by:
 * 1. Searching the web via Grok for related articles (topic extracted inline)
 * 2. Inserting discovered articles into news table
 * 3. Linking them via run_articles join table
 *
 * Idempotent: returns cached results if run_articles already exist.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: runId } = await params

    // Auth check
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // Fetch run with ownership check
    const { data: run, error: runError } = await supabase
      .from('runs')
      .select('id, publisher_id, news_id')
      .eq('id', runId)
      .single()

    if (runError || !run || run.publisher_id !== user.id) {
      return NextResponse.json({ error: 'Run not found or unauthorized' }, { status: 404 })
    }

    if (!run.news_id) {
      return NextResponse.json({ error: 'No seed article selected' }, { status: 400 })
    }

    // Idempotency check: if run_articles already exist, return cached results
    const { data: existingRunArticles } = await supabase
      .from('run_articles')
      .select('news_id')
      .eq('run_id', runId)

    if (existingRunArticles && existingRunArticles.length > 0) {
      const existingNewsIds = existingRunArticles.map(ra => ra.news_id)
      const { data: cachedArticles } = await supabase
        .from('news')
        .select('news_id, title, summary')
        .in('news_id', existingNewsIds)

      return NextResponse.json({
        topic: '(cached)',
        articles: cachedArticles || [],
        status: 'complete',
      })
    }

    // Fetch seed article with privacy filter
    const { data: seedArticle } = await supabase
      .from('news')
      .select('title, summary, original_url, category')
      .eq('id', run.news_id)
      .or(`source_type.eq.editorial,publisher_id.eq.${user.id}`)
      .single()

    if (!seedArticle) {
      return NextResponse.json({ error: 'Seed article not found' }, { status: 404 })
    }

    // Search web for related articles via Grok (topic extraction folded into search prompt)
    const seedSummary = (seedArticle.summary || '').slice(0, 500)
    const searchResponse = await callOpenRouter(
      SEARCH_SYSTEM_PROMPT,
      `Find trending news articles related to: ${seedArticle.title}\n\nContext: ${seedSummary}`,
      { model: GROK_MODEL, temperature: 0.3, maxTokens: 4096 }
    )

    const searchResults = parseAIResponse(searchResponse)
    if (!searchResults || !Array.isArray(searchResults)) {
      console.warn('[DiscoverArticles] Grok returned no valid results')
      return NextResponse.json({
        topic: seedArticle.title,
        articles: [],
        status: 'no_results',
        message: 'No related articles found. Your roundup will be based on the seed article only.',
      })
    }

    // Filter and clean results, deduplicate against seed article URL
    const seedUrl = seedArticle.original_url || ''
    const cleaned = searchResults
      .filter((r: Record<string, unknown>) => r.title && r.url && r.url !== seedUrl)
      .slice(0, 7)
      .map((r: Record<string, unknown>) => ({
        title: r.title as string,
        summary: (r.executive_summary || r.summary || '') as string,
        url: r.url as string,
        source_name: (r.source_name || 'Unknown') as string,
        published_date: (r.published_date || null) as string | null,
      }))

    if (cleaned.length === 0) {
      return NextResponse.json({
        topic: seedArticle.title,
        articles: [],
        status: 'no_results',
        message: 'No related articles found. Your roundup will be based on the seed article only.',
      })
    }

    // Batch dedup: check all URLs at once instead of N+1 sequential queries
    const allUrls = cleaned.map(a => a.url)
    const { data: existingNews } = await supabase
      .from('news')
      .select('news_id, title, summary, original_url')
      .in('original_url', allUrls)

    const existingByUrl = new Map(
      (existingNews || []).map(n => [n.original_url, n])
    )

    const insertedArticles: Array<{ news_id: string; title: string; summary: string }> = []
    const toInsert: Array<Record<string, unknown>> = []

    for (const article of cleaned) {
      const existing = existingByUrl.get(article.url)
      if (existing) {
        insertedArticles.push({
          news_id: existing.news_id,
          title: existing.title || article.title,
          summary: existing.summary || article.summary,
        })
      } else {
        toInsert.push({
          title: article.title,
          summary: article.summary,
          original_url: article.url,
          source_name: article.source_name,
          date: article.published_date || null,
          source_type: 'user_search',
          publisher_id: user.id,
          category: seedArticle.category || null,
        })
      }
    }

    // Batch insert new articles (service client needed for news table writes)
    if (toInsert.length > 0) {
      const serviceClient = await createServiceClient()
      const { data: newArticles, error: insertError } = await serviceClient
        .from('news')
        .insert(toInsert)
        .select('news_id, title, summary')

      if (insertError) {
        console.warn('[DiscoverArticles] Batch insert failed:', insertError.message)
      } else if (newArticles) {
        insertedArticles.push(...newArticles)
      }
    }

    // Insert into run_articles using user client (RLS enforced)
    if (insertedArticles.length > 0) {
      const runArticleRows = insertedArticles.map((a, i) => ({
        run_id: runId,
        news_id: a.news_id,
        display_order: i + 1,
        relevance_reason: `Related to: ${seedArticle.title}`,
      }))

      const { error: linkError } = await supabase
        .from('run_articles')
        .insert(runArticleRows)

      if (linkError) {
        console.error('[DiscoverArticles] Failed to link articles:', linkError)
      }
    }

    console.log(`[DiscoverArticles] Discovered ${insertedArticles.length} articles for "${seedArticle.title}"`)

    return NextResponse.json({
      topic: seedArticle.title,
      articles: insertedArticles,
      status: 'complete',
    })
  } catch (error) {
    console.error('[DiscoverArticles] Error:', error)
    return NextResponse.json({ error: 'Article discovery failed' }, { status: 500 })
  }
}
