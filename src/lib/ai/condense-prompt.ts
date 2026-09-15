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
