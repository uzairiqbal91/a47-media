import { callOpenRouter, PERPLEXITY_SONAR_MODEL } from './openrouter'

const SEARCH_SYSTEM_PROMPT = `You are a visual research assistant for AI video generation. Given a topic, describe its key visual elements, typical appearance, colors, movements, environments, and distinctive features. Focus on what it LOOKS like, not history or facts. Be concise (3-5 sentences).`

/**
 * Search the web for visual context about a topic using Perplexity Sonar.
 * Returns a concise visual description, or null on error (silent degradation).
 * Single attempt (no retries) to preserve timeout budget.
 */
export async function searchTopicContext(prompt: string): Promise<string | null> {
  try {
    const result = await callOpenRouter(
      SEARCH_SYSTEM_PROMPT,
      `Describe the visual appearance of: ${prompt.trim()}`,
      {
        model: PERPLEXITY_SONAR_MODEL,
        temperature: 0.2,
        maxTokens: 400,
        timeout: 12_000,
        maxRetries: 1,
        tag: 'search.visual-context',
      }
    )
    const trimmed = result.trim()
    return trimmed.length > 0 ? trimmed : null
  } catch (err) {
    console.error('[SearchTopicContext] Web search failed, continuing without context:', err instanceof Error ? err.message : 'Unknown error')
    return null
  }
}
