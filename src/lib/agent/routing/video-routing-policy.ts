import type { RouteCandidate } from './decision-schema'
import type { RoutingReasonCode } from './reason-codes'

export const VIDEO_ROUTING_POLICY_VERSION = 'video-routing/2.0.0' as const
export const SINGLE_SCENE_DURATION_LIMIT_SECONDS = 10

export const VIDEO_ROUTES = [
  'single_scene',
  'multi_scene_storyboard',
] as const

export type VideoRoute = (typeof VIDEO_ROUTES)[number]
export type VideoSourceKind = 'none' | 'article' | 'paper' | 'image'

export interface VideoRoutingInput {
  subject: string
  sourceKind: VideoSourceKind
  explicitRoute?: VideoRoute
  durationSeconds?: number
  hasReferenceImage?: boolean
}

export interface VideoRoutingResult {
  policyVersion: typeof VIDEO_ROUTING_POLICY_VERSION
  selectedRoute: VideoRoute | null
  candidates: RouteCandidate[]
  reasonCodes: RoutingReasonCode[]
  clarificationRequired: boolean
  missingInformation: string[]
  confidence: number
}

function candidate(
  route: VideoRoute,
  eligible: boolean,
  score: number,
  reasonCodes: RoutingReasonCode[],
): RouteCandidate {
  return { route, eligible, score, reasonCodes }
}

export function evaluateVideoRoute(input: VideoRoutingInput): VideoRoutingResult {
  const subject = input.subject.trim()
  const singleSceneEligible = (
    (input.durationSeconds ?? Number.POSITIVE_INFINITY)
      <= SINGLE_SCENE_DURATION_LIMIT_SECONDS
  )

  const candidates: RouteCandidate[] = [
    candidate(
      'single_scene',
      singleSceneEligible,
      singleSceneEligible ? 0.8 : 0,
      [
        ...(input.hasReferenceImage ? ['reference_image_supplied'] as const : []),
        ...(singleSceneEligible ? ['short_duration_requested'] as const : ['route_not_eligible'] as const),
      ],
    ),
    candidate(
      'multi_scene_storyboard',
      true,
      0.6,
      ['long_or_multiscene_request'],
    ),
  ]

  if (!subject) {
    return clarification(candidates, ['missing_subject'], ['video subject or brief'])
  }

  if (input.explicitRoute) {
    const requested = candidates.find((item) => item.route === input.explicitRoute)
    if (!requested?.eligible) {
      return clarification(
        candidates,
        ['explicit_route_requested', 'route_not_eligible'],
        ['eligible route inputs or workspace capability'],
      )
    }

    return selected(candidates, input.explicitRoute, ['explicit_route_requested'], 1)
  }

  if (singleSceneEligible) {
    return selected(
      candidates,
      'single_scene',
      [
        'short_duration_requested',
        ...(input.hasReferenceImage ? ['reference_image_supplied'] as const : []),
      ],
      0.9,
    )
  }

  return selected(
    candidates,
    'multi_scene_storyboard',
    ['long_or_multiscene_request'],
    0.8,
  )
}

function clarification(
  candidates: RouteCandidate[],
  reasonCodes: RoutingReasonCode[],
  missingInformation: string[],
): VideoRoutingResult {
  return {
    policyVersion: VIDEO_ROUTING_POLICY_VERSION,
    selectedRoute: null,
    candidates,
    reasonCodes,
    clarificationRequired: true,
    missingInformation,
    confidence: 1,
  }
}

function selected(
  candidates: RouteCandidate[],
  selectedRoute: VideoRoute,
  reasonCodes: RoutingReasonCode[],
  confidence: number,
): VideoRoutingResult {
  return {
    policyVersion: VIDEO_ROUTING_POLICY_VERSION,
    selectedRoute,
    candidates,
    reasonCodes,
    clarificationRequired: false,
    missingInformation: [],
    confidence,
  }
}
