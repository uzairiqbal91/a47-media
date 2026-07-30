import { randomUUID } from 'node:crypto'

import {
  ROUTE_DECISION_SCHEMA_VERSION,
  routeDecisionSchema,
  type RouteDecision,
} from './decision-schema'
import {
  VIDEO_ROUTING_POLICY_VERSION,
  evaluateVideoRoute,
  type VideoRoutingInput,
  type VideoRoutingResult,
} from './video-routing-policy'
import { toProductionVideoRoute } from './decision-store'

export const VIDEO_ROUTING_PROMPT_VERSION = 'generate-video-tool-v1' as const
export const VIDEO_ROUTING_MODEL_ID = 'rule-based' as const

export interface BuildPersistedVideoDecisionInput {
  workspaceId: string
  conversationId: string
  taskId?: string | null
  toolCallId?: string | null
  routingInput: VideoRoutingInput
  evidenceMessageIds?: string[]
  signalSummaries?: string[]
}

export function buildVideoRouteDecision(
  input: BuildPersistedVideoDecisionInput,
): { decision: RouteDecision; policy: VideoRoutingResult; productionRoute: 'avatar' | 'single_scene' | 'multi_scene' | null } {
  const policy = evaluateVideoRoute(input.routingInput)
  const productionRoute = toProductionVideoRoute(policy.selectedRoute)
  const decision = routeDecisionSchema.parse({
    schemaVersion: ROUTE_DECISION_SCHEMA_VERSION,
    decisionId: randomUUID(),
    decisionType: 'video_route',
    taskId: input.taskId ?? undefined,
    conversationId: input.conversationId,
    workspaceId: input.workspaceId,
    selectedRoute: policy.selectedRoute,
    candidates: policy.candidates,
    reasonCodes: policy.reasonCodes,
    evidenceMessageIds: input.evidenceMessageIds ?? [],
    signalSummaries: input.signalSummaries ?? policy.reasonCodes,
    clarificationRequired: policy.clarificationRequired,
    missingInformation: policy.missingInformation,
    confidence: policy.confidence,
    modelId: VIDEO_ROUTING_MODEL_ID,
    promptVersion: VIDEO_ROUTING_PROMPT_VERSION,
    policyVersion: policy.policyVersion,
    resultingToolCallId: input.toolCallId ?? undefined,
    finalOutcome: 'pending',
    createdAt: new Date().toISOString(),
  })
  return { decision, policy, productionRoute }
}

export function decideVideoRoutingInputFromToolArgs(input: {
  prompt: string
  script?: string | null
  requestedSeconds?: number | null
  explicitFormat?: 'auto' | 'avatar' | 'scene' | null
  wantsAvatar?: boolean
  presenterConfigured: boolean
}): VideoRoutingInput {
  const scriptLength = input.script?.trim().length ?? 0
  const scriptWithinAvatarCap = scriptLength > 0 && scriptLength <= 900
  // Match production decideVideoRoute: an avatar ask with an over-cap script falls through to
  // length-based scene routing. Marking presenterRequested=true would make Ken's policy skip
  // single_scene forever and disagree with production on short-length over-cap requests.
  const avatarAsk = input.wantsAvatar === true || input.explicitFormat === 'avatar'
  const explicitRoute =
    input.explicitFormat === 'avatar' && scriptWithinAvatarCap
      ? 'avatar'
      : input.explicitFormat === 'scene'
        ? (
            input.requestedSeconds != null
            && input.requestedSeconds > 0
            && input.requestedSeconds <= 10
              ? 'single_scene'
              : 'multi_scene_storyboard'
          )
        : undefined

  return {
    subject: input.prompt,
    sourceKind: 'article',
    explicitRoute,
    presenterRequested: avatarAsk && scriptWithinAvatarCap,
    presenterConfigured: input.presenterConfigured,
    scriptCharacterCount: scriptLength,
    durationSeconds: input.requestedSeconds ?? undefined,
  }
}

export { VIDEO_ROUTING_POLICY_VERSION }
