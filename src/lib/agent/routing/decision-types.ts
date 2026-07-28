import { z } from 'zod'

import type { VideoRoute } from '@/lib/agent/video/route-video'

export const VIDEO_ROUTING_POLICY_VERSION = 'video-route-v1' as const
export const VIDEO_ROUTING_PROMPT_VERSION = 'generate-video-tool-v1' as const
export const VIDEO_ROUTING_MODEL_ID = 'rule-based' as const

export const videoRouteReasonCodeSchema = z.enum([
  'presenter_configured',
  'voice_configured',
  'script_present',
  'script_within_avatar_cap',
  'script_over_avatar_cap',
  'no_presenter_configured',
  'explicit_scene_format',
  'wants_avatar_requested',
  'short_length_single_scene',
  'non_trivial_multi_scene',
  'no_script_for_avatar',
  'avatar_feasible',
  'length_unspecified',
])

export type VideoRouteReasonCode = z.infer<typeof videoRouteReasonCodeSchema>

const routeCandidateSchema = z.strictObject({
  route: z.enum(['avatar', 'single_scene', 'multi_scene']),
  score: z.number().min(0).max(1),
  reasonCodes: z.array(videoRouteReasonCodeSchema).max(20),
})

export type RouteCandidate = z.infer<typeof routeCandidateSchema>

const evidenceItemSchema = z.strictObject({
  messageId: z.string().trim().min(1).max(200).optional(),
  signal: z.string().trim().min(1).max(500),
})

export type RouteEvidenceItem = z.infer<typeof evidenceItemSchema>

export const structuredVideoRouteDecisionSchema = z.strictObject({
  decisionType: z.literal('video_route'),
  selectedRoute: z.enum(['avatar', 'single_scene', 'multi_scene']),
  candidates: z.array(routeCandidateSchema).min(1).max(5),
  reasonCodes: z.array(videoRouteReasonCodeSchema).max(30),
  rationale: z.string().trim().min(1).max(2000),
  evidence: z.array(evidenceItemSchema).max(20),
  missingInformation: z.array(z.string().trim().min(1).max(200)).max(10),
  needsClarification: z.boolean(),
  confidence: z.number().min(0).max(1),
  policyVersion: z.literal(VIDEO_ROUTING_POLICY_VERSION),
  promptVersion: z.literal(VIDEO_ROUTING_PROMPT_VERSION),
  modelId: z.literal(VIDEO_ROUTING_MODEL_ID),
})

export type StructuredVideoRouteDecision = z.infer<typeof structuredVideoRouteDecisionSchema>

export const sanitizedVideoRouteInputSchema = z.strictObject({
  presenterConfigured: z.boolean(),
  voiceConfigured: z.boolean(),
  scriptLength: z.number().int().min(0).max(100_000),
  requestedSeconds: z.number().int().min(0).max(3600).nullable(),
  explicitFormat: z.enum(['auto', 'avatar', 'scene']),
  wantsAvatar: z.boolean(),
})

export type SanitizedVideoRouteInput = z.infer<typeof sanitizedVideoRouteInputSchema>

export const routeDecisionOutcomeSchema = z.enum(['succeeded', 'failed', 'route_mismatch'])

export type RouteDecisionOutcome = z.infer<typeof routeDecisionOutcomeSchema>

export function assertExecutedRouteMatches(
  decision: Pick<StructuredVideoRouteDecision, 'selectedRoute'>,
  executedRoute: VideoRoute,
): void {
  if (decision.selectedRoute !== executedRoute) {
    throw new Error(
      `Route mismatch: decision selected ${decision.selectedRoute} but executed ${executedRoute}`,
    )
  }
}
