import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'

import type { VideoRoute } from '@/lib/agent/video/route-video'

import {
  routeDecisionOutcomeSchema,
  sanitizedVideoRouteInputSchema,
  structuredVideoRouteDecisionSchema,
  type RouteDecisionOutcome,
  type SanitizedVideoRouteInput,
  type StructuredVideoRouteDecision,
} from './decision-types'
import { sanitizeVideoRouteInput } from './video-route-policy'
import type { DecideVideoRouteInput } from '@/lib/agent/video/route-video'

const persistDecisionInputSchema = z.strictObject({
  workspaceId: z.string().uuid(),
  taskId: z.string().uuid().nullable().optional(),
  conversationId: z.string().uuid().nullable().optional(),
  toolCallId: z.string().trim().min(1).max(500),
  decision: structuredVideoRouteDecisionSchema,
  decisionInput: sanitizedVideoRouteInputSchema,
  latencyMs: z.number().int().min(0).max(3_600_000).optional(),
  inputTokens: z.number().int().min(0).max(5_000_000).optional(),
  outputTokens: z.number().int().min(0).max(5_000_000).optional(),
  costUsd: z.number().min(0).max(1_000).optional(),
})

export type PersistRouteDecisionInput = z.infer<typeof persistDecisionInputSchema>

export type PersistedRouteDecision = Readonly<{
  id: string
  decision: StructuredVideoRouteDecision
}>

function assertResult<T>(result: { data: T | null; error: { message: string } | null }): T {
  if (result.error) throw new Error(result.error.message)
  if (result.data === null) throw new Error('route decision store returned no row')
  return result.data
}

export async function persistRouteDecision(
  client: SupabaseClient,
  input: PersistRouteDecisionInput,
): Promise<PersistedRouteDecision> {
  const parsed = persistDecisionInputSchema.parse(input)
  const inserted = await client
    .from('agent_route_decisions')
    .insert({
      workspace_id: parsed.workspaceId,
      task_id: parsed.taskId ?? null,
      conversation_id: parsed.conversationId ?? null,
      tool_call_id: parsed.toolCallId,
      decision_type: parsed.decision.decisionType,
      selected_route: parsed.decision.selectedRoute,
      candidate_routes: parsed.decision.candidates,
      reason_codes: parsed.decision.reasonCodes,
      evidence: parsed.decision.evidence,
      missing_information: parsed.decision.missingInformation,
      needs_clarification: parsed.decision.needsClarification,
      confidence: parsed.decision.confidence,
      rationale: parsed.decision.rationale,
      model_id: parsed.decision.modelId,
      prompt_version: parsed.decision.promptVersion,
      routing_policy_version: parsed.decision.policyVersion,
      decision_input: parsed.decisionInput,
      latency_ms: parsed.latencyMs ?? null,
      input_tokens: parsed.inputTokens ?? null,
      output_tokens: parsed.outputTokens ?? null,
      cost_usd: parsed.costUsd ?? null,
    })
    .select('id')
    .single()

  const row = assertResult(inserted)
  return { id: row.id, decision: parsed.decision }
}

export async function recordRouteDecisionOutcome(
  client: SupabaseClient,
  input: Readonly<{
    decisionId: string
    outcome: RouteDecisionOutcome
    outcomeRoute: VideoRoute
    reviewerLabel?: string | null
  }>,
): Promise<void> {
  const outcome = routeDecisionOutcomeSchema.parse(input.outcome)
  const { error } = await client
    .from('agent_route_decisions')
    .update({
      outcome,
      outcome_route: input.outcomeRoute,
      executed_at: new Date().toISOString(),
      reviewer_label: input.reviewerLabel ?? null,
      reviewed_at: input.reviewerLabel ? new Date().toISOString() : null,
    })
    .eq('id', input.decisionId)
  if (error) throw new Error(error.message)
}

export function buildPersistableDecisionInput(
  input: DecideVideoRouteInput,
): SanitizedVideoRouteInput {
  return sanitizeVideoRouteInput(input)
}

export async function getRouteDecisionById(
  client: SupabaseClient,
  decisionId: string,
): Promise<Record<string, unknown> | null> {
  const { data, error } = await client
    .from('agent_route_decisions')
    .select('*')
    .eq('id', decisionId)
    .maybeSingle()
  if (error) throw new Error(error.message)
  return data
}
