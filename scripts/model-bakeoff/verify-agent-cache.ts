/**
 * ENG-571 — prove the cache breakpoint survives the REAL agent path, not just a unit test.
 *
 *   npx tsx -r ./scripts/model-bakeoff/server-only-shim.cjs scripts/model-bakeoff/verify-agent-cache.ts
 *
 * The unit tests pin what `withCacheBreakpoint` does to a request body. They cannot show that the
 * AI SDK's openai-compatible provider still sends a valid request afterwards, nor that OpenRouter
 * answers with `cached_tokens`. Both are things only a live call can settle, and both are load
 * bearing: the breakpoint sits on the request path of every chat turn.
 *
 * So this drives `createOpenRouterWorkflowModel` — the exact object `agent-turn.ts` builds — with a
 * real workspace brief and the real tool schemas, twice with caching and twice without, and reads
 * the usage meter's own tap for what the gateway reported.
 */
import { loadEnv, supabase } from './lib'
import { createOpenRouterWorkflowModel } from '../../src/lib/ai/openrouter-workflow-model'
import { onAiUsage, type AiUsageEvent } from '../../src/lib/ai/usage-meter'
import { buildAgentSystemPrompt } from '../../src/lib/agent/workspace-context'
import { loadEnabledTools, toolDefinitionsFor } from '../../src/lib/agent/tool-policy'

const MODEL = 'anthropic/claude-sonnet-4.5'

async function main(): Promise<void> {
  loadEnv()
  const sb = supabase()
  const { data } = await sb
    .from('agent_tasks')
    .select('workspace_id, triggered_by, input')
    .eq('trigger_type', 'chat').eq('status', 'completed')
    .order('created_at', { ascending: false }).limit(1).single()
  const task = data as { workspace_id: string; triggered_by: string; input: { message?: string } }
  const [system, enabled] = await Promise.all([
    buildAgentSystemPrompt(task.workspace_id, task.triggered_by, sb),
    loadEnabledTools(task.workspace_id, sb),
  ])
  const tools = toolDefinitionsFor(enabled)
  console.log(`[verify] brief ${system.length} chars, ${tools.length} tools`)

  const events: AiUsageEvent[] = []
  const off = onAiUsage((e) => events.push(e))

  const call = async (cachePrompt: boolean, round: number) => {
    const model = createOpenRouterWorkflowModel(MODEL, {
      cachePrompt,
      meter: { tag: `verify.cache.${cachePrompt ? 'on' : 'off'}`, workspaceId: task.workspace_id },
    })
    const before = events.length
    await model.doGenerate({
      prompt: [
        { role: 'system', content: system },
        { role: 'user', content: [{ type: 'text', text: task.input?.message ?? 'What should we publish today?' }] },
      ],
      tools: tools.map((t) => ({
        type: 'function' as const,
        name: t.function.name,
        description: t.function.description,
        inputSchema: t.function.parameters,
      })),
      maxOutputTokens: 128,
      temperature: 0.7,
    } as never)
    const event = events[before]
    console.log(
      `  cache=${cachePrompt ? 'ON ' : 'off'} round ${round}: `
      + `${event?.promptTokens ?? '?'} prompt, ${event?.cachedTokens ?? 0} cached, `
      + `$${(event?.costUsd ?? 0).toFixed(6)}, ${Math.round(event?.durationMs ?? 0)}ms`,
    )
    return event
  }

  // Two rounds each: the first writes the cache, the second should read it.
  const offA = await call(false, 1)
  const offB = await call(false, 2)
  const onA = await call(true, 1)
  await new Promise((r) => setTimeout(r, 3_000))
  const onB = await call(true, 2)
  off()

  const uncachedCost = offB?.costUsd ?? null
  const cachedCost = onB?.costUsd ?? null
  const hit = (onB?.cachedTokens ?? 0) > 0
  console.log('')
  console.log(`[verify] cache hit through the real agent path: ${hit ? 'YES' : 'NO'}`)
  if (hit && uncachedCost && cachedCost) {
    console.log(`[verify] repeated step: $${uncachedCost.toFixed(6)} -> $${cachedCost.toFixed(6)} `
      + `(${Math.round((1 - cachedCost / uncachedCost) * 100)}% cut)`)
  }
  if (!hit) {
    console.log('[verify] ⚠ no cached tokens reported — do NOT ship the breakpoint on this evidence')
    process.exitCode = 1
  }
  // The un-cached arm is the control: if IT reports cached tokens, the provider is caching on its
  // own and the breakpoint is not what is being measured.
  if ((offB?.cachedTokens ?? 0) > 0) {
    console.log(`[verify] ⚠ control arm also cached (${offB?.cachedTokens}) — the saving is not attributable to the breakpoint`)
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
