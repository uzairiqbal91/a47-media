import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'

import { routeDecisionSchema, type RouteDecision } from './decision-schema'
import type { VideoRoutingResult } from './video-routing-policy'

export const routeDecisionOutcomeSchema = z.enum(['succeeded', 'failed', 'cancelled', 'route_mismatch'])
export type RouteDecisionOutcome = z.infer<typeof routeDecisionOutcomeSchema>

const persistDecisionInputSchema = z.strictObject({
  workspaceId: z.string().uuid(),
  taskId: z.string().uuid().nullable().optional(),
  conversationId: z.string().uuid().nullable().optional(),
  toolCallId: z.string().trim().min(1).max(500),
  decision: routeDecisionSchema,
  decisionInput: z.record(z.string(), z.unknown()),
  latencyMs: z.number().int().min(0).max(3_600_000).optional(),
  inputTokens: z.number().int().min(0).max(5_000_000).optional(),
  outputTokens: z.number().int().min(0).max(5_000_000).optional(),
  costUsd: z.number().min(0).max(1_000).optional(),
})

export type PersistRouteDecisionInput = z.infer<typeof persistDecisionInputSchema>

export type PersistedRouteDecision = Readonly<{
  id: string
  decision: RouteDecision
}>

function assertResult<T>(result: { data: T | null; error: { message: string } | null }): T {
  if (result.error) throw new Error(result.error.message)
  if (result.data === null) throw new Error('route decision store returned no row')
  return result.data
}

/** Map Phase A policy route names onto production `generate_video` routes. */
export function toProductionVideoRoute(
  selectedRoute: VideoRoutingResult['selectedRoute'],
): 'avatar' | 'single_scene' | 'multi_scene' | null {
  if (selectedRoute === null) return null
  switch (selectedRoute) {
    case 'avatar':
      return 'avatar'
    case 'single_scene':
      return 'single_scene'
    case 'multi_scene_storyboard':
      return 'multi_scene'
    case 'paper_explainer':
      // Planned route — production still falls through to multi_scene storyboard review.
      return 'multi_scene'
    default: {
      const _exhaustive: never = selectedRoute
      return _exhaustive
    }
  }
}

export function assertExecutedRouteMatches(
  selectedProductionRoute: 'avatar' | 'single_scene' | 'multi_scene',
  executedRoute: 'avatar' | 'single_scene' | 'multi_scene',
): void {
  if (selectedProductionRoute !== executedRoute) {
    throw new Error(
      `Route mismatch: decision selected ${selectedProductionRoute} but executed ${executedRoute}`,
    )
  }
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
      evidence: parsed.decision.signalSummaries.map((signal) => ({ signal })),
      missing_information: parsed.decision.missingInformation,
      needs_clarification: parsed.decision.clarificationRequired,
      confidence: parsed.decision.confidence,
      rationale: parsed.decision.reasonCodes.length > 0
        ? parsed.decision.reasonCodes.join(', ')
        : (parsed.decision.clarificationRequired ? 'clarification_required' : 'route_selected'),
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
    outcomeRoute: string
    reviewerLabel?: string | null
  }>,
): Promise<void> {
  const outcome = routeDecisionOutcomeSchema.parse(input.outcome)
  const persistedOutcome =
    outcome === 'cancelled' ? 'failed' : outcome
  const { error } = await client
    .from('agent_route_decisions')
    .update({
      outcome: persistedOutcome,
      outcome_route: input.outcomeRoute,
      executed_at: new Date().toISOString(),
      reviewer_label: input.reviewerLabel ?? null,
      reviewed_at: input.reviewerLabel ? new Date().toISOString() : null,
    })
    .eq('id', input.decisionId)
  if (error) throw new Error(error.message)
}
