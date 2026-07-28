import {
  decideVideoRoute,
  HEYGEN_SCRIPT_CAP,
  SINGLE_CLIP_MAX_SECONDS,
  type DecideVideoRouteInput,
  type VideoRoute,
} from '@/lib/agent/video/route-video'

import {
  structuredVideoRouteDecisionSchema,
  VIDEO_ROUTING_MODEL_ID,
  VIDEO_ROUTING_POLICY_VERSION,
  VIDEO_ROUTING_PROMPT_VERSION,
  type RouteCandidate,
  type RouteEvidenceItem,
  type SanitizedVideoRouteInput,
  type StructuredVideoRouteDecision,
  type VideoRouteReasonCode,
} from './decision-types'

export interface EvaluateVideoRoutePolicyInput extends DecideVideoRouteInput {
  evidence?: RouteEvidenceItem[]
}

function sanitizeInput(input: DecideVideoRouteInput): SanitizedVideoRouteInput {
  const trimmedScript = input.script?.trim() ?? ''
  return {
    presenterConfigured: Boolean(input.videoConfig.presenterAvatarId),
    voiceConfigured: Boolean(input.videoConfig.voiceSlug),
    scriptLength: trimmedScript.length,
    requestedSeconds:
      input.requestedSeconds != null && Number.isFinite(input.requestedSeconds)
        ? Math.trunc(input.requestedSeconds)
        : null,
    explicitFormat: input.explicitFormat ?? 'auto',
    wantsAvatar: input.wantsAvatar === true,
  }
}

function scoreAvatar(input: DecideVideoRouteInput): RouteCandidate {
  const reasonCodes: VideoRouteReasonCode[] = []
  const presenterConfigured = Boolean(
    input.videoConfig.presenterAvatarId && input.videoConfig.voiceSlug,
  )
  const script = input.script?.trim() ?? ''
  if (input.videoConfig.presenterAvatarId) reasonCodes.push('presenter_configured')
  if (input.videoConfig.voiceSlug) reasonCodes.push('voice_configured')
  if (script.length > 0) reasonCodes.push('script_present')
  if (script.length > HEYGEN_SCRIPT_CAP) reasonCodes.push('script_over_avatar_cap')
  if (script.length > 0 && script.length <= HEYGEN_SCRIPT_CAP) {
    reasonCodes.push('script_within_avatar_cap')
  }
  if (!presenterConfigured) reasonCodes.push('no_presenter_configured')
  if (script.length === 0) reasonCodes.push('no_script_for_avatar')

  const feasible = presenterConfigured && script.length > 0 && script.length <= HEYGEN_SCRIPT_CAP
  if (feasible) reasonCodes.push('avatar_feasible')

  let score = 0.05
  if (input.explicitFormat === 'scene') {
    score = 0.02
  } else if (feasible) {
    score = 0.95
  } else if (input.wantsAvatar || input.explicitFormat === 'avatar') {
    score = 0.2
  }
  return { route: 'avatar', score, reasonCodes }
}

function scoreSingleScene(input: DecideVideoRouteInput): RouteCandidate {
  const reasonCodes: VideoRouteReasonCode[] = []
  const explicitFormat = input.explicitFormat ?? 'auto'
  const requested = input.requestedSeconds
  const fits =
    requested != null && requested > 0 && requested <= SINGLE_CLIP_MAX_SECONDS
  if (fits) reasonCodes.push('short_length_single_scene')
  if (requested == null) reasonCodes.push('length_unspecified')
  if (explicitFormat === 'scene') reasonCodes.push('explicit_scene_format')

  let score = 0.1
  if (input.explicitFormat === 'scene' && fits) score = 0.9
  else if (fits) score = 0.75
  else if (input.explicitFormat === 'scene') score = 0.55
  return { route: 'single_scene', score, reasonCodes }
}

function scoreMultiScene(input: DecideVideoRouteInput): RouteCandidate {
  const reasonCodes: VideoRouteReasonCode[] = ['non_trivial_multi_scene']
  const requested = input.requestedSeconds
  const script = input.script?.trim() ?? ''
  const presenterConfigured = Boolean(
    input.videoConfig.presenterAvatarId && input.videoConfig.voiceSlug,
  )
  const avatarFeasible =
    presenterConfigured
    && script.length > 0
    && script.length <= HEYGEN_SCRIPT_CAP
    && (input.explicitFormat ?? 'auto') !== 'scene'
  const longOrMissing =
    requested == null || requested <= 0 || requested > SINGLE_CLIP_MAX_SECONDS
  let score = longOrMissing ? 0.7 : 0.15
  if (avatarFeasible) score = 0.05
  if (requested == null) reasonCodes.push('length_unspecified')
  return { route: 'multi_scene', score, reasonCodes }
}

function normalizeCandidates(candidates: RouteCandidate[]): RouteCandidate[] {
  const total = candidates.reduce((sum, candidate) => sum + candidate.score, 0)
  if (total <= 0) {
    return candidates.map((candidate) => ({ ...candidate, score: 1 / candidates.length }))
  }
  return candidates.map((candidate) => ({
    ...candidate,
    score: Number((candidate.score / total).toFixed(4)),
  }))
}

function deriveMissingInformation(input: DecideVideoRouteInput): string[] {
  const missing: string[] = []
  const script = input.script?.trim() ?? ''
  const explicitFormat = input.explicitFormat ?? 'auto'
  const presenterConfigured = Boolean(
    input.videoConfig.presenterAvatarId && input.videoConfig.voiceSlug,
  )
  if ((input.wantsAvatar || explicitFormat === 'avatar') && script.length === 0) {
    missing.push('spoken_script_for_avatar')
  }
  if (presenterConfigured && script.length === 0 && explicitFormat !== 'scene') {
    missing.push('spoken_script_for_avatar')
  }
  if (input.wantsAvatar && !presenterConfigured) {
    missing.push('presenter_and_voice_configuration')
  }
  if (explicitFormat === 'auto' && script.length === 0 && input.requestedSeconds == null) {
    missing.push('video_length_or_format_intent')
  }
  return missing
}

function deriveConfidence(
  selectedRoute: VideoRoute,
  candidates: RouteCandidate[],
  missingInformation: string[],
): number {
  const selected = candidates.find((candidate) => candidate.route === selectedRoute)
  const topScore = selected?.score ?? 0
  const secondScore = candidates
    .filter((candidate) => candidate.route !== selectedRoute)
    .reduce((max, candidate) => Math.max(max, candidate.score), 0)
  const margin = topScore - secondScore
  let confidence = 0.55 + margin * 0.8
  if (missingInformation.length > 0) confidence -= 0.15 * missingInformation.length
  if (selectedRoute === 'avatar' && topScore >= 0.9) confidence = Math.max(confidence, 0.92)
  if (selectedRoute === 'multi_scene' && margin < 0.2) confidence = Math.min(confidence, 0.78)
  return Number(Math.min(0.99, Math.max(0.35, confidence)).toFixed(3))
}

function buildEvidence(
  input: EvaluateVideoRoutePolicyInput,
  sanitized: SanitizedVideoRouteInput,
): RouteEvidenceItem[] {
  const evidence = [...(input.evidence ?? [])]
  if (sanitized.presenterConfigured && sanitized.voiceConfigured) {
    evidence.push({ signal: 'brand_kit_presenter_and_voice_configured' })
  }
  if (sanitized.scriptLength > 0) {
    evidence.push({ signal: `script_length_${sanitized.scriptLength}` })
  }
  if (sanitized.requestedSeconds != null) {
    evidence.push({ signal: `requested_seconds_${sanitized.requestedSeconds}` })
  }
  if (sanitized.explicitFormat !== 'auto') {
    evidence.push({ signal: `explicit_format_${sanitized.explicitFormat}` })
  }
  if (sanitized.wantsAvatar) {
    evidence.push({ signal: 'operator_requested_avatar' })
  }
  return evidence.slice(0, 20)
}

export function evaluateVideoRoutePolicy(
  input: EvaluateVideoRoutePolicyInput,
): StructuredVideoRouteDecision {
  const base = decideVideoRoute(input)
  const sanitized = sanitizeInput(input)
  const candidates = normalizeCandidates([
    scoreAvatar(input),
    scoreSingleScene(input),
    scoreMultiScene(input),
  ])
  const missingInformation = deriveMissingInformation(input)
  const explicitFormat = input.explicitFormat ?? 'auto'
  const needsClarification = missingInformation.length > 0
    && (base.route === 'multi_scene' || input.wantsAvatar === true || explicitFormat === 'avatar')
  const reasonCodes = Array.from(
    new Set(candidates.flatMap((candidate) => candidate.reasonCodes)),
  )

  const decision = structuredVideoRouteDecisionSchema.parse({
    decisionType: 'video_route',
    selectedRoute: base.route,
    candidates,
    reasonCodes,
    rationale: base.reason,
    evidence: buildEvidence(input, sanitized),
    missingInformation,
    needsClarification,
    confidence: deriveConfidence(base.route, candidates, missingInformation),
    policyVersion: VIDEO_ROUTING_POLICY_VERSION,
    promptVersion: VIDEO_ROUTING_PROMPT_VERSION,
    modelId: VIDEO_ROUTING_MODEL_ID,
  })
  return decision
}

export function sanitizeVideoRouteInput(input: DecideVideoRouteInput): SanitizedVideoRouteInput {
  return sanitizeInput(input)
}
