import type { RouteCandidate } from './decision-schema'
import type { RoutingReasonCode } from './reason-codes'

export const MEDIA_ROUTING_POLICY_VERSION = 'media-routing/1.1.0' as const

export const MEDIA_ROUTES = ['text', 'carousel', 'image', 'audio', 'video'] as const
export type MediaRoute = (typeof MEDIA_ROUTES)[number]

export interface MediaRoutingInput {
  subject: string
  explicitRoute?: MediaRoute
  writtenContentRequested?: boolean
  videoScriptRequested?: boolean
  multiSlideRequested?: boolean
  singleGraphicRequested?: boolean
  audioRequested?: boolean
  actualVideoRequested?: boolean
  targetSlides?: number
  hasReferenceImage?: boolean
  allowTextDefault?: boolean
}

export interface MediaRoutingResult {
  policyVersion: typeof MEDIA_ROUTING_POLICY_VERSION
  selectedRoute: MediaRoute | null
  toolName: 'generate_full_pipeline' | 'generate_video' | null
  toolModality: Exclude<MediaRoute, 'video'> | null
  candidates: RouteCandidate[]
  reasonCodes: RoutingReasonCode[]
  clarificationRequired: boolean
  missingInformation: string[]
  confidence: number
}

const ROUTE_REASON: Record<MediaRoute, RoutingReasonCode> = {
  text: 'written_content_requested',
  carousel: 'multi_slide_requested',
  image: 'single_graphic_requested',
  audio: 'spoken_audio_requested',
  video: 'actual_video_requested',
}

export function evaluateMediaRoute(input: MediaRoutingInput): MediaRoutingResult {
  const subject = input.subject.trim()
  const signalledRoutes = new Set<MediaRoute>()

  if (input.writtenContentRequested || input.videoScriptRequested) signalledRoutes.add('text')
  // ENG-708 — an explicit slide count of any size is a carousel ask ("a 1-slide carousel"); a
  // single picture with no slide vocabulary is a Graphic (`image`).
  if (input.multiSlideRequested || (input.targetSlides ?? 0) >= 1) signalledRoutes.add('carousel')
  if (input.singleGraphicRequested) signalledRoutes.add('image')
  if (input.audioRequested) signalledRoutes.add('audio')
  if (input.actualVideoRequested) signalledRoutes.add('video')

  const candidates = MEDIA_ROUTES.map((route): RouteCandidate => ({
    route,
    eligible: true,
    score: scoreRoute(route, input, signalledRoutes),
    reasonCodes: candidateReasons(route, input, signalledRoutes),
  }))

  if (!subject) {
    return clarification(candidates, ['missing_subject'], ['production subject or brief'])
  }

  if (input.explicitRoute) {
    return selected(
      candidates,
      input.explicitRoute,
      ['explicit_media_requested', ROUTE_REASON[input.explicitRoute]],
      1,
    )
  }

  if (signalledRoutes.size > 1) {
    return clarification(
      candidates,
      ['conflicting_media_signals'],
      ['one intended output format'],
    )
  }

  const [signalledRoute] = signalledRoutes
  if (signalledRoute) {
    const reasons: RoutingReasonCode[] = [ROUTE_REASON[signalledRoute]]
    if (input.videoScriptRequested) reasons.unshift('written_video_script_requested')
    return selected(candidates, signalledRoute, reasons, confidenceFor(signalledRoute, input))
  }

  if (input.allowTextDefault) {
    return selected(candidates, 'text', ['text_default_applied'], 0.7)
  }

  return clarification(candidates, ['missing_output_format'], ['output format'])
}

function scoreRoute(
  route: MediaRoute,
  input: MediaRoutingInput,
  signalledRoutes: ReadonlySet<MediaRoute>,
): number {
  if (input.explicitRoute === route) return 1
  if (signalledRoutes.has(route)) return confidenceFor(route, input)
  if (route === 'text' && input.allowTextDefault) return 0.7
  return 0
}

function candidateReasons(
  route: MediaRoute,
  input: MediaRoutingInput,
  signalledRoutes: ReadonlySet<MediaRoute>,
): RoutingReasonCode[] {
  const reasons: RoutingReasonCode[] = []
  if (input.explicitRoute === route) reasons.push('explicit_media_requested')
  if (signalledRoutes.has(route)) reasons.push(ROUTE_REASON[route])
  if (route === 'text' && input.videoScriptRequested) {
    reasons.unshift('written_video_script_requested')
  }
  if (route === 'carousel' && (input.targetSlides ?? 0) > 1) {
    reasons.push('multi_slide_requested')
  }
  if (input.hasReferenceImage && (route === 'carousel' || route === 'image' || route === 'video')) {
    reasons.push('reference_image_supplied')
  }
  if (route === 'text' && input.allowTextDefault && reasons.length === 0) {
    reasons.push('text_default_applied')
  }
  return [...new Set(reasons)]
}

function confidenceFor(route: MediaRoute, input: MediaRoutingInput): number {
  if (route === 'carousel' && (input.targetSlides ?? 0) > 1) return 0.98
  if (route === 'text' && input.videoScriptRequested) return 0.98
  return 0.95
}

function clarification(
  candidates: RouteCandidate[],
  reasonCodes: RoutingReasonCode[],
  missingInformation: string[],
): MediaRoutingResult {
  return {
    policyVersion: MEDIA_ROUTING_POLICY_VERSION,
    selectedRoute: null,
    toolName: null,
    toolModality: null,
    candidates,
    reasonCodes,
    clarificationRequired: true,
    missingInformation,
    confidence: 1,
  }
}

function selected(
  candidates: RouteCandidate[],
  selectedRoute: MediaRoute,
  reasonCodes: RoutingReasonCode[],
  confidence: number,
): MediaRoutingResult {
  return {
    policyVersion: MEDIA_ROUTING_POLICY_VERSION,
    selectedRoute,
    toolName: selectedRoute === 'video' ? 'generate_video' : 'generate_full_pipeline',
    toolModality: selectedRoute === 'video' ? null : selectedRoute,
    candidates,
    reasonCodes,
    clarificationRequired: false,
    missingInformation: [],
    confidence,
  }
}
