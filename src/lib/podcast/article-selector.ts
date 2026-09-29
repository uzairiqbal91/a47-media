/**
 * Article selection for free-topic podcast episodes.
 * Two-step process:
 * 1. fetchCandidateArticles — broad fetch of recent articles (no category filter)
 * 2. selectArticlesByTopic — AI picks the most relevant ones for the user's topic
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import type { NewsArticle } from '@/types/database'
import { callOpenRouter, parseAIResponse } from '@/lib/ai'
import { ARTICLE_SELECTION_PROMPT } from '@/lib/ai/audio-prompts'
import { articleHasSources } from '@/lib/content/sources'
import { ARTICLE_POOL_SOURCE_FILTER, isArticlePoolRow } from '@/lib/content/article-pool'

const DEFAULT_CANDIDATE_LIMIT = 50
const DEFAULT_RECENCY_DAYS = 7
const MIN_ARTICLES = 3

/**
 * Fetch a broad pool of recent articles (no category filter).
 * Privacy-filtered: editorial articles visible to all, user_search only to owner.
 * Source-filtered (ENG-298 R2): an article with no sources never enters the candidate pool.
 */
export async function fetchCandidateArticles(
  publisherId: string,
  client: SupabaseClient,
  options?: { limit?: number; recencyDays?: number }
): Promise<NewsArticle[]> {
  const limit = options?.limit ?? DEFAULT_CANDIDATE_LIMIT
  const recencyDays = options?.recencyDays ?? DEFAULT_RECENCY_DAYS
  const cutoff = new Date(Date.now() - recencyDays * 24 * 3600 * 1000)

  const { data: articles, error } = await client
    .from('news')
    .select('*')
    .or(`source_type.eq.editorial,publisher_id.eq.${publisherId}`)
    // ENG-893 — its own group, in the query: an own-copy row never takes a slot in the window.
    .or(ARTICLE_POOL_SOURCE_FILTER)
    .gte('date', cutoff.toISOString())
    .order('date', { ascending: false })
    .limit(limit)

  if (error) {
    console.error('[PodcastArticleSelector] Candidate fetch failed:', error)
    throw new Error(`Candidate article fetch failed: ${error.message}`)
  }

  // ENG-298 R2 — sourced-only pool, filtered in app code AFTER the fetch (KTD1: no jsonb predicate
  // expresses it). Before ranking, not after: the AI selector only ever sees articles that could
  // legitimately back an episode, so an unsourced one cannot be picked and then quietly published.
  // A pool that falls under MIN_ARTICLES here takes the existing not-enough-articles path.
  return ((articles || []) as NewsArticle[]).filter(
    (a) => articleHasSources(a.sources) && isArticlePoolRow(a as { source_type?: string | null }),
  )
}

/**
 * Use AI to select the most relevant articles for a given topic.
 * Sends article titles + truncated summaries to Claude.
 * Validates returned IDs against the candidate pool.
 * Returns empty array if fewer than MIN_ARTICLES are relevant.
 */
export async function selectArticlesByTopic(
  topic: string,
  candidates: NewsArticle[]
): Promise<NewsArticle[]> {
  if (candidates.length < MIN_ARTICLES) {
    return []
  }

  // Build candidate list for the prompt (title + first 200 chars of summary)
  const candidateList = candidates.map((a) =>
    `- [${a.news_id}] ${a.title || '(Untitled)'} (${a.date || 'no date'}) — ${(a.summary || a.deep_research_article || '').slice(0, 200)}`
  ).join('\n')

  const userPrompt = `## Topic: ${topic}

## Available Articles (${candidates.length})
${candidateList}`

  try {
    const response = await callOpenRouter(ARTICLE_SELECTION_PROMPT, userPrompt, {
      temperature: 0.3,
      maxTokens: 2048,
      responseFormat: { type: 'json_object' },
      tag: 'podcast.article-select',
    })

    const parsed = parseAIResponse(response)
    if (!parsed || !Array.isArray(parsed.selected)) {
      console.warn('[PodcastArticleSelector] AI returned invalid response shape')
      return []
    }

    // Build a set of valid candidate news_ids for fast lookup
    const candidateIdSet = new Set(candidates.map(a => a.news_id))

    // Validate each returned ID exists in the candidate pool
    const validIds: string[] = []
    for (const item of parsed.selected) {
      if (item.news_id && candidateIdSet.has(item.news_id)) {
        validIds.push(item.news_id)
      } else {
        console.warn(`[PodcastArticleSelector] AI returned invalid news_id: ${item.news_id}`)
      }
    }

    if (validIds.length < MIN_ARTICLES) {
      return []
    }

    // Map IDs back to full article objects, preserving AI's selection order
    const candidateMap = new Map(candidates.map(a => [a.news_id, a]))
    const selected = validIds.map(id => candidateMap.get(id)!).filter(Boolean)

    return selected
  } catch (err) {
    console.error('[PodcastArticleSelector] AI selection failed:', err)
    return []
  }
}
