import { describe, expect, it } from 'vitest'

import {
  ROUTE_DECISION_SCHEMA_VERSION,
  routeDecisionSchema,
} from '@/lib/agent/routing/decision-schema'

const baseDecision = {
  schemaVersion: ROUTE_DECISION_SCHEMA_VERSION,
  decisionId: '00000000-0000-4000-8000-000000000001',
  decisionType: 'video_route' as const,
  conversationId: 'conversation-1',
  workspaceId: 'workspace-1',
  selectedRoute: 'single_scene',
  candidates: [
    {
      route: 'single_scene',
      eligible: true,
      score: 0.9,
      reasonCodes: ['short_duration_requested' as const],
    },
  ],
  reasonCodes: ['short_duration_requested' as const],
  evidenceMessageIds: ['message-1'],
  signalSummaries: ['The operator requested an eight-second clip.'],
  clarificationRequired: false,
  missingInformation: [],
  confidence: 0.9,
  modelId: 'anthropic/claude-sonnet-4.5',
  promptVersion: 'mission-control/1',
  policyVersion: 'video-routing/1.0.0',
  finalOutcome: 'pending' as const,
  createdAt: '2026-07-27T00:00:00.000Z',
}

describe('routeDecisionSchema', () => {
  it('accepts a safe application-level route decision', () => {
    expect(routeDecisionSchema.parse(baseDecision)).toMatchObject(baseDecision)
  })

  it('rejects a selected route that is not eligible', () => {
    const result = routeDecisionSchema.safeParse({
      ...baseDecision,
      candidates: [{ ...baseDecision.candidates[0], eligible: false }],
    })

    expect(result.success).toBe(false)
  })

  it('rejects selecting a route while requesting clarification', () => {
    const result = routeDecisionSchema.safeParse({
      ...baseDecision,
      clarificationRequired: true,
    })

    expect(result.success).toBe(false)
  })
})

