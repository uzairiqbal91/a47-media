import { z } from 'zod'

import { ROUTING_REASON_CODES } from './reason-codes'
import {
  VIDEO_ROUTES,
  evaluateVideoRoute,
  type VideoRoute,
  type VideoRoutingInput,
} from './video-routing-policy'

export const ROUTING_CORPUS_SCHEMA_VERSION = '1.0.0' as const

export const videoRoutingCaseSchema = z.object({
  id: z.string().trim().min(1).max(200),
  description: z.string().trim().min(1).max(500),
  input: z.object({
    subject: z.string(),
    sourceKind: z.enum(['none', 'article', 'paper', 'image']),
    explicitRoute: z.enum(VIDEO_ROUTES).optional(),
    presenterRequested: z.boolean().optional(),
    presenterConfigured: z.boolean().optional(),
    scriptCharacterCount: z.number().int().min(0).optional(),
    durationSeconds: z.number().positive().optional(),
    hasReferenceImage: z.boolean().optional(),
    paperExplainerEnabled: z.boolean().optional(),
  }),
  expected: z.object({
    acceptableRoutes: z.array(z.enum(VIDEO_ROUTES)),
    clarificationRequired: z.boolean(),
    requiredReasonCodes: z.array(z.enum(ROUTING_REASON_CODES)).default([]),
  }),
})

export const videoRoutingCorpusSchema = z.object({
  schemaVersion: z.literal(ROUTING_CORPUS_SCHEMA_VERSION),
  policyVersion: z.string().trim().min(1),
  cases: z.array(videoRoutingCaseSchema).min(1),
})

export type VideoRoutingCase = z.infer<typeof videoRoutingCaseSchema>
export type VideoRoutingCorpus = z.infer<typeof videoRoutingCorpusSchema>

export interface RoutingCaseResult {
  id: string
  passed: boolean
  routeCorrect: boolean
  clarificationCorrect: boolean
  reasonCodesCorrect: boolean
  selectedRoute: VideoRoute | null
}

export interface RoutingEvaluationReport {
  total: number
  passed: number
  failed: number
  routeAccuracy: number
  clarificationAccuracy: number
  reasonCodeAccuracy: number
  highConfidenceWrongRouteRate: number
  confusionMatrix: Record<string, Record<string, number>>
  cases: RoutingCaseResult[]
}

export function evaluateVideoRoutingCorpus(
  rawCorpus: VideoRoutingCorpus,
): RoutingEvaluationReport {
  const corpus = videoRoutingCorpusSchema.parse(rawCorpus)
  const confusionMatrix: Record<string, Record<string, number>> = {}
  let highConfidenceWrongRoutes = 0
  let highConfidenceSelections = 0

  const cases = corpus.cases.map((testCase): RoutingCaseResult => {
    const actual = evaluateVideoRoute(testCase.input as VideoRoutingInput)
    const routeCorrect = actual.selectedRoute === null
      ? testCase.expected.acceptableRoutes.length === 0
      : testCase.expected.acceptableRoutes.includes(actual.selectedRoute)
    const clarificationCorrect = (
      actual.clarificationRequired === testCase.expected.clarificationRequired
    )
    const reasonCodesCorrect = testCase.expected.requiredReasonCodes.every((code) =>
      actual.reasonCodes.includes(code),
    )

    const expectedKey = testCase.expected.clarificationRequired
      ? 'clarification'
      : testCase.expected.acceptableRoutes.join('|')
    const actualKey = actual.selectedRoute ?? 'clarification'
    confusionMatrix[expectedKey] ??= {}
    confusionMatrix[expectedKey][actualKey] = (
      confusionMatrix[expectedKey][actualKey] ?? 0
    ) + 1

    if (actual.confidence >= 0.9 && actual.selectedRoute !== null) {
      highConfidenceSelections += 1
      if (!routeCorrect) highConfidenceWrongRoutes += 1
    }

    return {
      id: testCase.id,
      passed: routeCorrect && clarificationCorrect && reasonCodesCorrect,
      routeCorrect,
      clarificationCorrect,
      reasonCodesCorrect,
      selectedRoute: actual.selectedRoute,
    }
  })

  const count = (predicate: (result: RoutingCaseResult) => boolean) =>
    cases.filter(predicate).length
  const ratio = (numerator: number, denominator: number) =>
    denominator === 0 ? 0 : numerator / denominator

  return {
    total: cases.length,
    passed: count((result) => result.passed),
    failed: count((result) => !result.passed),
    routeAccuracy: ratio(count((result) => result.routeCorrect), cases.length),
    clarificationAccuracy: ratio(
      count((result) => result.clarificationCorrect),
      cases.length,
    ),
    reasonCodeAccuracy: ratio(
      count((result) => result.reasonCodesCorrect),
      cases.length,
    ),
    highConfidenceWrongRouteRate: ratio(
      highConfidenceWrongRoutes,
      highConfidenceSelections,
    ),
    confusionMatrix,
    cases,
  }
}

