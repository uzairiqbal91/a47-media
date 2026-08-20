import { callOpenRouter, HAIKU_MODEL, parseAIResponse } from '@/lib/ai/openrouter'
import { looksLikeUrl, normalizePreferenceSignature } from './detect'
import type { DistilledPreference } from './types'

const DISTILL_SYSTEM = `You extract a durable chat preference for a newsroom AI — how this desk likes to be helped on FUTURE turns.

Not the client's voice (House Lens). Not a fact about the world. Not a one-off edit to this piece. Not a URL or source.

Return ONLY valid JSON with exactly these keys:
- "keep": boolean
- "rule_text": one imperative sentence the agent must follow later (max 200 chars). Empty string if keep is false.
- "signature": short snake_case tag (max 64 chars, e.g. "default_format_linkedin"). Empty string if keep is false.
- "drop_reason": short reason if keep is false, else empty string

Set keep=false when the message is a one-off, a fact, a URL/source, or restates brand voice.`

function emptyDrop(reason: string): DistilledPreference {
  return { keep: false, rule_text: '', signature: '', drop_reason: reason }
}

function parseDistilled(response: string): DistilledPreference {
  const parsed = parseAIResponse(response) as Record<string, unknown> | null
  if (!parsed || typeof parsed !== 'object') return emptyDrop('unparseable')

  const keep = parsed.keep === true
  if (!keep) {
    const dropReason =
      typeof parsed.drop_reason === 'string' && parsed.drop_reason.trim()
        ? parsed.drop_reason.trim().slice(0, 120)
        : 'keep_false'
    return emptyDrop(dropReason)
  }

  const ruleText =
    typeof parsed.rule_text === 'string' ? parsed.rule_text.trim().slice(0, 200) : ''
  const signature = normalizePreferenceSignature(
    typeof parsed.signature === 'string' && parsed.signature.trim()
      ? parsed.signature
      : ruleText,
  )
  if (!ruleText || !signature) return emptyDrop('empty_rule')
  if (looksLikeUrl(ruleText)) return emptyDrop('url')

  return { keep: true, rule_text: ruleText, signature, drop_reason: '' }
}

/** Distill an explicit-remember message. Fail closed: Haiku errors do not store the raw text. */
export async function distillExplicitPreference(message: string): Promise<DistilledPreference> {
  const trimmed = message.trim()
  if (!trimmed) return emptyDrop('empty')

  try {
    const response = await callOpenRouter(
      DISTILL_SYSTEM,
      `Operator message:\n${trimmed.slice(0, 2000)}`,
      {
        model: HAIKU_MODEL,
        temperature: 0,
        maxTokens: 256,
        timeout: 15_000,
        maxRetries: 1,
      },
    )
    return parseDistilled(response)
  } catch (err) {
    console.error(
      '[chat-preferences/distill] failed:',
      err instanceof Error ? err.message : err,
    )
    return emptyDrop('distill_failed')
  }
}

export { parseDistilled }
