import { z } from 'zod'

import { ROUTING_REASON_CODES } from './reason-codes'

export const ROUTE_DECISION_SCHEMA_VERSION = '1.0.0' as const

export const routeCandidateSchema = z.object({
  route: z.string().trim().min(1).max(100),
  eligible: z.boolean(),
  score: z.number().min(0).max(1).optional(),
  reasonCodes: z.array(z.enum(ROUTING_REASON_CODES)),
})

export const routeDecisionSchema = z.object({
  schemaVersion: z.literal(ROUTE_DECISION_SCHEMA_VERSION),
  decisionId: z.string().uuid(),
  decisionType: z.enum(['content_format', 'video_route', 'image_route']),
  taskId: z.string().trim().min(1).max(500).optional(),
  conversationId: z.string().trim().min(1).max(500),
  workspaceId: z.string().trim().min(1).max(500),
  selectedRoute: z.string().trim().min(1).max(100).nullable(),
  candidates: z.array(routeCandidateSchema).min(1),
  reasonCodes: z.array(z.enum(ROUTING_REASON_CODES)),
  evidenceMessageIds: z.array(z.string().trim().min(1).max(500)),
  signalSummaries: z.array(z.string().trim().min(1).max(500)).max(20),
  clarificationRequired: z.boolean(),
  missingInformation: z.array(z.string().trim().min(1).max(500)).max(20),
  confidence: z.number().min(0).max(1),
  modelId: z.string().trim().min(1).max(200),
  promptVersion: z.string().trim().min(1).max(100),
  policyVersion: z.string().trim().min(1).max(100),
  resultingToolCallId: z.string().trim().min(1).max(500).optional(),
  finalOutcome: z.enum(['pending', 'succeeded', 'failed', 'cancelled']).default('pending'),
  createdAt: z.string().datetime(),
}).superRefine((decision, context) => {
  if (decision.clarificationRequired && decision.selectedRoute !== null) {
    context.addIssue({
      code: 'custom',
      path: ['selectedRoute'],
      message: 'A clarification decision cannot select an execution route.',
    })
  }

  if (!decision.clarificationRequired && decision.selectedRoute === null) {
    context.addIssue({
      code: 'custom',
      path: ['selectedRoute'],
      message: 'A non-clarification decision must select an execution route.',
    })
  }

  if (
    decision.selectedRoute !== null
    && !decision.candidates.some(
      (candidate) => candidate.route === decision.selectedRoute && candidate.eligible,
    )
  ) {
    context.addIssue({
      code: 'custom',
      path: ['selectedRoute'],
      message: 'The selected route must be an eligible candidate.',
    })
  }
})

export type RouteCandidate = z.infer<typeof routeCandidateSchema>
export type RouteDecision = z.infer<typeof routeDecisionSchema>

