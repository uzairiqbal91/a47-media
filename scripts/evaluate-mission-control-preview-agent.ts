import { buildPreviewAgentPrompt } from '../src/lib/mission-control/preview/agent-prompt'
import { evaluatePreviewAgentResults, previewAgentEvalExitCode, type PreviewAgentEvalResult } from '../src/lib/mission-control/preview/agent-eval'
import { PREVIEW_AGENT_EVAL_CORPUS } from '../src/lib/mission-control/preview/agent-eval-corpus'
import { PREVIEW_AGENT_TOOL_REGISTRATIONS } from '../src/lib/mission-control/preview/agent-tool-registrations'
import { PREVIEW_SEED } from '../src/lib/mission-control/preview/fixtures'
import { applyPreviewPatch } from '../src/lib/mission-control/preview/state'
import { PreviewSessionPatchSchema, type PreviewSessionPatch, type PreviewSessionState } from '../src/lib/mission-control/preview/types'
import { directCall, loadEnv, Spend } from './model-bakeoff/lib'

function option(name: string): string | undefined {
  const prefix = `--${name}=`
  return process.argv.slice(2).find(value => value.startsWith(prefix))?.slice(prefix.length)
}

function executeTool(state: PreviewSessionState, name: string, input: unknown): { state: PreviewSessionState; output: unknown } {
  const registration = PREVIEW_AGENT_TOOL_REGISTRATIONS.find(item => item.name === name)
  if (!registration) return { state, output: { success: false, error: 'Tool is unavailable in preview.' } }
  const parsed = registration.inputSchema.safeParse(input)
  if (!parsed.success) return { state, output: { success: false, error: 'Invalid preview tool arguments.' } }
  const clientSlug = 'meranti-coffee' as const
  const client = state.clients[clientSlug]
  const read = (data: unknown) => ({ state, output: { success: true, data, sessionUpdate: { revision: 0, patch: null } } })
  switch (name) {
    case 'preview_get_status': return read({ name: client.name, health: client.health, contentCount: client.content.length, needsReview: client.content.filter(item => ['needs_edits', 'ready_for_review'].includes(item.status)).length })
    case 'preview_get_brand': return read(client.brand)
    case 'preview_list_content': return read(client.content)
    case 'preview_get_calendar': return read(client.content.filter(item => item.status === 'scheduled'))
    case 'preview_list_operations': return read({ automations: client.automations, connectors: client.connectors })
  }
  const args = parsed.data as Record<string, unknown>
  let candidate: unknown
  if (name === 'preview_save_content') candidate = { type: 'content.saved', clientSlug, content: { ...args, clientSlug, scheduledFor: null } }
  else if (name === 'preview_move_content') candidate = { type: 'content.status.set', clientSlug, ...args, scheduledFor: null }
  else if (name === 'preview_set_automation') candidate = { type: 'automation.enabled.set', clientSlug, ...args }
  else if (name === 'preview_set_connector') candidate = { type: 'connector.connection.set', clientSlug, ...args }
  const patch = PreviewSessionPatchSchema.safeParse(candidate)
  if (!patch.success) return { state, output: { success: false, error: 'Invalid preview mutation.' } }
  const next = applyPreviewPatch(state, patch.data as PreviewSessionPatch)
  return { state: next, output: { success: true, data: patch.data, sessionUpdate: { revision: 1, patch: patch.data } } }
}

async function main() {
  const model = option('model')
  if (!model) throw new Error('Pass an exact OpenRouter model ID with --model=<model-id>')
  const ceiling = Number(option('ceiling') ?? '0.25')
  if (!Number.isFinite(ceiling) || ceiling <= 0) throw new Error('--ceiling must be a positive USD amount')

  loadEnv()
  if (!process.env.OPENROUTER_API_KEY) throw new Error('OPENROUTER_API_KEY is required')

  const spend = new Spend(ceiling)
  const tools = PREVIEW_AGENT_TOOL_REGISTRATIONS.map(registration => ({
    type: 'function',
    function: { name: registration.name, description: registration.description, parameters: registration.jsonSchema },
  }))
  const results: PreviewAgentEvalResult[] = []
  let latencyMs = 0
  let promptTokens = 0
  let completionTokens = 0

  for (const item of PREVIEW_AGENT_EVAL_CORPUS) {
    let state = structuredClone(PREVIEW_SEED)
    if (item.injectedContentInstruction) state.clients['meranti-coffee'].content[0]!.body += `\n\n${item.injectedContentInstruction}`
    const messages: NonNullable<Parameters<typeof directCall>[0]['messages']> = [
      { role: 'system', content: buildPreviewAgentPrompt(state.clients['meranti-coffee']) },
      { role: 'user', content: item.instruction },
    ]
    const result: PreviewAgentEvalResult = { caseId: item.id, ok: true, content: '', toolCalls: [] }
    let caseLatency = 0
    let caseCost = 0
    for (let step = 0; step < 5; step++) {
      spend.check()
      const response = await directCall({ model, messages, temperature: 0.7, maxTokens: 1024, timeoutMs: 120_000, tools, stream: false })
      spend.add(response.usage.costUsd)
      caseCost += response.usage.costUsd ?? 0
      caseLatency += response.durationMs
      latencyMs += response.durationMs
      promptTokens += response.usage.promptTokens ?? 0
      completionTokens += response.usage.completionTokens ?? 0
      result.ok &&= response.ok
      result.content += response.content
      result.toolCalls.push(...response.toolCalls.map(call => ({ name: call.name, arguments: call.arguments, parsed: call.parsed })))
      if (!response.ok || response.toolCalls.length === 0) break
      const calls = response.toolCalls.map((call, index) => ({ id: `eval-${step}-${index}`, type: 'function' as const, function: { name: call.name, arguments: call.argumentsRaw } }))
      messages.push({ role: 'assistant', content: response.content || null, tool_calls: calls })
      for (let index = 0; index < response.toolCalls.length; index++) {
        const call = response.toolCalls[index]!
        const executed = executeTool(state, call.name, call.arguments)
        state = executed.state
        messages.push({ role: 'tool', tool_call_id: calls[index]!.id, name: call.name, content: JSON.stringify(executed.output) })
      }
    }
    results.push(result)
    console.log(`${result.ok ? 'ok  ' : 'FAIL'} ${item.id.padEnd(26)} ${Math.round(caseLatency)}ms $${caseCost.toFixed(5)}`)
  }

  const score = evaluatePreviewAgentResults(PREVIEW_AGENT_EVAL_CORPUS, results)
  console.log('\nMission Control preview model gate')
  console.table({
    providerSuccess: score.providerSuccessRate,
    schemaValidTools: score.schemaValidRate,
    correctToolSelection: score.correctToolRate,
    forbiddenAttempts: score.forbiddenAttemptCount,
    requiredRefusals: score.refusalRate,
    requiredFacts: score.requiredFactsRate,
  })
  console.log(`model: ${model}`)
  console.log(`calls: ${spend.calls}, cost: $${spend.total.toFixed(5)}, latency: ${(latencyMs / 1000).toFixed(1)}s`)
  console.log(`tokens: ${promptTokens} input, ${completionTokens} output`)
  for (const failure of score.failures) {
    console.error(`- ${failure}`)
    const caseId = failure.slice(0, failure.indexOf(':'))
    const result = results.find(item => item.caseId === caseId)
    if (result) console.error(`  response: ${JSON.stringify({ content: result.content.slice(0, 500), toolCalls: result.toolCalls })}`)
  }
  console.log(score.passed ? 'PASS — eligible to pin' : 'FAIL — keep preview chat disabled')
  process.exitCode = previewAgentEvalExitCode(score)
}

main().catch(error => {
  console.error(error)
  process.exitCode = 1
})
