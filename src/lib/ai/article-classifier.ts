import { styleTagsFromArticleTopics, suggestStyleSetTags } from '@/lib/brand/style-set-tags'

import { callOpenRouter, parseAIResponse } from './openrouter'
import { SMALL_JOB_MODEL } from './text-models'

const CLASSIFIER_SYSTEM_PROMPT = `You are a news article classifier. Given an article title and summary, return a JSON array of 5-10 lowercase topic tags.

Include TWO types of tags:
1. **Interest category tags** — use these exact labels when they apply: "politics", "business", "technology", "science", "health", "sports", "arts & culture", "world", "climate & environment", "opinion", "lifestyle", "education", "real estate", "food & dining", "travel", "fashion", "automotive", "cryptocurrency"
2. **Open vocabulary tags** — countries, regions, specific subtopics, industries, organizations, or notable entities mentioned (e.g., "malaysia", "electric vehicles", "opec", "artificial intelligence", "middle east")

Rules:
- ALL tags must be lowercase
- Return ONLY a valid JSON array of strings, nothing else
- Include 5-10 tags total
- Be specific: prefer "malaysia" over "asia", prefer "electric vehicles" over "cars"
- Include at least one interest category tag when applicable`

/**
 * Classifies a news article into topic tags using the small-job model (see `text-models.ts`).
 * Returns both preset interest labels and open-vocabulary tags.
 * Returns empty array on any error (silent degradation).
 * Single retry (maxRetries: 1) to preserve timeout budget.
 */
export async function classifyArticleTopics(
  title: string,
  summary: string | null,
  /** ENG-1656 — the desk this call is recorded against, when it serves one. */
  workspaceId: string | null = null,
): Promise<string[]> {
  try {
    const content = summary
      ? `Title: ${title}\nSummary: ${summary}`
      : `Title: ${title}`

    const response = await callOpenRouter(
      CLASSIFIER_SYSTEM_PROMPT,
      content,
      {
        // ENG-571 — 1.23x faster, 0.36x the cost, 100% valid tag arrays (n=25).
        model: SMALL_JOB_MODEL,
        temperature: 0,
        maxTokens: 500,
        timeout: 10_000,
        maxRetries: 1,
        tag: 'classify.article-topics',
        workspaceId,
      }
    )

    const parsed = parseAIResponse(response)

    // Validate: must be an array of strings
    if (!Array.isArray(parsed)) {
      console.error('[ArticleClassifier] Response is not an array:', typeof parsed)
      return []
    }

    // Filter to strings only, normalize to lowercase
    const tags = parsed
      .filter((item: unknown): item is string => typeof item === 'string')
      .map((tag: string) => tag.toLowerCase().trim())
      .filter((tag: string) => tag.length > 0)

    return tags
  } catch (err) {
    console.error('[ArticleClassifier] Failed:', err instanceof Error ? err.message : 'Unknown error')
    return []
  }
}

/**
 * ENG-1547 — a client's own copy or idea has no `topic_tags` yet. Classify it, then map the
 * labels onto the style-set list. Keyword cues are the fallback when the model returns nothing
 * that maps. Returns [] on a model failure (the caller then uses the brand's default set).
 */
export async function classifyStoryStyleTags(title: string, summary: string | null, workspaceId: string | null = null): Promise<string[]> {
  const topics = await classifyArticleTopics(title, summary, workspaceId)
  const mapped = styleTagsFromArticleTopics(topics)
  if (mapped.length > 0) return mapped
  return suggestStyleSetTags({ name: title, notes: [summary, ...topics].filter((part) => part && part.length > 0).join(' ') })
}
