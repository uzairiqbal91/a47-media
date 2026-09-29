/**
 * Article selection for automation runs.
 * Uses AI-powered semantic scoring to pick the most relevant article
 * based on the user's topic description and House Lens.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import type { SelectionCriteria, NewsArticle } from '@/types/database'
import { callOpenRouter, parseAIResponse } from '@/lib/ai'
import { lensPromptWithoutConstraints, NO_LENS_SENTINEL } from '@/lib/lens/writer-constraints'
import { articleHasSources } from '@/lib/content/sources'
import { ARTICLE_POOL_SOURCE_FILTER, isArticlePoolRow } from '@/lib/content/article-pool'

const VELOCITY_RANK: Record<string, number> = {
  high: 3,
  medium: 2,
  low: 1,
}

/**
 * Select the best article matching the automation's selection criteria.
 * Returns null if no articles match.
 */
export async function selectArticle(
  criteria: SelectionCriteria,
  publisherId: string,
  client: SupabaseClient,
  lensMarkdown?: string
): Promise<NewsArticle | null> {
  let query = client
    .from('news')
    .select('*')
    // Privacy filter: editorial articles visible to all, user_search only to owner
    .or(`source_type.eq.editorial,publisher_id.eq.${publisherId}`)
    // ENG-893 — its own group, in the query: an own-copy row never takes a slot in the window.
    .or(ARTICLE_POOL_SOURCE_FILTER)
    .eq('editor_approved', true)

  // Filter by categories
  if (criteria.categories && criteria.categories.length > 0) {
    query = query.in('category', criteria.categories)
  }

  // Filter by recency
  if (criteria.recency_hours) {
    const cutoff = new Date(Date.now() - criteria.recency_hours * 3600 * 1000)
    query = query.gte('date', cutoff.toISOString())
  }

  // Filter by minimum trending velocity
  if (criteria.min_trending_velocity) {
    const minRank = VELOCITY_RANK[criteria.min_trending_velocity] || 1
    const allowed = Object.entries(VELOCITY_RANK)
      .filter(([, rank]) => rank >= minRank)
      .map(([velocity]) => velocity)
    query = query.in('trending_velocity', allowed)
  }

  // Order by date descending (most recent first), limit to candidates
  query = query.order('date', { ascending: false }).limit(20)

  const { data: articles, error } = await query

  if (error) {
    console.error('[ArticleSelector] Query failed:', error)
    throw new Error(`Article selection query failed: ${error.message}`)
  }

  if (!articles || articles.length === 0) {
    return null
  }

  // ENG-298 R2 — sourced-only pool, applied before any scoring. Belt-and-braces: the
  // `editor_approved = true` filter above matches zero editorial rows today, so nothing unsourced
  // reaches here in practice — but that is a TRUST PROXY, not a source check. If the proxy ever
  // loosens (an editor approving a feed row, a filter relaxed for volume) this lane would start
  // auto-selecting unsourced articles with nobody in the loop, which is the exact shape of the
  // failure ENG-298 exists to close. The real test lives here, not in the proxy.
  const typedArticles = (articles as NewsArticle[]).filter(
    (a) => articleHasSources(a.sources) && isArticlePoolRow(a as { source_type?: string | null }),
  )
  if (typedArticles.length === 0) {
    return null
  }

  // Resolve topic: prefer topic_description, fall back to keywords join
  const topic = criteria.topic_description
    || (criteria.keywords?.length ? criteria.keywords.join(', ') : null)

  // No topic: return most recent (existing behavior)
  if (!topic) return typedArticles[0]

  // AI scoring (returns null on failure — fall back to most recent)
  const scored = await scoreArticlesByRelevance(typedArticles, topic, lensMarkdown || '')
  return scored ?? typedArticles[0]
}

/**
 * Use AI to score candidate articles against a topic description and House Lens.
 * Returns the highest-scoring article above the threshold, or null.
 */
async function scoreArticlesByRelevance(
  articles: NewsArticle[],
  topicDescription: string,
  lensMarkdown: string
): Promise<NewsArticle | null> {
  const systemPrompt = `You are an editorial relevance scorer. Given candidate news articles, a publisher's topic description, and their brand voice profile, score each article 0-10 for relevance to the topic.

Consider:
- Direct topical match (highest weight)
- Thematic relevance (related issues, consequences, context)
- Audience alignment from the brand voice profile
- Timeliness and newsworthiness

Respond with ONLY a JSON object:
{"scores": [{"index": 0, "score": 8, "reason": "brief justification"}, ...]}`

  const articleSummaries = articles.map((a, i) => ({
    index: i,
    title: a.title || '(Untitled)',
    summary: (a as any).summary || (a as any).deep_research_article?.slice(0, 200) || '(No summary)',
  }))

  const userPrompt = `## Topic Description
<topic>${topicDescription}</topic>

## Publisher Brand Voice
${lensPromptWithoutConstraints(lensMarkdown || NO_LENS_SENTINEL)}

## Candidate Articles
${JSON.stringify(articleSummaries, null, 2)}

Score each article 0-10 for relevance to the topic description above.`

  try {
    const response = await callOpenRouter(systemPrompt, userPrompt, {
      temperature: 0.3,
      maxTokens: 2048,
      responseFormat: { type: 'json_object' },
      tag: 'automation.article-select',
    })

    const parsed = parseAIResponse(response)
    if (!parsed) return null
    const scores: Array<{ index: number; score: number; reason: string }> = parsed.scores || []

    // Find highest scoring article above threshold
    const THRESHOLD = 5
    const valid = scores
      .filter(s => typeof s.index === 'number' && s.index >= 0 && s.index < articles.length)
      .filter(s => typeof s.score === 'number' && s.score >= THRESHOLD)
      .sort((a, b) => b.score - a.score)

    if (valid.length === 0) return null

    const best = valid[0]

    return articles[best.index]
  } catch (err) {
    console.warn('[ArticleSelector] AI scoring parse/call failed:', err)
    return null
  }
}
