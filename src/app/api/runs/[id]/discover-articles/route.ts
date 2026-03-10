export const maxDuration = 120

import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { callOpenRouter, parseAIResponse, SEARCH_SYSTEM_PROMPT } from '@/lib/ai'

const GROK_MODEL = 'x-ai/grok-4.1-fast:online'

/**
 * POST /api/runs/[id]/discover-articles
 *
 * Discovers related articles for a News Roundup by:
 * 1. Extracting topic from the seed article
 * 2. Searching the web via Grok for related articles
 * 3. Inserting discovered articles into news table
 * 4. Linking them via run_articles join table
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

    // Fetch seed article
    const { data: seedArticle } = await supabase
      .from('news')
      .select('title, summary, original_url, category')
      .eq('id', run.news_id)
      .single()

    if (!seedArticle) {
      return NextResponse.json({ error: 'Seed article not found' }, { status: 404 })
    }

    // Step 1: Extract topic from seed article
    const topicResponse = await callOpenRouter(
      'You are a topic extractor. Given a news article title and summary, extract the core topic in 3-8 words. Return ONLY the topic text, no quotes or explanation.',
      `Title: ${seedArticle.title}\nSummary: ${(seedArticle.summary || '').slice(0, 500)}`,
      { maxTokens: 50, temperature: 0.1 }
    )
    const topic = topicResponse.trim().replace(/^["']|["']$/g, '')
    console.log(`[DiscoverArticles] Extracted topic: "${topic}" from seed: "${seedArticle.title}"`)

    // Step 2: Search web for related articles via Grok
    const searchResponse = await callOpenRouter(
      SEARCH_SYSTEM_PROMPT,
      `Find trending news articles about: ${topic}`,
      { model: GROK_MODEL, temperature: 0.3, maxTokens: 4096 }
    )

    const searchResults = parseAIResponse(searchResponse)
    if (!searchResults || !Array.isArray(searchResults)) {
      console.warn('[DiscoverArticles] Grok returned no valid results')
      return NextResponse.json({
        topic,
        articles: [],
        status: 'no_results',
        message: 'No related articles found. Your roundup will be based on the seed article only.',
      })
    }

    // Filter and clean results, deduplicate against seed article URL
    const seedUrl = seedArticle.original_url || ''
    const cleaned = searchResults
      .filter((r: Record<string, unknown>) => r.title && r.url && r.url !== seedUrl)
      .slice(0, 7) // Cap at 7 additional articles
      .map((r: Record<string, unknown>) => ({
        title: r.title as string,
        summary: (r.executive_summary || r.summary || '') as string,
        url: r.url as string,
        source_name: (r.source_name || 'Unknown') as string,
        published_date: (r.published_date || new Date().toISOString().split('T')[0]) as string,
      }))

    if (cleaned.length === 0) {
      return NextResponse.json({
        topic,
        articles: [],
        status: 'no_results',
        message: 'No related articles found. Your roundup will be based on the seed article only.',
      })
    }

    // Step 3: Insert discovered articles into news table
    const serviceClient = await createServiceClient()
    const insertedArticles: Array<{ news_id: string; title: string; summary: string }> = []

    for (const article of cleaned) {
      // Check if article with same URL already exists
      const { data: existing } = await supabase
        .from('news')
        .select('news_id, title, summary')
        .eq('original_url', article.url)
        .limit(1)
        .maybeSingle()

      if (existing) {
        insertedArticles.push({
          news_id: existing.news_id,
          title: existing.title || article.title,
          summary: existing.summary || article.summary,
        })
        continue
      }

      // Insert new article
      const { data: newArticle, error: insertError } = await serviceClient
        .from('news')
        .insert({
          title: article.title,
          summary: article.summary,
          original_url: article.url,
          source_name: article.source_name,
          date: article.published_date,
          source_type: 'user_search',
          publisher_id: user.id,
          category: seedArticle.category || null,
        })
        .select('news_id, title, summary')
        .single()

      if (insertError) {
        console.warn(`[DiscoverArticles] Failed to insert article: ${article.title}`, insertError.message)
        continue
      }

      if (newArticle) {
        insertedArticles.push(newArticle)
      }
    }

    // Step 4: Insert into run_articles join table
    if (insertedArticles.length > 0) {
      const runArticleRows = insertedArticles.map((a, i) => ({
        run_id: runId,
        news_id: a.news_id,
        display_order: i + 1, // seed article is implicitly order 0
        relevance_reason: `Related to topic: ${topic}`,
      }))

      const { error: linkError } = await serviceClient
        .from('run_articles')
        .insert(runArticleRows)

      if (linkError) {
        console.error('[DiscoverArticles] Failed to link articles:', linkError)
      }
    }

    console.log(`[DiscoverArticles] Discovered ${insertedArticles.length} articles for topic "${topic}"`)

    return NextResponse.json({
      topic,
      articles: insertedArticles,
      status: 'complete',
    })
  } catch (error) {
    console.error('[DiscoverArticles] Error:', error)
    const message = error instanceof Error ? error.message : 'Article discovery failed'
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
