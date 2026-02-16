/**
 * Article selection for automation runs.
 * Picks the best matching article based on user-defined criteria.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import type { SelectionCriteria, NewsArticle } from '@/types/database'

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
  client: SupabaseClient
): Promise<NewsArticle | null> {
  let query = client
    .from('news')
    .select('*')
    // Privacy filter: editorial articles visible to all, user_search only to owner
    .or(`source_type.eq.editorial,publisher_id.eq.${publisherId}`)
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

  // If keywords specified, score and re-rank by keyword relevance
  if (criteria.keywords && criteria.keywords.length > 0) {
    const scored = articles.map((article) => {
      const titleLower = (article.title || '').toLowerCase()
      const summaryLower = (article.summary || '').toLowerCase()
      let score = 0
      for (const keyword of criteria.keywords!) {
        const kw = keyword.toLowerCase()
        if (titleLower.includes(kw)) score += 3 // Title match is worth more
        if (summaryLower.includes(kw)) score += 1
      }
      // Boost by trending velocity
      score += VELOCITY_RANK[article.trending_velocity] || 0
      return { article, score }
    })

    scored.sort((a, b) => b.score - a.score)

    // Only return if at least one keyword matched
    const topScore = scored[0].score
    const velocityBonus = VELOCITY_RANK[scored[0].article.trending_velocity] || 0
    if (topScore <= velocityBonus) {
      // Score is only from velocity, no keyword matches
      return null
    }

    return scored[0].article as NewsArticle
  }

  // No keywords: return most recent article (already sorted by date)
  return articles[0] as NewsArticle
}
