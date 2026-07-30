import { z } from 'zod'

import { ROUTING_REASON_CODES } from './reason-codes'
import {
  MEDIA_ROUTES,
  evaluateMediaRoute,
  type MediaRoute,
  type MediaRoutingInput,
} from './media-routing-policy'

export const MEDIA_ROUTING_CORPUS_SCHEMA_VERSION = '1.0.0' as const

export const mediaRoutingCaseSchema = z.object({
  id: z.string().trim().min(1).max(200),
  description: z.string().trim().min(1).max(500),
  tags: z.array(z.enum([
    'clear',
    'ambiguous',
    'follow_up',
    'format_confusion',
    'reference_asset',
  ])).min(1),
  conversation: z.array(z.object({
    role: z.enum(['user', 'assistant']),
    content: z.string().trim().min(1).max(10_000),
  })).min(1),
  input: z.object({
    subject: z.string(),
    explicitRoute: z.enum(MEDIA_ROUTES).optional(),
    writtenContentRequested: z.boolean().optional(),
    videoScriptRequested: z.boolean().optional(),
    multiSlideRequested: z.boolean().optional(),
    singleGraphicRequested: z.boolean().optional(),
    audioRequested: z.boolean().optional(),
    actualVideoRequested: z.boolean().optional(),
    targetSlides: z.number().int().positive().optional(),
    hasReferenceImage: z.boolean().optional(),
    allowTextDefault: z.boolean().optional(),
  }),
  expected: z.object({
    acceptableRoutes: z.array(z.enum(MEDIA_ROUTES)),
    toolName: z.enum(['generate_full_pipeline', 'generate_video']).nullable(),
    clarificationRequired: z.boolean(),
    requiredReasonCodes: z.array(z.enum(ROUTING_REASON_CODES)).default([]),
  }),
})

export const mediaRoutingCorpusSchema = z.object({
  schemaVersion: z.literal(MEDIA_ROUTING_CORPUS_SCHEMA_VERSION),
  policyVersion: z.string().trim().min(1),
  cases: z.array(mediaRoutingCaseSchema).min(1),
})

export type MediaRoutingCorpus = z.infer<typeof mediaRoutingCorpusSchema>

export interface MediaRoutingCaseResult {
  id: string
  passed: boolean
  routeCorrect: boolean
  toolCorrect: boolean
  clarificationCorrect: boolean
  reasonCodesCorrect: boolean
  selectedRoute: MediaRoute | null
}

export interface MediaRoutingEvaluationReport {
  total: number
  passed: number
  failed: number
  routeAccuracy: number
  toolAccuracy: number
  clarificationAccuracy: number
  reasonCodeAccuracy: number
  highConfidenceWrongRouteRate: number
  confusionMatrix: Record<string, Record<string, number>>
  accuracyByTag: Record<string, number>
  cases: MediaRoutingCaseResult[]
}

export function evaluateMediaRoutingCorpus(
  rawCorpus: MediaRoutingCorpus,
): MediaRoutingEvaluationReport {
  const corpus = mediaRoutingCorpusSchema.parse(rawCorpus)
  const confusionMatrix: Record<string, Record<string, number>> = {}
  let highConfidenceWrongRoutes = 0
  let highConfidenceSelections = 0

  const cases = corpus.cases.map((testCase): MediaRoutingCaseResult => {
    const actual = evaluateMediaRoute(testCase.input as MediaRoutingInput)
    const routeCorrect = actual.selectedRoute === null
      ? testCase.expected.acceptableRoutes.length === 0
      : testCase.expected.acceptableRoutes.includes(actual.selectedRoute)
    const toolCorrect = actual.toolName === testCase.expected.toolName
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
      passed: routeCorrect && toolCorrect && clarificationCorrect && reasonCodesCorrect,
      routeCorrect,
      toolCorrect,
      clarificationCorrect,
      reasonCodesCorrect,
      selectedRoute: actual.selectedRoute,
    }
  })

  const count = (predicate: (result: MediaRoutingCaseResult) => boolean) =>
    cases.filter(predicate).length
  const ratio = (numerator: number, denominator: number) =>
    denominator === 0 ? 0 : numerator / denominator
  const resultsById = new Map(cases.map((result) => [result.id, result]))
  const tags = [...new Set(corpus.cases.flatMap((testCase) => testCase.tags))]
  const accuracyByTag = Object.fromEntries(tags.map((tag) => {
    const taggedCases = corpus.cases.filter((testCase) => testCase.tags.includes(tag))
    const passed = taggedCases.filter(
      (testCase) => resultsById.get(testCase.id)?.passed === true,
    ).length
    return [tag, ratio(passed, taggedCases.length)]
  }))

  return {
    total: cases.length,
    passed: count((result) => result.passed),
    failed: count((result) => !result.passed),
    routeAccuracy: ratio(count((result) => result.routeCorrect), cases.length),
    toolAccuracy: ratio(count((result) => result.toolCorrect), cases.length),
    clarificationAccuracy: ratio(
      count((result) => result.clarificationCorrect),
      cases.length,
    ),
    reasonCodeAccuracy: ratio(count((result) => result.reasonCodesCorrect), cases.length),
    highConfidenceWrongRouteRate: ratio(
      highConfidenceWrongRoutes,
      highConfidenceSelections,
    ),
    confusionMatrix,
    accuracyByTag,
    cases,
  }
}
