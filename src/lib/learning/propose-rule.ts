import type { SupabaseClient } from '@supabase/supabase-js'
import { callOpenRouter, HAIKU_MODEL, parseAIResponse } from '@/lib/ai/openrouter'
import type { ProposedRuleResult, RejectionContext } from './types'

const PROPOSE_SYSTEM = `You distill operator rejection feedback into a durable editorial rule for a newsroom AI.

Return ONLY valid JSON with exactly these keys:
- "rule_text": one imperative sentence the agent must follow on future generations (max 200 chars)
- "failure_signature": a short snake_case tag identifying the failure class (max 64 chars, e.g. "too_formal_tone", "buried_lead_number")

No markdown, no explanation.`

function normalizeFailureSignature(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64)
}

function parseProposedRule(response: string, fallbackReason: string): ProposedRuleResult {
  try {
    const parsed = parseAIResponse(response) as Record<string, unknown>
    const ruleText =
      typeof parsed.rule_text === 'string' && parsed.rule_text.trim()
        ? parsed.rule_text.trim().slice(0, 200)
        : fallbackReason.slice(0, 200)
    const signatureRaw =
      typeof parsed.failure_signature === 'string' && parsed.failure_signature.trim()
        ? parsed.failure_signature
        : ruleText
    const failureSignature = normalizeFailureSignature(signatureRaw) || 'rejection_feedback'
    return { rule_text: ruleText, failure_signature: failureSignature }
  } catch {
    return {
      rule_text: fallbackReason.slice(0, 200),
      failure_signature: normalizeFailureSignature(fallbackReason) || 'rejection_feedback',
    }
  }
}

/** Distill rejection feedback into rule_text + failure_signature. Best-effort. */
export async function distillRejectionToRule(
  context: RejectionContext,
): Promise<ProposedRuleResult> {
  const reason = context.reason.trim()
  if (!reason) {
    return { rule_text: '', failure_signature: 'rejection_feedback' }
  }

  try {
    const response = await callOpenRouter(
      PROPOSE_SYSTEM,
      `Rejection reason: ${reason}\nContent preview: ${context.content_snippet || '(none)'}`,
      {
        model: HAIKU_MODEL,
        temperature: 0,
        maxTokens: 256,
        timeout: 15_000,
        maxRetries: 1,
        tag: 'learning.propose-rule',
      },
    )
    return parseProposedRule(response, reason)
  } catch (err) {
    console.error(
      '[learning/propose-rule] distill failed:',
      err instanceof Error ? err.message : err,
    )
    return parseProposedRule('', reason)
  }
}

/**
 * Insert a proposed rule unless an open rule already shares the failure_signature.
 */
export async function insertProposedRuleIfNew(
  client: SupabaseClient,
  params: {
    workspaceId: string
    contentOutputId: string
    originReason: string
    createdBy: string
    proposed: ProposedRuleResult
  },
): Promise<string | null> {
  const { workspaceId, contentOutputId, originReason, createdBy, proposed } = params

  if (!proposed.rule_text.trim()) return null

  const { data: existing } = await client
    .from('workspace_learning_rules')
    .select('id')
    .eq('client_workspace_id', workspaceId)
    .eq('failure_signature', proposed.failure_signature)
    .in('status', ['proposed', 'applied'])
    .limit(1)
    .maybeSingle()

  if (existing?.id) return null

  const { data: inserted, error } = await client
    .from('workspace_learning_rules')
    .insert({
      client_workspace_id: workspaceId,
      content_output_id: contentOutputId,
      status: 'proposed',
      rule_text: proposed.rule_text,
      origin_reason: originReason,
      failure_signature: proposed.failure_signature,
      created_by: createdBy,
    })
    .select('id')
    .single()

  if (error || !inserted?.id) {
    console.error('[learning/propose-rule] insert failed:', error?.message)
    return null
  }

  return inserted.id as string
}
