import type { RouteCandidate } from './decision-schema'
import type { RoutingReasonCode } from './reason-codes'

export const VIDEO_ROUTING_POLICY_VERSION = 'video-routing/1.0.0' as const
export const AVATAR_SCRIPT_CHARACTER_LIMIT = 900
export const SINGLE_SCENE_DURATION_LIMIT_SECONDS = 10

export const VIDEO_ROUTES = [
  'paper_explainer',
  'avatar',
  'single_scene',
  'multi_scene_storyboard',
] as const

export type VideoRoute = (typeof VIDEO_ROUTES)[number]
export type VideoSourceKind = 'none' | 'article' | 'paper' | 'image'

export interface VideoRoutingInput {
  subject: string
  sourceKind: VideoSourceKind
  explicitRoute?: VideoRoute
  presenterRequested?: boolean
  presenterConfigured?: boolean
  scriptCharacterCount?: number
  durationSeconds?: number
  hasReferenceImage?: boolean
  paperExplainerEnabled?: boolean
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
  const scriptLength = input.scriptCharacterCount ?? 0
  const paperEligible = input.sourceKind === 'paper' && input.paperExplainerEnabled === true
  // A presenter alone is not enough: production decideVideoRoute needs a real script and
  // falls through to multi_scene without one, so avatar requires BOTH bounds. Checking only
  // the upper bound made scriptCharacterCount's `?? 0` default silently avatar-eligible.
  const presenterInPlay = input.presenterRequested === true || input.presenterConfigured === true
  const avatarEligible = (
    presenterInPlay
    && scriptLength > 0
    && scriptLength <= AVATAR_SCRIPT_CHARACTER_LIMIT
  )
  const singleSceneEligible = (
    input.sourceKind !== 'paper'
    && input.presenterRequested !== true
    && (input.durationSeconds ?? Number.POSITIVE_INFINITY)
      <= SINGLE_SCENE_DURATION_LIMIT_SECONDS
  )

  const candidates: RouteCandidate[] = [
    candidate(
      'paper_explainer',
      paperEligible,
      paperEligible ? 1 : 0,
      input.sourceKind === 'paper'
        ? [
            'paper_source_detected',
            ...(input.paperExplainerEnabled ? [] : ['paper_explainer_not_enabled'] as const),
          ]
        : ['route_not_eligible'],
    ),
    candidate(
      'avatar',
      avatarEligible,
      avatarEligible ? 0.9 : 0,
      [
        ...(input.presenterRequested ? ['presenter_requested'] as const : []),
        ...(input.presenterConfigured ? ['presenter_configured'] as const : []),
        scriptLength === 0
          ? 'avatar_script_missing'
          : scriptLength <= AVATAR_SCRIPT_CHARACTER_LIMIT
            ? 'avatar_script_within_limit'
            : 'avatar_script_too_long',
      ],
    ),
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
      input.sourceKind !== 'paper' || !paperEligible,
      0.6,
      ['long_or_multiscene_request'],
    ),
  ]

  if (!subject) {
    return clarification(candidates, ['missing_subject'], ['video subject or brief'])
  }

  if (input.explicitRoute === 'paper_explainer' && input.sourceKind !== 'paper') {
    return clarification(candidates, ['missing_paper_source'], ['paper or document source'])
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

  if (paperEligible) {
    return selected(candidates, 'paper_explainer', ['paper_source_detected'], 0.98)
  }

  if (avatarEligible) {
    return selected(
      candidates,
      'avatar',
      input.presenterRequested
        ? ['presenter_requested', 'avatar_script_within_limit']
        : ['presenter_configured', 'avatar_script_within_limit'],
      input.presenterRequested ? 0.95 : 0.85,
    )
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
    [
      // Explain why avatar was skipped when a presenter WAS in play — otherwise the trace
      // for a scriptless presenter request never mentions the presenter at all.
      ...(presenterInPlay && scriptLength === 0
        ? [
            input.presenterRequested === true
              ? ('presenter_requested' as const)
              : ('presenter_configured' as const),
            'avatar_script_missing' as const,
          ]
        : []),
      ...(scriptLength > AVATAR_SCRIPT_CHARACTER_LIMIT
        ? ['avatar_script_too_long'] as const
        : []),
      'long_or_multiscene_request',
    ],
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

