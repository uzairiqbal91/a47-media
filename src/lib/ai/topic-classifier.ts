import { callOpenRouter, HAIKU_MODEL } from './openrouter'

const CLASSIFIER_SYSTEM_PROMPT = `You decide whether a video prompt references a specific real-world topic that would benefit from web research for visual details.

Answer YES if the prompt mentions: a specific game, sport, brand, event, person, place, cultural reference, movie, TV show, historical event, technology product, or any other identifiable subject where knowing specific visual details would improve the video prompt.

Answer NO if the prompt is generic/abstract: sunsets, animals doing simple things, abstract motion, general nature scenes, generic people walking, etc.

Respond with only YES or NO. Nothing else.`

/**
 * Lightweight classifier to decide if a prompt needs web search context.
 * Uses Haiku for speed (<1s). Returns false on any error (silent degradation).
 * Single attempt (no retries) to preserve timeout budget.
 */
export async function needsWebSearch(prompt: string): Promise<boolean> {
  try {
    const response = await callOpenRouter(
      CLASSIFIER_SYSTEM_PROMPT,
      prompt.trim(),
      {
        model: HAIKU_MODEL,
        temperature: 0,
        maxTokens: 5,
        timeout: 5_000,
        maxRetries: 1,
      }
    )
    return response.trim().toUpperCase().startsWith('YES')
  } catch (err) {
    console.error('[TopicClassifier] Failed, skipping web search:', err instanceof Error ? err.message : 'Unknown error')
    return false
  }
}
