import { callOpenRouter } from '@/lib/ai/openrouter'
import { PROMPT_ENHANCER_MODEL } from '@/lib/ai/text-models'

/** Condense a video prompt if it exceeds maxChars, using an AI call */
export async function condensePromptIfNeeded(text: string, maxChars = 1500): Promise<string> {
  const trimmed = text.trim()
  if (trimmed.length <= maxChars) return trimmed

  const condensed = await callOpenRouter(
    `You are a prompt editor. Condense the following video generation prompt to under ${maxChars} characters while preserving all key details. Return ONLY the condensed prompt, nothing else.`,
    trimmed,
    { temperature: 0.3, maxTokens: 500, timeout: 15_000, tag: 'utility.condense-prompt', model: PROMPT_ENHANCER_MODEL }
  )
  return condensed.trim()
}

/**
 * ENG-2435 (Andre, 27 Nov: "AI rewrites it shorter") — an image or video prompt over a model's limit, rewritten by the
 * small-job model to fit under `maxChars` with its key details kept, never cut. Two tries, the second asked tighter;
 * null when neither fits or the call fails, so the caller can say so instead of sending a cut prompt.
 */
export async function shortenPrompt(
  text: string,
  maxChars: number,
  deps: { call?: typeof callOpenRouter } = {},
): Promise<string | null> {
  const trimmed = text.trim()
  if (trimmed.length <= maxChars) return trimmed
  const call = deps.call ?? callOpenRouter
  for (const target of [Math.floor(maxChars * 0.85), Math.floor(maxChars * 0.65)]) {
    try {
      const shortened = (await call(
        `You are a prompt editor. Rewrite the following image or video generation prompt in under ${target} characters. Keep every concrete detail that changes the picture: the subject, the product, the setting, the action, the camera, the light, and any "change from the last try". Drop repetition and filler. Return ONLY the rewritten prompt, nothing else.`,
        trimmed,
        // Review — one attempt each: the two tries are the retry, and a still's wave must end well inside its route's 300 s.
        { temperature: 0.2, maxTokens: 600, timeout: 15_000, maxRetries: 1, tag: 'utility.shorten-prompt', model: PROMPT_ENHANCER_MODEL },
      )).trim()
      if (shortened && shortened.length <= maxChars) return shortened
    } catch (error) {
      console.warn('[condense-prompt] prompt not shortened', error instanceof Error ? error.message : String(error))
    }
  }
  return null
}
