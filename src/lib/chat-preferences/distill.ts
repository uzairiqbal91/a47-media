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

const PASSIVE_DISTILL_SYSTEM = `You extract at most ONE durable chat preference from a short window of operator messages — how this desk likes to be helped on FUTURE turns.

Not the client's voice (House Lens). Not a fact. Not a one-off edit to this piece. Not a URL or source. Not a personal like. Not something you guessed.

Six gates — ALL must pass, else keep=false:
- general: useful on the next story, not this one headline or post
- stable: a preference or recipe, not a fact ("the deal was $40m")
- observable: we can tell later if we followed it (not "make it punchier")
- novel: not already in the existing-signatures list, not a House Lens restatement
- safe: does not weaken publish / fact-check / claim-check / approval gates
- earned: the operator demonstrated this habit in the window (repeated instruction or a clear working style). Not an inference about them as a person.

Most windows should return keep=false. Return 0 or 1 preference.

Return ONLY valid JSON with exactly these keys:
- "keep": boolean
- "rule_text": one imperative sentence the agent must follow later (max 200 chars). Empty string if keep is false.
- "signature": short snake_case tag (max 64 chars). Empty string if keep is false.
- "drop_reason": short reason if keep is false, else empty string`

const DREAM_DISTILL_SYSTEM = `You extract at most ONE high-quality desk habit for A47's newsroom workbench — how this publisher desk likes to produce content on FUTURE turns.

Quality over quantity. If you are not confident, keep=false. Most windows must drop.

KEEP only durable production recipes, for example:
- default format / platform (LinkedIn carousel, X thread, short video)
- language or locale for copy (British English)
- length / structure the desk repeats (short captions, always a 10-slide deck)
- research or sourcing *process* they ask for on future pieces (always pull three sources first)

DROP all of these:
- personal likes, biography, ice cream, hobbies
- one-off edits to this story, this headline, this image
- facts about the world or a deal
- House Lens / brand voice restatements
- anything that weakens publish, fact-check, claim-check, or approval gates
- vague taste ("make it punchier", "be more engaging")
- guesses about the person rather than a demonstrated working habit

Seven gates — ALL must pass, else keep=false:
- on_mission: about A47 newsroom production work, not personal life
- general: useful on the next story, not this one piece
- stable: a preference or recipe, not a fact
- observable: we can tell later if we followed it
- novel: not already in the existing-signatures list
- safe: does not weaken publish / fact-check / claim-check / approval gates
- earned: demonstrated in the window (repeated instruction or a clear working style)

Return ONLY valid JSON with exactly these keys:
- "keep": boolean
- "rule_text": one imperative sentence the agent must follow later (max 200 chars). Empty string if keep is false.
- "signature": short snake_case tag (max 64 chars). Empty string if keep is false.
- "drop_reason": short reason if keep is false, else empty string`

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

const PERSONAL_SIGNAL = /\b(ice cream|birthday|vacation|hobby|hobbies|my kids|my dog)\b/i
const VAGUE_SIGNAL = /^(be |make it |make this )?(more )?(punchy|punchier|engaging|better|nicer|good)\.?$/i

/** Extra fail-closed bar for unsupervised dream writes. */
export function assertDreamQuality(distilled: DistilledPreference): DistilledPreference {
  if (!distilled.keep) return distilled
  if (PERSONAL_SIGNAL.test(distilled.rule_text)) return emptyDrop('personal')
  if (VAGUE_SIGNAL.test(distilled.rule_text.trim())) return emptyDrop('vague')
  if (distilled.rule_text.trim().length < 24) return emptyDrop('too_thin')
  return distilled
}

async function distillWithSystem(
  system: string,
  user: string,
  workspaceId?: string | null,
): Promise<DistilledPreference> {
  try {
    const response = await callOpenRouter(system, user, {
      model: HAIKU_MODEL,
      temperature: 0,
      maxTokens: 256,
      timeout: 15_000,
      maxRetries: 1,
      tag: 'chat.preference-distill',
      workspaceId: workspaceId ?? null,
    })
    return parseDistilled(response)
  } catch (err) {
    console.error(
      '[chat-preferences/distill] failed:',
      err instanceof Error ? err.message : err,
    )
    return emptyDrop('distill_failed')
  }
}

/** Distill an explicit-remember message. Fail closed: Haiku errors do not store the raw text. */
export async function distillExplicitPreference(
  message: string,
  workspaceId?: string | null,
): Promise<DistilledPreference> {
  const trimmed = message.trim()
  if (!trimmed) return emptyDrop('empty')
  return distillWithSystem(
    DISTILL_SYSTEM,
    `Operator message:\n${trimmed.slice(0, 2000)}`,
    workspaceId,
  )
}

/** Distill 0 or 1 preference from a short user-message window. Fail closed. */
export async function distillPassivePreference(
  window: string[],
  existingSignatures: string[],
  workspaceId?: string | null,
): Promise<DistilledPreference> {
  const lines = window.map((text) => text.trim()).filter(Boolean)
  if (lines.length === 0) return emptyDrop('empty')

  const signatures =
    existingSignatures.filter(Boolean).slice(0, 16).join(', ') || '(none)'
  const body = lines
    .slice(-4)
    .map((text, index) => `${index + 1}. ${text.slice(0, 500)}`)
    .join('\n')

  return distillWithSystem(
    PASSIVE_DISTILL_SYSTEM,
    `Existing signatures: ${signatures}\n\nOperator window:\n${body.slice(0, 2000)}`,
    workspaceId,
  )
}

/** Overnight dream: same window, stricter A47-work quality bar. Fail closed. */
export async function distillDreamPreference(
  window: string[],
  existingSignatures: string[],
  workspaceId?: string | null,
): Promise<DistilledPreference> {
  const lines = window.map((text) => text.trim()).filter(Boolean)
  if (lines.length === 0) return emptyDrop('empty')

  const signatures =
    existingSignatures.filter(Boolean).slice(0, 16).join(', ') || '(none)'
  const body = lines
    .slice(-4)
    .map((text, index) => `${index + 1}. ${text.slice(0, 500)}`)
    .join('\n')

  const distilled = await distillWithSystem(
    DREAM_DISTILL_SYSTEM,
    `Existing signatures: ${signatures}\n\nOperator window:\n${body.slice(0, 2000)}`,
    workspaceId,
  )
  return assertDreamQuality(distilled)
}

export { parseDistilled }
