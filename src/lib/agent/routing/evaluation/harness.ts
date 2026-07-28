import type { VideoRoute } from '@/lib/agent/video/route-video'

import { evaluateVideoRoutePolicy } from '../video-route-policy'
import {
  VIDEO_ROUTING_CORPUS_V1,
  corpusCaseToPolicyInput,
  type RoutingCorpusCase,
} from './corpus-v1'

export interface RoutingEvaluationCaseResult {
  caseId: string
  expectedRoute: VideoRoute
  actualRoute: VideoRoute
  routeCorrect: boolean
  clarificationExpected: boolean
  clarificationCorrect: boolean
  reasonCodesValid: boolean
  evidenceGrounded: boolean
  confidence: number
  highConfidenceWrong: boolean
  missingReasonCodes: string[]
  missingEvidenceSignals: string[]
}

export interface RoutingEvaluationReport {
  corpusVersion: 'v1'
  policyVersion: string
  totalCases: number
  routeAccuracy: number
  clarificationAccuracy: number
  highConfidenceWrongRouteRate: number
  reasonCodeValidityRate: number
  evidenceGroundingRate: number
  confusionMatrix: Record<VideoRoute, Record<VideoRoute, number>>
  caseResults: RoutingEvaluationCaseResult[]
}

const HIGH_CONFIDENCE_THRESHOLD = 0.85

function initMatrix(): Record<VideoRoute, Record<VideoRoute, number>> {
  return {
    avatar: { avatar: 0, single_scene: 0, multi_scene: 0 },
    single_scene: { avatar: 0, single_scene: 0, multi_scene: 0 },
    multi_scene: { avatar: 0, single_scene: 0, multi_scene: 0 },
  }
}

function routeMatches(caseItem: RoutingCorpusCase, actualRoute: VideoRoute): boolean {
  if (caseItem.acceptableRoutes && caseItem.acceptableRoutes.length > 0) {
    return caseItem.acceptableRoutes.includes(actualRoute)
  }
  return caseItem.expectedRoute === actualRoute
}

export function evaluateRoutingCorpus(
  corpus: RoutingCorpusCase[] = VIDEO_ROUTING_CORPUS_V1,
): RoutingEvaluationReport {
  const confusionMatrix = initMatrix()
  const caseResults: RoutingEvaluationCaseResult[] = []

  for (const caseItem of corpus) {
    const decision = evaluateVideoRoutePolicy(corpusCaseToPolicyInput(caseItem.input))
    const actualRoute = decision.selectedRoute
    const routeCorrect = routeMatches(caseItem, actualRoute)
    const clarificationExpected = caseItem.expectsClarification === true
    const clarificationCorrect = clarificationExpected
      ? decision.needsClarification
      : !decision.needsClarification

    const requiredReasonCodes = caseItem.requiredReasonCodes ?? []
    const missingReasonCodes = requiredReasonCodes.filter(
      (code) => !decision.reasonCodes.includes(code as typeof decision.reasonCodes[number]),
    )
    const reasonCodesValid = missingReasonCodes.length === 0

    const requiredEvidence = caseItem.evidenceSignals ?? []
    const signalSet = new Set(decision.evidence.map((item) => item.signal))
    const missingEvidenceSignals = requiredEvidence.filter((signal) => !signalSet.has(signal))
    const evidenceGrounded = missingEvidenceSignals.length === 0

    const highConfidenceWrong =
      decision.confidence >= HIGH_CONFIDENCE_THRESHOLD && !routeCorrect

    confusionMatrix[caseItem.expectedRoute][actualRoute] += 1
    caseResults.push({
      caseId: caseItem.id,
      expectedRoute: caseItem.expectedRoute,
      actualRoute,
      routeCorrect,
      clarificationExpected,
      clarificationCorrect,
      reasonCodesValid,
      evidenceGrounded,
      confidence: decision.confidence,
      highConfidenceWrong,
      missingReasonCodes,
      missingEvidenceSignals,
    })
  }

  const totalCases = caseResults.length
  const routeCorrectCount = caseResults.filter((result) => result.routeCorrect).length
  const clarificationCases = caseResults.filter((result) => result.clarificationExpected)
  const clarificationCorrectCount = clarificationCases.filter((result) => result.clarificationCorrect).length
  const highConfidenceWrongCount = caseResults.filter((result) => result.highConfidenceWrong).length
  const reasonCodeValidCount = caseResults.filter((result) => result.reasonCodesValid).length
  const evidenceGroundedCount = caseResults.filter((result) => result.evidenceGrounded).length

  return {
    corpusVersion: 'v1',
    policyVersion: decisionPolicyVersion(caseResults),
    totalCases,
    routeAccuracy: routeCorrectCount / totalCases,
    clarificationAccuracy: clarificationCases.length === 0
      ? 1
      : clarificationCorrectCount / clarificationCases.length,
    highConfidenceWrongRouteRate: highConfidenceWrongCount / totalCases,
    reasonCodeValidityRate: reasonCodeValidCount / totalCases,
    evidenceGroundingRate: evidenceGroundedCount / totalCases,
    confusionMatrix,
    caseResults,
  }
}

function decisionPolicyVersion(_caseResults: RoutingEvaluationCaseResult[]): string {
  const sample = evaluateVideoRoutePolicy({
    videoConfig: { presenterAvatarId: null, voiceSlug: null },
  })
  return sample.policyVersion
}

export function compareRoutingReports(
  baseline: RoutingEvaluationReport,
  candidate: RoutingEvaluationReport,
): Readonly<{
  routeAccuracyDelta: number
  clarificationAccuracyDelta: number
  highConfidenceWrongRouteRateDelta: number
}> {
  return {
    routeAccuracyDelta: candidate.routeAccuracy - baseline.routeAccuracy,
    clarificationAccuracyDelta: candidate.clarificationAccuracy - baseline.clarificationAccuracy,
    highConfidenceWrongRouteRateDelta:
      candidate.highConfidenceWrongRouteRate - baseline.highConfidenceWrongRouteRate,
  }
}
