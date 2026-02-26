/**
 * Article selection for podcast roundup episodes.
 * Selects multiple recent articles from a given category.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import type { NewsArticle } from '@/types/database'

const DEFAULT_MAX_ARTICLES = 10
const DEFAULT_RECENCY_DAYS = 7
const MIN_ARTICLES = 3

/**
 * Select top recent articles for a podcast roundup from a given category.
 * Uses ILIKE fuzzy matching for category (AI-categorized text can vary).
 * Returns empty array if fewer than MIN_ARTICLES found.
 */
export async function selectArticlesForRoundup(
  category: string,
  publisherId: string,
  client: SupabaseClient,
  options?: { maxArticles?: number; recencyDays?: number }
): Promise<NewsArticle[]> {
  const maxArticles = options?.maxArticles ?? DEFAULT_MAX_ARTICLES
  const recencyDays = options?.recencyDays ?? DEFAULT_RECENCY_DAYS

  const cutoff = new Date(Date.now() - recencyDays * 24 * 3600 * 1000)

  const { data: articles, error } = await client
    .from('news')
    .select('*')
    // Privacy filter: editorial visible to all, user_search only to owner
    .or(`source_type.eq.editorial,publisher_id.eq.${publisherId}`)
    .ilike('category', `%${category}%`)
    .gte('date', cutoff.toISOString())
    .order('date', { ascending: false })
    .limit(maxArticles)

  if (error) {
    console.error('[PodcastArticleSelector] Query failed:', error)
    throw new Error(`Article selection query failed: ${error.message}`)
  }

  if (!articles || articles.length < MIN_ARTICLES) {
    return []
  }

  return articles as NewsArticle[]
}
