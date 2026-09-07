import { callOpenRouter } from './openrouter'
import { SMALL_JOB_MODEL } from './text-models'

const CLASSIFIER_SYSTEM_PROMPT = `You decide whether a video prompt references a specific real-world topic that would benefit from web research for visual details.

Answer YES if the prompt mentions: a specific game, sport, brand, event, person, place, cultural reference, movie, TV show, historical event, technology product, or any other identifiable subject where knowing specific visual details would improve the video prompt.

Answer NO if the prompt is generic/abstract: sunsets, animals doing simple things, abstract motion, general nature scenes, generic people walking, etc.

Respond with only YES or NO. Nothing else.`

/**
 * Lightweight classifier to decide if a prompt needs web search context.
 * Uses the small-job model for speed (<1s; see `text-models.ts`). Returns false on any error (silent degradation).
 * Single attempt (no retries) to preserve timeout budget.
 */
export async function needsWebSearch(prompt: string): Promise<boolean> {
  try {
    const response = await callOpenRouter(
      CLASSIFIER_SYSTEM_PROMPT,
      prompt.trim(),
      {
        // ENG-571 — 1.09x faster, 0.26x the cost, 100% well-formed, agrees 80% (n=25).
        //
        // ⚠ `maxTokens: 5` is the shape that has disqualified reasoning models all over this repo
        // (see the `cap-kills-reasoning` note: at this budget two candidates scored 21% and 6%
        // well-formed, which read as incompetence and was really the cap). Two things make it safe
        // here, and neither is luck:
        //
        //   1. This model does no silent thinking. Measured on the same 25 real prompts: 1 output
        //      token, 0 reasoning tokens, 25 of 25 well-formed. The provider reports
        //      `finish_reason: 'length'` because the budget stops it after the complete word, which
        //      is benign when the entire valid answer IS one token.
        //   2. `reasoning: {effort:'none'}` is NOT available as a guard — this provider REFUSES it
        //      (the bake-off's reasoning-off arm returned 0 of 25 usable). So the measurement is the
        //      only assurance there is, which is why it is quoted here rather than assumed.
        //
        // If this model is ever swapped, re-measure well-formedness before trusting the cap. The
        // failure is silent: an empty answer degrades to `false`, i.e. no web research, no error.
        model: SMALL_JOB_MODEL,
        temperature: 0,
        maxTokens: 5,
        timeout: 5_000,
        maxRetries: 1,
        tag: 'classify.needs-search',
      }
    )
    return response.trim().toUpperCase().startsWith('YES')
  } catch (err) {
    console.error('[TopicClassifier] Failed, skipping web search:', err instanceof Error ? err.message : 'Unknown error')
    return false
  }
}
