import { callOpenRouter, parseAIResponse, HAIKU_MODEL } from '@/lib/ai/openrouter'

// Post-LLM safety gate (plan security req #3): prompt-level "no real people"
// rules are bypassable via prompt injection, so generated descriptions/prompts
// are checked by a cheap classifier before any paid image call.

const SYSTEM = `You check text intended for AI image generation. Answer with JSON only: {"containsRealPerson": true|false}.
true if the text names, describes, or clearly alludes to a real, identifiable person (celebrity, politician, athlete, influencer, historical figure) or asks to replicate a real person's face/likeness.
false for fictional characters, generic people ("a barista", "an old fisherman"), mascots, and animals.`

export async function passesLikenessGate(text: string): Promise<boolean> {
  try {
    const raw = await callOpenRouter(SYSTEM, text.slice(0, 4000), {
      model: HAIKU_MODEL,
      temperature: 0,
      maxTokens: 50,
      timeout: 15_000,
      responseFormat: { type: 'json_object' },
    })
    const parsed = parseAIResponse(raw) as { containsRealPerson?: boolean } | null
    // fail open on classifier errors (provider-level filters remain the backstop),
    // fail closed only on a confident positive
    return parsed?.containsRealPerson !== true
  } catch (err) {
    console.warn('[story-studio] likeness gate unavailable, falling through to provider filter:', err)
    return true
  }
}
