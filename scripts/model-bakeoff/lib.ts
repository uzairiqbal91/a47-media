/**
 * ENG-571 — model bake-off harness: the shared plumbing.
 *
 * Every job in `./jobs/*` replays REAL production prompts through a list of candidate models and
 * records, per item × model: wall-clock latency (and time-to-first-token where streamed), tokens,
 * OpenRouter's own cost figure, finish reason, and the raw output for the quality judge.
 *
 * Two ways a job calls a model:
 *   1. `directCall` — the harness builds the exact request itself (agent chat step, the writer,
 *      the utility prompts). Timing is bracketed around the fetch.
 *   2. `captureUsage` — the job calls the PRODUCTION function (`checkGuidelineCompliance`,
 *      `checkClaims`, `judgeGrounded`) with a `model` argument, and the usage meter's in-process
 *      tap (`onAiUsage`) reports what the shared OpenRouter caller saw. Within one model, items run
 *      sequentially, so the tap's events arrive in item order.
 *
 * Spend is bounded by `--ceiling` (USD, from OpenRouter's `usage.cost`); the run stops when reached.
 *
 * Read-only against the database. Writes JSON under `scripts/test-output/bakeoff/` (gitignored).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { createClient, type SupabaseClient } from '@supabase/supabase-js'

import { onAiUsage, type AiUsageEvent } from '../../src/lib/ai/usage-meter'

// ── env ───────────────────────────────────────────────────────────────────────────────────────────

/** Load `.env.local` from the repo root or, from inside a worktree, the parent checkout. */
export function loadEnv(): void {
  const candidates = ['.env.local', '../../../.env.local', '../../../../.env.local']
  const envPath = candidates.find((p) => existsSync(p))
  if (!envPath) throw new Error('.env.local not found (looked in cwd and the parent checkout)')
  for (const line of readFileSync(envPath, 'utf8').split('\n')) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim())
    if (m && !process.env[m[1]!]) process.env[m[1]!] = m[2]!.replace(/^["']|["']$/g, '')
  }
  // The meter's DB sink would otherwise file every bake-off call under 'development'. Keep the rows
  // (they are a useful audit trail) but label them so the production baseline is never polluted.
  if (!process.env.AI_USAGE_METER_ENV) process.env.AI_USAGE_METER_ENV = 'bakeoff'
}

export function supabase(): SupabaseClient {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } },
  )
}

// ── candidates ────────────────────────────────────────────────────────────────────────────────────

/** Sonnet 4.5's replacements. Baseline first. */
export const GENERAL_TIER: readonly string[] = [
  'anthropic/claude-sonnet-4.5',
  'anthropic/claude-sonnet-5',
  'openai/gpt-5.6-sol',
  'openai/gpt-5.6-terra',
  'x-ai/grok-4.6',
  'google/gemini-3.8-flash',
  'deepseek/deepseek-v4-pro',
  'qwen/qwen3.8-max-0902',
  'moonshotai/kimi-k3',
  'z-ai/glm-5.3',
]

/** Haiku 4.5's replacements, and the cheap end for utility jobs. Baseline first. */
export const CHEAP_TIER: readonly string[] = [
  'anthropic/claude-haiku-4.5',
  'openai/gpt-5.6-luna',
  'google/gemini-3.8-flash',
  'google/gemini-3.5-flash-lite',
  'deepseek/deepseek-v4-flash',
  'qwen/qwen3.8-flash',
  'z-ai/glm-5.3-flash',
  'x-ai/grok-4.3',
]

/** Opus 5's replacements for the claim check. Baseline first. */
export const STRONG_TIER: readonly string[] = ['anthropic/claude-opus-5', ...GENERAL_TIER]

export const TIERS = {
  general: GENERAL_TIER,
  cheap: CHEAP_TIER,
  strong: STRONG_TIER,
  utility: [...GENERAL_TIER, ...CHEAP_TIER.filter((m) => !GENERAL_TIER.includes(m))],
} as const
export type TierName = keyof typeof TIERS

/** OpenRouter list prices per million tokens (2026-09-07), for the volume projection only. */
export const LIST_PRICES: Record<string, { in: number; out: number }> = {
  'anthropic/claude-sonnet-4.5': { in: 3, out: 15 },
  'anthropic/claude-sonnet-5': { in: 2, out: 10 },
  'anthropic/claude-opus-5': { in: 5, out: 25 },
  'anthropic/claude-haiku-4.5': { in: 1, out: 5 },
  'openai/gpt-5.6-sol': { in: 2, out: 10 },
  'openai/gpt-5.6-terra': { in: 2, out: 12 },
  'openai/gpt-5.6-luna': { in: 0.2, out: 1.2 },
  'x-ai/grok-4.6': { in: 2, out: 6 },
  'x-ai/grok-4.3': { in: 1.25, out: 2.5 },
  'google/gemini-3.8-flash': { in: 0.75, out: 3.75 },
  'google/gemini-3.5-flash-lite': { in: 0.3, out: 2.5 },
  'deepseek/deepseek-v4-pro': { in: 0.96, out: 1.91 },
  'deepseek/deepseek-v4-flash': { in: 0.09, out: 0.18 },
  'qwen/qwen3.8-max-0902': { in: 2, out: 6 },
  'qwen/qwen3.8-flash': { in: 0.15, out: 0.47 },
  'moonshotai/kimi-k3': { in: 3, out: 15 },
  'z-ai/glm-5.3': { in: 1.4, out: 4.4 },
  'z-ai/glm-5.3-flash': { in: 0.07, out: 0.25 },
}

// ── records ───────────────────────────────────────────────────────────────────────────────────────

export interface BakeoffItem {
  id: string
  /** Anything the job wants to carry to the judge (the brief) or the report. */
  meta: Record<string, unknown>
}

export interface ToolCallOut {
  name: string
  arguments: unknown
  argumentsRaw: string
  parsed: boolean
}

export interface CallRecord {
  job: string
  itemId: string
  model: string
  /** `model` plus any request-level variant, e.g. `openai/gpt-5.6-sol@reasoning=low`. */
  variant: string
  ok: boolean
  error: string | null
  httpStatus: number | null
  durationMs: number
  ttftMs: number | null
  promptTokens: number | null
  completionTokens: number | null
  reasoningTokens: number | null
  cachedTokens: number | null
  costUsd: number | null
  finishReason: string | null
  output: string | null
  toolCalls?: ToolCallOut[]
  /** Deterministic, job-specific scores. Numbers, booleans or short strings only. */
  scores: Record<string, number | boolean | string | null>
}

export interface JobContext {
  sb: SupabaseClient
  spend: Spend
  reasoning: ReasoningOption | null
  log: (line: string) => void
}

export interface BakeoffJob {
  name: string
  tier: TierName
  /** The model whose behaviour defines "today" for this job. */
  baseline: string
  description: string
  /**
   * Can `--reasoning` actually reach the provider for this job?
   *
   * ⚠ FALSE FOR EVERY JOB THAT DRIVES A PRODUCTION FUNCTION. Those go through
   * `callOpenRouter*`, which builds its own payload and has no reasoning option, so the flag would
   * change only the variant LABEL — producing an `@reasoning=none` arm that is a duplicate of the
   * base arm wearing a different name. That is worse than not running it: the report would put two
   * identical arms side by side and invite a reading that the flag did nothing, when in truth it
   * was never sent. Caught on judge-source-verify, where `grok-4.3@reasoning=none` still billed 364
   * reasoning tokens and the Haiku arms agreed with each other 100%.
   *
   * The runner refuses the flag rather than mislabelling. Making it true for a judge means adding a
   * reasoning option to the production caller first.
   */
  supportsReasoning: boolean
  loadItems(ctx: JobContext, limit: number): Promise<BakeoffItem[]>
  run(item: BakeoffItem, model: string, ctx: JobContext): Promise<CallRecord>
  /** When present, `judge.ts` runs pairwise quality judging with this rubric. */
  pairwiseRubric?: string
  /** The brief the quality judge sees beside the two outputs. */
  briefFor?(item: BakeoffItem): string
}

// ── spend ceiling ─────────────────────────────────────────────────────────────────────────────────

export class SpendCeilingReached extends Error {}

export class Spend {
  total = 0
  calls = 0
  constructor(readonly ceilingUsd: number) {}
  add(costUsd: number | null | undefined): void {
    this.calls += 1
    if (typeof costUsd === 'number' && Number.isFinite(costUsd)) this.total += costUsd
  }
  check(): void {
    if (this.total >= this.ceilingUsd) {
      throw new SpendCeilingReached(`spend ceiling reached: $${this.total.toFixed(3)} ≥ $${this.ceilingUsd}`)
    }
  }
}

// ── direct OpenRouter call with timing ────────────────────────────────────────────────────────────

export type ReasoningOption = { effort: 'none' | 'minimal' | 'low' | 'medium' | 'high' }

export interface DirectCallInput {
  model: string
  system?: string
  messages?: Array<
    | { role: 'system' | 'user'; content: string }
    | { role: 'assistant'; content: string | null; tool_calls?: Array<{ id: string; type: 'function'; function: { name: string; arguments: string } }> }
    | { role: 'tool'; tool_call_id: string; name: string; content: string }
  >
  user?: string
  temperature: number
  maxTokens: number
  timeoutMs: number
  responseFormat?: { type: 'json_object' }
  tools?: unknown[]
  stream?: boolean
  reasoning?: ReasoningOption | null
}

export interface DirectCallResult {
  ok: boolean
  error: string | null
  httpStatus: number | null
  durationMs: number
  ttftMs: number | null
  usage: {
    promptTokens: number | null
    completionTokens: number | null
    reasoningTokens: number | null
    cachedTokens: number | null
    costUsd: number | null
  }
  finishReason: string | null
  returnedModel: string | null
  content: string
  toolCalls: ToolCallOut[]
  /** How many transient (429/5xx) attempts preceded this result. */
  transientRetries?: number
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

function readUsage(raw: unknown): DirectCallResult['usage'] {
  const u = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const pd = (u.prompt_tokens_details ?? {}) as Record<string, unknown>
  const cd = (u.completion_tokens_details ?? {}) as Record<string, unknown>
  return {
    promptTokens: num(u.prompt_tokens),
    completionTokens: num(u.completion_tokens),
    reasoningTokens: num(cd.reasoning_tokens),
    cachedTokens: num(pd.cached_tokens),
    costUsd: num(u.cost),
  }
}

function finalizeToolCalls(acc: Map<number, { name: string; args: string }>): ToolCallOut[] {
  return [...acc.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, v]) => {
      let parsed = false
      let args: unknown = null
      try {
        args = v.args ? JSON.parse(v.args) : {}
        parsed = true
      } catch {
        args = null
      }
      return { name: v.name, arguments: args, argumentsRaw: v.args, parsed }
    })
}

/** Provider capacity, not model quality: retry rather than score the model down for it. */
function isTransient(status: number | null, message: string | null): boolean {
  if (status === 429 || status === 500 || status === 502 || status === 503 || status === 504) return true
  if (!message) return false
  return /\b(429|502|503|504)\b|rate.?limit|overloaded|capacity|temporarily unavailable|timed? out|ETIMEDOUT|ECONNRESET|fetch failed/i.test(message)
}

const TRANSIENT_ATTEMPTS = 3

/**
 * `directCallOnce`, with retries on provider capacity errors.
 *
 * ⚠ THIS IS A MEASUREMENT DECISION, NOT PLUMBING. A 429 from a busy provider says nothing about
 * whether the model can do the job, and the first sweep scored `qwen3.8-flash` as a failure for
 * exactly that. Retrying transient statuses keeps the reliability column about the MODEL. The
 * reported latency is that of the attempt that answered — the caller's user-visible wait on a
 * retried call would be longer, and `transientRetries` records that it happened so a model that
 * needs three goes every time is still visible.
 */
export async function directCall(input: DirectCallInput): Promise<DirectCallResult> {
  let last: DirectCallResult | null = null
  let attemptsMade = 0
  for (let attempt = 1; attempt <= TRANSIENT_ATTEMPTS; attempt++) {
    attemptsMade = attempt
    const result = await directCallOnce(input)
    if (result.ok) return { ...result, transientRetries: attempt - 1 }
    last = result
    if (!isTransient(result.httpStatus, result.error) || attempt === TRANSIENT_ATTEMPTS) break
    await new Promise((resolve) => setTimeout(resolve, 1_500 * attempt))
  }
  // The attempts ACTUALLY made, not the maximum. A hard refusal — an HTTP 400, a model that does
  // not exist — breaks out on the first pass with zero retries, and reporting the ceiling instead
  // made every model with any hard failure read as one that needs three goes at everything. That
  // erases the only column separating "the provider was busy" from "the model refused".
  return { ...last!, transientRetries: attemptsMade - 1 }
}

/**
 * One request to OpenRouter's chat-completions endpoint, timed. Streaming is used when `stream` is
 * set so time-to-first-token is real; the usage envelope arrives on the final chunk.
 */
async function directCallOnce(input: DirectCallInput): Promise<DirectCallResult> {
  const messages = input.messages
    ?? [
      ...(input.system ? [{ role: 'system' as const, content: input.system }] : []),
      { role: 'user' as const, content: input.user ?? '' },
    ]
  const body: Record<string, unknown> = {
    model: input.model,
    messages,
    temperature: input.temperature,
    max_tokens: input.maxTokens,
    stream: Boolean(input.stream),
    usage: { include: true },
    ...(input.responseFormat ? { response_format: input.responseFormat } : {}),
    ...(input.tools && input.tools.length > 0 ? { tools: input.tools } : {}),
    ...(input.reasoning ? { reasoning: input.reasoning } : {}),
  }
  const started = performance.now()
  const empty: DirectCallResult['usage'] = {
    promptTokens: null, completionTokens: null, reasoningTokens: null, cachedTokens: null, costUsd: null,
  }
  let response: Response
  try {
    response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': 'https://a47media.com/bakeoff',
        'X-Title': 'ENG-571 model bake-off',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(input.timeoutMs),
    })
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message.split('\n')[0] : String(error),
      httpStatus: null,
      durationMs: performance.now() - started,
      ttftMs: null,
      usage: empty,
      finishReason: null,
      returnedModel: null,
      content: '',
      toolCalls: [],
    }
  }

  if (!response.ok) {
    const text = await response.text().catch(() => '')
    return {
      ok: false,
      error: `HTTP ${response.status}: ${text.slice(0, 300)}`,
      httpStatus: response.status,
      durationMs: performance.now() - started,
      ttftMs: null,
      usage: empty,
      finishReason: null,
      returnedModel: null,
      content: '',
      toolCalls: [],
    }
  }

  if (!input.stream) {
    // ⚠ Read the body inside its own catch, and say WHY it failed.
    //
    // An abort fires while the BODY is streaming, not while the headers are, so a timeout lands
    // here rather than in the fetch catch above. Reported as "unparseable JSON" it reads as a model
    // that emits malformed output — which is what `x-ai/grok-4.6` looked like at 0% success on
    // caption-fit, until a hand-run of the same request returned valid JSON after 77 SECONDS
    // (against this job's 40s budget and production's 20s). Slow and malformed are opposite
    // findings and must not share an error string.
    let bodyError: string | null = null
    const data = (await response.json().catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error)
      bodyError = /abort|timeout|terminated/i.test(message)
        ? `timed out after ${Math.round(performance.now() - started)}ms while reading the response`
        : `unparseable response body: ${message.slice(0, 120)}`
      return null
    })) as {
      error?: { message?: string; code?: number } | string
      model?: unknown
      usage?: unknown
      choices?: Array<{ finish_reason?: unknown; message?: { content?: unknown; tool_calls?: Array<{ function?: { name?: string; arguments?: string } }> } }>
    } | null
    const durationMs = performance.now() - started
    if (!data || data.error) {
      const message = !data
        ? bodyError ?? 'unparseable JSON'
        : typeof data.error === 'string'
          ? data.error
          : data.error?.message ?? 'error envelope'
      return { ok: false, error: message, httpStatus: response.status, durationMs, ttftMs: null, usage: empty, finishReason: null, returnedModel: null, content: '', toolCalls: [] }
    }
    const choice = data.choices?.[0]
    const acc = new Map<number, { name: string; args: string }>()
    ;(choice?.message?.tool_calls ?? []).forEach((tc, i) => {
      acc.set(i, { name: tc.function?.name ?? '', args: tc.function?.arguments ?? '' })
    })
    return {
      ok: true,
      error: null,
      httpStatus: response.status,
      durationMs,
      ttftMs: null,
      usage: readUsage(data.usage),
      finishReason: typeof choice?.finish_reason === 'string' ? choice.finish_reason : null,
      returnedModel: typeof data.model === 'string' ? data.model : null,
      content: typeof choice?.message?.content === 'string' ? choice.message.content : '',
      toolCalls: finalizeToolCalls(acc),
    }
  }

  // ── streaming ──
  if (!response.body) {
    return { ok: false, error: 'no body', httpStatus: response.status, durationMs: performance.now() - started, ttftMs: null, usage: empty, finishReason: null, returnedModel: null, content: '', toolCalls: [] }
  }
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let content = ''
  let ttftMs: number | null = null
  let finishReason: string | null = null
  let returnedModel: string | null = null
  let usage = empty
  let streamError: string | null = null
  const acc = new Map<number, { name: string; args: string }>()
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      let idx: number
      while ((idx = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, idx).trim()
        buffer = buffer.slice(idx + 1)
        if (!line.startsWith('data: ')) continue
        const data = line.slice(6)
        if (data === '[DONE]') continue
        let parsed: {
          error?: { message?: string } | string
          model?: unknown
          usage?: unknown
          choices?: Array<{
            finish_reason?: unknown
            delta?: { content?: unknown; tool_calls?: Array<{ index?: number; function?: { name?: string; arguments?: string } }> }
          }>
        }
        try {
          parsed = JSON.parse(data)
        } catch {
          continue
        }
        if (parsed.error) {
          streamError = typeof parsed.error === 'string' ? parsed.error : parsed.error.message ?? 'stream error'
          continue
        }
        if (typeof parsed.model === 'string') returnedModel = parsed.model
        if (parsed.usage) usage = readUsage(parsed.usage)
        const choice = parsed.choices?.[0]
        if (!choice) continue
        const delta = choice.delta
        if (typeof delta?.content === 'string' && delta.content.length > 0) {
          if (ttftMs === null) ttftMs = performance.now() - started
          content += delta.content
        }
        for (const tc of delta?.tool_calls ?? []) {
          if (ttftMs === null) ttftMs = performance.now() - started
          const i = tc.index ?? 0
          const cur = acc.get(i) ?? { name: '', args: '' }
          if (tc.function?.name) cur.name += tc.function.name
          if (tc.function?.arguments) cur.args += tc.function.arguments
          acc.set(i, cur)
        }
        if (typeof choice.finish_reason === 'string') finishReason = choice.finish_reason
      }
    }
  } catch (error) {
    streamError = error instanceof Error ? error.message.split('\n')[0] : String(error)
  }
  return {
    ok: streamError === null,
    error: streamError,
    httpStatus: response.status,
    durationMs: performance.now() - started,
    ttftMs,
    usage,
    finishReason,
    returnedModel,
    content,
    toolCalls: finalizeToolCalls(acc),
  }
}

/** Build a CallRecord from a direct call. */
export function recordFromDirect(
  job: string,
  item: BakeoffItem,
  model: string,
  variant: string,
  result: DirectCallResult,
  scores: CallRecord['scores'] = {},
): CallRecord {
  return {
    job,
    itemId: item.id,
    model,
    variant,
    ok: result.ok,
    error: result.error,
    httpStatus: result.httpStatus,
    durationMs: Math.round(result.durationMs),
    ttftMs: result.ttftMs === null ? null : Math.round(result.ttftMs),
    promptTokens: result.usage.promptTokens,
    completionTokens: result.usage.completionTokens,
    reasoningTokens: result.usage.reasoningTokens,
    cachedTokens: result.usage.cachedTokens,
    costUsd: result.usage.costUsd,
    finishReason: result.finishReason,
    output: result.ok ? result.content : null,
    toolCalls: result.toolCalls.length > 0 ? result.toolCalls : undefined,
    scores: { ...scores, transientRetries: result.transientRetries ?? 0 },
  }
}

// ── capturing production functions through the usage meter ───────────────────────────────────────

/**
 * Run a production function that calls the shared OpenRouter helper with `model`, and collect the
 * meter events it produced. Events are filtered by requested model so the tap can be shared across
 * models running concurrently; within one model, items must run sequentially.
 */
export async function captureUsage<T>(model: string, fn: () => Promise<T>): Promise<{ result: T; events: AiUsageEvent[]; durationMs: number; transientRetries: number }> {
  const run = async () => {
    const events: AiUsageEvent[] = []
    const off = onAiUsage((event) => {
      if (event.requestedModel === model) events.push(event)
    })
    const started = performance.now()
    try {
      const result = await fn()
      return { result, events, durationMs: performance.now() - started }
    } finally {
      off()
    }
  }

  // Same measurement decision as `directCall`: a judge that fails CLOSED because the provider was
  // at capacity is not a judge that got the answer wrong, and counting it as one would make every
  // busy provider look like a bad model. Retry only when EVERY recorded attempt was transient —
  // a genuine parse failure or refusal has no such status and is kept as the result.
  let attempt = 0
  for (;;) {
    const captured = await run()
    const transient = captured.events.length > 0 && captured.events.every(
      (e) => e.status === 'error' && (e.httpStatus === 429 || (e.httpStatus ?? 0) >= 500),
    )
    if (!transient || attempt >= TRANSIENT_ATTEMPTS - 1) return { ...captured, transientRetries: attempt }
    attempt += 1
    await new Promise((resolve) => setTimeout(resolve, 1_500 * attempt))
  }
}

/** Fold captured meter events into the record's usage columns (summing over attempts). */
export function recordFromCapture(
  job: string,
  item: BakeoffItem,
  model: string,
  variant: string,
  captured: { events: AiUsageEvent[]; durationMs: number; transientRetries?: number },
  output: string | null,
  scores: CallRecord['scores'],
  ok: boolean,
  error: string | null = null,
): CallRecord {
  const sum = (pick: (e: AiUsageEvent) => number | null | undefined): number | null => {
    let total: number | null = null
    for (const e of captured.events) {
      const v = pick(e)
      if (typeof v === 'number') total = (total ?? 0) + v
    }
    return total
  }
  const last = captured.events[captured.events.length - 1]
  return {
    job,
    itemId: item.id,
    model,
    variant,
    ok,
    error: error ?? (last?.status === 'error' ? last.errorMessage ?? 'error' : null),
    httpStatus: last?.httpStatus ?? null,
    durationMs: Math.round(captured.durationMs),
    ttftMs: null,
    promptTokens: sum((e) => e.promptTokens),
    completionTokens: sum((e) => e.completionTokens),
    reasoningTokens: sum((e) => e.reasoningTokens),
    cachedTokens: sum((e) => e.cachedTokens),
    costUsd: sum((e) => e.costUsd),
    finishReason: last?.finishReason ?? null,
    output,
    scores: { ...scores, meterEvents: captured.events.length, transientRetries: captured.transientRetries ?? 0 },
  }
}

// ── concurrency + output ──────────────────────────────────────────────────────────────────────────

export async function mapWithConcurrency<T, R>(items: readonly T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length)
  let next = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++
      results[i] = await fn(items[i]!, i)
    }
  })
  await Promise.all(workers)
  return results
}

export const OUT_DIR = 'scripts/test-output/bakeoff'

export function outPath(name: string): string {
  return join(OUT_DIR, name)
}

export function writeJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, JSON.stringify(value, null, 2))
}

export function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(path, 'utf8')) as T
}

export function percentile(values: number[], p: number): number | null {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))
  return sorted[idx]!
}

export function mean(values: number[]): number | null {
  if (values.length === 0) return null
  return values.reduce((a, b) => a + b, 0) / values.length
}

/** Spread a corpus across workspaces: at most `perGroup` items per group, in the given order. */
export function spread<T>(items: T[], groupOf: (item: T) => string, perGroup: number, limit: number): T[] {
  const counts = new Map<string, number>()
  const out: T[] = []
  for (const item of items) {
    const g = groupOf(item)
    const c = counts.get(g) ?? 0
    if (c >= perGroup) continue
    counts.set(g, c + 1)
    out.push(item)
    if (out.length >= limit) break
  }
  return out
}

export function wordCount(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length
}

export function arg(name: string): string | undefined {
  const hit = process.argv.slice(2).find((a) => a.startsWith(`--${name}=`))
  return hit ? hit.slice(name.length + 3) : undefined
}

export function flag(name: string): boolean {
  return process.argv.slice(2).includes(`--${name}`)
}
