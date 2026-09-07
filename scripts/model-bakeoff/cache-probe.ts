/**
 * ENG-571 — is the agent chat's repeated prefix cacheable, and what would that save?
 *
 *   npx tsx -r ./scripts/model-bakeoff/server-only-shim.cjs scripts/model-bakeoff/cache-probe.ts \
 *     [--models=a,b] [--ceiling=4]
 *
 * WHY THIS IS SEPARATE FROM THE MODEL SWAP. OpenRouter's activity export says the newsroom's
 * Claude Sonnet 4.5 traffic had **0 cached tokens of 138M prompt tokens** in the 30 days to
 * 2026-09-07. The agent chat re-sends the same ~15-20k-token prefix — system brief plus 21 tool
 * schemas — on every step, and the median turn is 4 steps. If that prefix caches, the saving is
 * available WITHOUT changing model, and it changes the arithmetic of which model is cheapest.
 *
 * Providers differ in how caching is asked for, so the probe measures rather than assumes:
 *   · Anthropic — explicit `cache_control: {type:'ephemeral'}` breakpoints. Cache write costs 1.25×
 *     input, cache read 0.1×.
 *   · OpenAI / Google / others — automatic above a minimum prefix length; nothing to send.
 *
 * The probe sends the SAME prompt three times per model: once cold (no breakpoints), then twice
 * more with breakpoints where the provider takes them. A cache hit shows up as
 * `usage.prompt_tokens_details.cached_tokens` on the third call, and the cost difference between
 * call 1 and call 3 is the per-step saving.
 *
 * Writes `scripts/test-output/bakeoff/cache-probe.json`.
 */
import { loadEnv, arg, outPath, Spend, supabase, writeJson } from './lib'
import { AGENT_TOOL_DEFINITIONS } from '../../src/lib/agent/tool-registry'
import { buildAgentSystemPrompt } from '../../src/lib/agent/workspace-context'
import { loadEnabledTools, toolDefinitionsFor } from '../../src/lib/agent/tool-policy'

const DEFAULT_MODELS = [
  'anthropic/claude-sonnet-4.5',
  'anthropic/claude-sonnet-5',
  'openai/gpt-5.6-sol',
  'google/gemini-3.8-flash',
  'x-ai/grok-4.6',
]

/** Anthropic caches the prefix up to a breakpoint; everything else ignores the field. */
const ANTHROPIC = /^anthropic\//

interface ProbeCall {
  round: number
  cacheControl: boolean
  ok: boolean
  error: string | null
  durationMs: number
  promptTokens: number | null
  cachedTokens: number | null
  completionTokens: number | null
  costUsd: number | null
}

async function call(model: string, system: string, tools: unknown[], user: string, cacheControl: boolean): Promise<ProbeCall & { round: number }> {
  const systemMessage = cacheControl && ANTHROPIC.test(model)
    ? { role: 'system', content: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }] }
    : { role: 'system', content: system }
  const started = performance.now()
  let response: Response
  let text: string
  try {
    response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': 'https://a47media.com/bakeoff',
        'X-Title': 'ENG-571 cache probe',
      },
      body: JSON.stringify({
        model,
        messages: [systemMessage, { role: 'user', content: user }],
        tools,
        temperature: 0.7,
        max_tokens: 256,
        usage: { include: true },
      }),
      signal: AbortSignal.timeout(180_000),
    })
    text = await response.text()
  } catch (error) {
    // One model timing out must not end the probe and lose the rounds already paid for.
    return {
      round: 0, cacheControl, ok: false,
      error: error instanceof Error ? error.message.split('\n')[0] : String(error),
      durationMs: performance.now() - started,
      promptTokens: null, cachedTokens: null, completionTokens: null, costUsd: null,
    }
  }
  const durationMs = performance.now() - started
  let data: {
    error?: { message?: string } | string
    usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number; prompt_tokens_details?: { cached_tokens?: number } }
  }
  try {
    data = JSON.parse(text)
  } catch {
    return { round: 0, cacheControl, ok: false, error: text.slice(0, 200), durationMs, promptTokens: null, cachedTokens: null, completionTokens: null, costUsd: null }
  }
  if (!response.ok || data.error) {
    const message = typeof data.error === 'string' ? data.error : data.error?.message ?? `HTTP ${response.status}`
    return { round: 0, cacheControl, ok: false, error: message.slice(0, 200), durationMs, promptTokens: null, cachedTokens: null, completionTokens: null, costUsd: null }
  }
  const u = data.usage ?? {}
  return {
    round: 0,
    cacheControl,
    ok: true,
    error: null,
    durationMs,
    promptTokens: u.prompt_tokens ?? null,
    cachedTokens: u.prompt_tokens_details?.cached_tokens ?? 0,
    completionTokens: u.completion_tokens ?? null,
    costUsd: u.cost ?? null,
  }
}

async function main(): Promise<void> {
  loadEnv()
  const models = arg('models')?.split(',').map((s) => s.trim()).filter(Boolean) ?? DEFAULT_MODELS
  const spend = new Spend(Number(arg('ceiling') ?? 4))
  const sb = supabase()

  // A real workspace's real brief, so the prefix is the one production actually re-sends.
  const { data: task } = await sb
    .from('agent_tasks')
    .select('workspace_id, triggered_by, input')
    .eq('trigger_type', 'chat').eq('status', 'completed')
    .order('created_at', { ascending: false }).limit(1).single()
  if (!task) throw new Error('no completed chat task to take a brief from')
  const row = task as { workspace_id: string; triggered_by: string; input: { message?: string } }
  const [system, enabled] = await Promise.all([
    buildAgentSystemPrompt(row.workspace_id, row.triggered_by, sb),
    loadEnabledTools(row.workspace_id, sb),
  ])
  const tools = toolDefinitionsFor(enabled).map((t) => ({
    type: 'function' as const,
    function: { name: t.function.name, description: t.function.description, parameters: t.function.parameters },
  }))
  const user = row.input?.message ?? 'What should we publish today?'
  const toolChars = JSON.stringify(tools).length
  console.log(`[cache-probe] brief: ${system.length} chars system + ${toolChars} chars of ${tools.length}/${AGENT_TOOL_DEFINITIONS.length} tool schemas`)

  const results: Array<{ model: string; calls: ProbeCall[]; verdict: string; savingPerStep: number | null; savingPct: number | null }> = []
  for (const model of models) {
    const calls: ProbeCall[] = []
    // Round 1 cold, no breakpoint — today's behaviour.
    calls.push({ ...(await call(model, system, tools, user, false)), round: 1 })
    // Rounds 2 and 3 with a breakpoint: 2 writes the cache, 3 should read it.
    calls.push({ ...(await call(model, system, tools, user, true)), round: 2 })
    await new Promise((r) => setTimeout(r, 2_000))
    calls.push({ ...(await call(model, system, tools, user, true)), round: 3 })
    for (const c of calls) spend.add(c.costUsd)

    const cold = calls[0]!
    const warm = calls[2]!
    const hit = (warm.cachedTokens ?? 0) > 0
    const saving = hit && cold.costUsd !== null && warm.costUsd !== null ? cold.costUsd - warm.costUsd : null
    results.push({
      model,
      calls,
      verdict: !warm.ok ? `error: ${warm.error}` : hit ? `cache HIT (${warm.cachedTokens} of ${warm.promptTokens} prompt tokens)` : 'no cached tokens reported',
      savingPerStep: saving,
      savingPct: saving !== null && cold.costUsd ? saving / cold.costUsd : null,
    })
    const r = results[results.length - 1]!
    console.log(`  ${model.padEnd(30)} ${r.verdict.padEnd(46)} ${r.savingPct === null ? '' : `saves ${Math.round(r.savingPct * 100)}%/step`}`)
  }

  writeJson(outPath('cache-probe.json'), {
    generatedAt: new Date().toISOString(),
    systemChars: system.length,
    toolChars,
    toolCount: tools.length,
    spendUsd: Math.round(spend.total * 1_000) / 1_000,
    results,
  })
  console.log(`[cache-probe] spend $${spend.total.toFixed(3)} → ${outPath('cache-probe.json')}`)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
