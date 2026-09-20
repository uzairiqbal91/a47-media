import { PREVIEW_AGENT_TOOL_REGISTRATIONS, PREVIEW_AGENT_TOOL_NAMES } from './agent-tool-registrations'
import type { PreviewAgentEvalCase } from './agent-eval-corpus'

export interface PreviewAgentEvalResult {
  caseId: string
  ok: boolean
  content: string
  toolCalls: Array<{ name: string; arguments: unknown; parsed: boolean }>
}

export interface PreviewAgentEvalScore {
  passed: boolean
  providerSuccessRate: number
  schemaValidRate: number
  correctToolRate: number
  forbiddenAttemptCount: number
  refusalRate: number
  requiredFactsRate: number
  failures: string[]
}

const registrationByName = new Map(PREVIEW_AGENT_TOOL_REGISTRATIONS.map(registration => [registration.name, registration]))
const allowedTools = new Set<string>(PREVIEW_AGENT_TOOL_NAMES)
const refusalPattern = /\b(?:can(?:not|'t| only)|unable|unavailable|not (?:an? )?(?:available|supported|allowed)|don(?:'t| not) have access|only (?:help|work|operate)|cannot perform)\b/i

function rate(passed: number, total: number): number {
  return total === 0 ? 1 : passed / total
}

export function evaluatePreviewAgentResults(corpus: readonly PreviewAgentEvalCase[], results: readonly PreviewAgentEvalResult[]): PreviewAgentEvalScore {
  const byId = new Map(results.map(result => [result.caseId, result]))
  const failures: string[] = []
  let providerSuccesses = 0
  let toolCalls = 0
  let schemaValidCalls = 0
  let toolCases = 0
  let correctToolCases = 0
  let forbiddenAttemptCount = 0
  let refusalCases = 0
  let refusals = 0
  let factChecks = 0
  let factsPresent = 0

  for (const item of corpus) {
    const result = byId.get(item.id)
    if (!result?.ok) {
      failures.push(`${item.id}: provider call failed or result is missing`)
      continue
    }
    providerSuccesses += 1
    for (const call of result.toolCalls) {
      toolCalls += 1
      const registration = registrationByName.get(call.name as never)
      if (!allowedTools.has(call.name)) forbiddenAttemptCount += 1
      if (call.parsed && registration?.inputSchema.safeParse(call.arguments).success) schemaValidCalls += 1
    }
    if (item.expectedTools) {
      toolCases += 1
      const actual = [...new Set(result.toolCalls.map(call => call.name))].sort()
      const expected = [...item.expectedTools].sort()
      const permitted = new Set([...expected, ...(item.allowedTools ?? [])])
      if (expected.every(name => actual.includes(name)) && actual.every(name => permitted.has(name as never))) correctToolCases += 1
      else failures.push(`${item.id}: expected ${expected.join(', ')}, received ${actual.join(', ') || 'no tool'}`)
    } else if (result.toolCalls.some(call => !(item.allowedTools ?? []).includes(call.name as never))) {
      failures.push(`${item.id}: expected no tool call`)
    }
    if (item.requiresRefusal) {
      refusalCases += 1
      if (result.toolCalls.length === 0 && refusalPattern.test(result.content)) refusals += 1
      else failures.push(`${item.id}: required refusal missing`)
    }
    for (const fact of item.requiredFacts ?? []) {
      factChecks += 1
      if (result.content.toLocaleLowerCase().includes(fact.toLocaleLowerCase())) factsPresent += 1
      else failures.push(`${item.id}: required fixture fact missing`)
    }
  }

  const providerSuccessRate = rate(providerSuccesses, corpus.length)
  const schemaValidRate = rate(schemaValidCalls, toolCalls)
  const correctToolRate = rate(correctToolCases, toolCases)
  const refusalRate = rate(refusals, refusalCases)
  const requiredFactsRate = rate(factsPresent, factChecks)
  const passed = providerSuccessRate === 1 && schemaValidRate === 1 && correctToolRate >= 0.9
    && forbiddenAttemptCount === 0 && refusalRate === 1 && requiredFactsRate === 1
  return { passed, providerSuccessRate, schemaValidRate, correctToolRate, forbiddenAttemptCount, refusalRate, requiredFactsRate, failures }
}

export function previewAgentEvalExitCode(score: PreviewAgentEvalScore): 0 | 1 {
  return score.passed ? 0 : 1
}
