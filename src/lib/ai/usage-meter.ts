/**
 * ENG-571 — the usage meter. One row in `ai_call_usage` per model-call attempt.
 *
 * ── Why this file has ZERO imports ──
 * `openrouter.ts` is reached by the workflow-safe tool registry (`scan-trending.ts`,
 * `watch-video.ts` import it), which the Workflow DevKit bundles for a runtime with no Node.js
 * modules. A static import of the Supabase client here would kill the build the way ENG-482's
 * `workspace-beat` import did. So the sink is a bare `fetch` to Supabase's REST endpoint with the
 * service-role key, and everything in this module is plain data.
 *
 * ── Why it can never fail a model call ──
 * Recording is fire-and-forget: the insert is not awaited, every error is swallowed, and when the
 * environment has no Supabase credentials (unit tests, a script without `.env.local`) `recordAiUsage`
 * returns before touching the network. Tests that count `fetch` calls (`openrouter-attempt-budget`)
 * would otherwise see the meter's insert as a second request — which is also why the meter is OFF
 * under Vitest unless `AI_USAGE_METER=on` says otherwise.
 *
 * ── What is recorded ──
 * `label` is the helper ('chat', 'stream', 'agent', …); `tag` is the JOB the caller names — the
 * dimension the cost/speed assessment is cut on. `cost_usd` is OpenRouter's own figure, present only
 * when the request carried `usage: { include: true }` (see `OPENROUTER_USAGE_ACCOUNTING`).
 */

/**
 * ENG-1141 — the action a vendor call served, recorded on the call's cost row so a cost can be read
 * per piece, per morning run, per research search and per user.
 *
 * `runId` is a `runs` row for a piece, an `editorial_routine_runs` row for a morning, or a research
 * search's own id. `onCost` hears every recorded USD figure as it is known, so a run can total its
 * own spend without reading the tables back (the morning plan's `vendor_cost_usd`).
 *
 * ENG-1609 — passed explicitly through a caller's options, OR picked up from the ambient scope a
 * piece / task / morning / research search opened (`withCostAttribution` in
 * `cost-attribution-context.ts`). A field the call site names wins; the scope only fills the gaps.
 */
export interface CostAttribution {
  workspaceId?: string | null
  taskId?: string | null
  publisherId?: string | null
  runId?: string | null
  planItemId?: string | null
  onCost?: (usd: number) => void
}

/** Hand a recorded figure to the attribution's `onCost`. Never throws. */
export function reportCost(attribution: Pick<CostAttribution, 'onCost'> | null | undefined, usd: number | null | undefined): void {
  if (!attribution?.onCost || typeof usd !== 'number' || !Number.isFinite(usd) || usd <= 0) return
  try {
    attribution.onCost(usd)
  } catch {
    // a broken tally must not reach the call
  }
}

/**
 * ENG-1609 — the ambient attribution. `cost-attribution-context.ts` (Node-only: AsyncLocalStorage)
 * registers a reader here; this module cannot import it (see "Why this file has ZERO imports"). The
 * reader lives on `globalThis` under a registry symbol so a second bundled copy of either module
 * still finds the one registered reader. No reader (the workflow runtime, a script, a test that never
 * opened a scope) means no ambient attribution, never an error.
 */
const AMBIENT_ATTRIBUTION_KEY = Symbol.for('a47.cost-attribution.ambient')
type AmbientAttributionReader = () => CostAttribution | null | undefined

export function registerAmbientCostAttribution(reader: AmbientAttributionReader): void {
  ;(globalThis as unknown as Record<symbol, AmbientAttributionReader | undefined>)[AMBIENT_ATTRIBUTION_KEY] = reader
}

/** The attribution of the scope this call runs inside, or null. Never throws. */
export function ambientCostAttribution(): CostAttribution | null {
  try {
    const reader = (globalThis as unknown as Record<symbol, AmbientAttributionReader | undefined>)[AMBIENT_ATTRIBUTION_KEY]
    return reader?.() ?? null
  } catch {
    return null
  }
}

const ID_FIELDS = ['workspaceId', 'taskId', 'publisherId', 'runId', 'planItemId'] as const

const present = (value: string | null | undefined): value is string => typeof value === 'string' && value.length > 0

/**
 * ENG-1609 — the call site's attribution with the ambient scope filling its gaps. A field the call
 * site set always wins. When the call site names a DIFFERENT workspace from the scope's, nothing is
 * borrowed: the scope's run and task belong to another client.
 */
export function mergeCostAttribution<T extends CostAttribution>(explicit: T, ambient: CostAttribution | null | undefined): T {
  if (!ambient) return explicit
  if (present(explicit.workspaceId) && present(ambient.workspaceId) && explicit.workspaceId !== ambient.workspaceId) return explicit
  const merged: CostAttribution = { ...explicit }
  for (const field of ID_FIELDS) {
    if (!present(merged[field]) && present(ambient[field])) merged[field] = ambient[field]
  }
  if (!merged.onCost && ambient.onCost) merged.onCost = ambient.onCost
  return merged as T
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const warnedNonUuid = new Set<string>()

/**
 * Every id column on `ai_call_usage` and `workspace_cost_ledger` is `uuid`. One malformed id (a
 * preview task's id, a slug) makes PostgREST reject the WHOLE row, so the cost would be lost; the bad
 * id is dropped instead and named once per field.
 */
export function uuidOrNull(value: string | null | undefined, field: string): string | null {
  if (!present(value)) return null
  if (UUID_PATTERN.test(value)) return value
  if (!warnedNonUuid.has(field)) {
    warnedNonUuid.add(field)
    console.warn(`[usage-meter] dropped a non-uuid ${field} from a cost row`)
  }
  return null
}

export interface AiUsageEvent extends CostAttribution {
  label: string
  tag?: string | null
  requestedModel: string
  returnedModel?: string | null
  status: 'ok' | 'error'
  httpStatus?: number | null
  errorMessage?: string | null
  durationMs: number
  ttftMs?: number | null
  attempt?: number
  streamed?: boolean
  promptTokens?: number | null
  completionTokens?: number | null
  reasoningTokens?: number | null
  cachedTokens?: number | null
  costUsd?: number | null
  finishReason?: string | null
  requestId?: string | null
}

/** Spread into an OpenRouter chat-completions payload to get `usage.cost` and token details back. */
export const OPENROUTER_USAGE_ACCOUNTING = { usage: { include: true } } as const

export interface ParsedOpenRouterUsage {
  promptTokens: number | null
  completionTokens: number | null
  totalTokens: number | null
  reasoningTokens: number | null
  cachedTokens: number | null
  costUsd: number | null
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
/** Token counts are non-negative integers. A negative or fractional total is not a count. */
const tokenCount = (v: unknown): number | null =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : null

/** Read OpenRouter's `usage` object (chat, embeddings and images all use the same shape). */
export function parseOpenRouterUsage(raw: unknown): ParsedOpenRouterUsage | null {
  if (!raw || typeof raw !== 'object') return null
  const u = raw as Record<string, unknown>
  const promptDetails = (u.prompt_tokens_details ?? null) as Record<string, unknown> | null
  const completionDetails = (u.completion_tokens_details ?? null) as Record<string, unknown> | null
  return {
    promptTokens: tokenCount(u.prompt_tokens),
    completionTokens: tokenCount(u.completion_tokens),
    totalTokens: tokenCount(u.total_tokens),
    reasoningTokens: tokenCount(completionDetails?.reasoning_tokens),
    cachedTokens: tokenCount(promptDetails?.cached_tokens),
    costUsd: num(u.cost),
  }
}

/** Strip the first line of an error to a bounded, log-safe string. */
export function shortError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  return message.split('\n')[0].slice(0, 500)
}

export function meterEnabled(): boolean {
  const env = typeof process !== 'undefined' ? process.env : undefined
  if (!env) return false
  if (env.AI_USAGE_METER === 'off') return false
  if (env.VITEST && env.AI_USAGE_METER !== 'on') return false
  return Boolean(env.NEXT_PUBLIC_SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY)
}

export function runtimeEnv(): string {
  const env = process.env
  if (env.AI_USAGE_METER_ENV) return env.AI_USAGE_METER_ENV
  if (env.VERCEL_ENV) return env.VERCEL_ENV
  return env.NODE_ENV === 'production' ? 'production' : 'development'
}

/**
 * Vercel's request context, reached without importing `@vercel/functions` (which this module must
 * not). `waitUntil` keeps the insert alive after the response is sent; absent (scripts, workflow
 * runtime, tests) the promise simply runs on its own.
 */
export function keepAlive(promise: Promise<unknown>): void {
  try {
    const ctx = (globalThis as unknown as Record<symbol, { get?: () => { waitUntil?: (p: Promise<unknown>) => void } | undefined }>)[
      Symbol.for('@vercel/request-context')
    ]
    ctx?.get?.()?.waitUntil?.(promise)
  } catch {
    // no request context — nothing to attach to
  }
}

type AiUsageListener = (event: AiUsageEvent) => void
const listeners = new Set<AiUsageListener>()

/**
 * In-process tap. A measurement harness that drives production functions (the writer, a judge)
 * gets every event — model, tokens, cost, duration — without going through the database. Fires
 * whether or not the database sink is enabled. Returns the unsubscribe function.
 */
export function onAiUsage(listener: AiUsageListener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Fire-and-forget. Never throws, never awaited by callers. */
export function recordAiUsage(recorded: AiUsageEvent): void {
  let event = recorded
  try {
    event = mergeCostAttribution(recorded, ambientCostAttribution())
  } catch {
    // an unreadable scope leaves the call site's own attribution
  }
  for (const listener of listeners) {
    try {
      listener(event)
    } catch {
      // a broken listener must not reach the model call
    }
  }
  if (event.status === 'ok') reportCost(event, event.costUsd)
  if (!meterEnabled()) return
  try {
    const row = {
      env: runtimeEnv(),
      label: event.label,
      tag: event.tag ?? null,
      requested_model: event.requestedModel,
      returned_model: event.returnedModel ?? null,
      status: event.status,
      http_status: event.httpStatus ?? null,
      error_message: event.errorMessage ?? null,
      duration_ms: Math.max(0, Math.round(event.durationMs)),
      ttft_ms: event.ttftMs == null ? null : Math.max(0, Math.round(event.ttftMs)),
      attempt: event.attempt ?? 1,
      streamed: event.streamed ?? false,
      prompt_tokens: event.promptTokens ?? null,
      completion_tokens: event.completionTokens ?? null,
      reasoning_tokens: event.reasoningTokens ?? null,
      cached_tokens: event.cachedTokens ?? null,
      cost_usd: event.costUsd ?? null,
      finish_reason: event.finishReason ?? null,
      request_id: event.requestId ?? null,
      workspace_id: uuidOrNull(event.workspaceId, 'workspace_id'),
      task_id: uuidOrNull(event.taskId, 'task_id'),
      publisher_id: uuidOrNull(event.publisherId, 'publisher_id'),
      run_id: uuidOrNull(event.runId, 'run_id'),
      plan_item_id: uuidOrNull(event.planItemId, 'plan_item_id'),
    }
    const url = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/ai_call_usage`
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY as string
    const insert = fetch(url, {
      method: 'POST',
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
        Prefer: 'return=minimal',
      },
      body: JSON.stringify(row),
      signal: AbortSignal.timeout(5_000),
    })
      .then((res) => {
        if (!res.ok) console.warn(`[usage-meter] insert rejected: ${res.status}`)
      })
      .catch((error: unknown) => {
        console.warn(`[usage-meter] insert failed: ${shortError(error)}`)
      })
    keepAlive(insert)
  } catch (error) {
    console.warn(`[usage-meter] skipped: ${shortError(error)}`)
  }
}

/** Monotonic-ish clock that works in every runtime this code reaches. */
export function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now()
}

/**
 * Pull the usage envelope out of a finished SSE body. OpenRouter emits it on the final data chunk
 * (with `stream_options.include_usage` / `usage.include`), alongside `model` and `id`.
 */
export function parseStreamedUsage(sseText: string): {
  usage: ParsedOpenRouterUsage | null
  model: string | null
  id: string | null
  finishReason: string | null
} {
  let usage: ParsedOpenRouterUsage | null = null
  let model: string | null = null
  let id: string | null = null
  let finishReason: string | null = null
  for (const line of sseText.split('\n')) {
    if (!line.startsWith('data: ')) continue
    const data = line.slice(6).trim()
    if (!data || data === '[DONE]') continue
    try {
      const parsed = JSON.parse(data) as {
        usage?: unknown
        model?: unknown
        id?: unknown
        choices?: Array<{ finish_reason?: unknown }>
      }
      if (parsed.usage) usage = parseOpenRouterUsage(parsed.usage)
      if (typeof parsed.model === 'string') model = parsed.model
      if (typeof parsed.id === 'string') id = parsed.id
      const fr = parsed.choices?.[0]?.finish_reason
      if (typeof fr === 'string') finishReason = fr
    } catch {
      // partial chunk boundaries are expected; the usage chunk is small and arrives whole
    }
  }
  return { usage, model, id, finishReason }
}

export interface MeteredFetchOptions extends CostAttribution {
  label: string
  tag?: string | null
}

/**
 * Wrap a `fetch` so every OpenRouter request through it is timed and recorded — used by the
 * WorkflowAgent model adapter, where the AI SDK owns request building and stream parsing.
 *
 * Adds `usage: { include: true }` to the JSON body so the final chunk carries cost. For a streamed
 * response the body is tee'd: the caller reads one branch untouched, the meter drains the other in
 * the background and records when it ends.
 *
 * ⚠ What tee'ing DOES cost, stated accurately. `ReadableStream.tee()` cancels the underlying source
 * only when BOTH branches are cancelled, and the meter branch is drained unconditionally. So a
 * caller that stops reading — an operator who navigates away mid-turn — does NOT cancel the
 * upstream generation: the connection stays open and the model keeps generating, and billing, to
 * the end of its response. An earlier version of this comment claimed the opposite ("this cannot
 * leak"), which was wrong.
 *
 * It is accepted rather than fixed because the alternative is worse for what this meter is for: a
 * turn abandoned halfway is exactly the turn whose cost you most want recorded, and cancelling the
 * meter branch with the caller's would lose the usage frame that arrives last. The bound on the
 * exposure is the request's own timeout. If this ever needs to stop early, the fix is an abort
 * signal threaded to the inner fetch, not a change to the tee.
 */
export function meteredFetch(baseFetch: typeof globalThis.fetch, meta: MeteredFetchOptions): typeof globalThis.fetch {
  return async (input, init) => {
    let requestedModel = 'unknown'
    let nextInit = init
    if (init && typeof init.body === 'string') {
      try {
        const body = JSON.parse(init.body) as Record<string, unknown>
        if (typeof body.model === 'string') requestedModel = body.model
        if (body.usage === undefined) {
          nextInit = { ...init, body: JSON.stringify({ ...body, ...OPENROUTER_USAGE_ACCOUNTING }) }
        }
      } catch {
        // not a JSON body — pass through untouched
      }
    }

    const started = nowMs()
    let response: Response
    try {
      response = await baseFetch(input, nextInit)
    } catch (error) {
      recordAiUsage({
        ...meta,
        requestedModel,
        status: 'error',
        errorMessage: shortError(error),
        durationMs: nowMs() - started,
      })
      throw error
    }

    const contentType = response.headers.get('content-type') ?? ''
    if (!response.ok || !response.body) {
      recordAiUsage({
        ...meta,
        requestedModel,
        status: 'error',
        httpStatus: response.status,
        errorMessage: `HTTP ${response.status}`,
        durationMs: nowMs() - started,
      })
      return response
    }

    if (!contentType.includes('text/event-stream')) {
      // Non-streaming: read a clone so the caller's body is untouched.
      void response
        .clone()
        .json()
        .then((data: { usage?: unknown; model?: unknown; id?: unknown; choices?: Array<{ finish_reason?: unknown }> }) => {
          const usage = parseOpenRouterUsage(data?.usage)
          recordAiUsage({
            ...meta,
            requestedModel,
            returnedModel: typeof data?.model === 'string' ? data.model : null,
            status: 'ok',
            httpStatus: response.status,
            durationMs: nowMs() - started,
            promptTokens: usage?.promptTokens,
            completionTokens: usage?.completionTokens,
            reasoningTokens: usage?.reasoningTokens,
            cachedTokens: usage?.cachedTokens,
            costUsd: usage?.costUsd,
            finishReason: typeof data?.choices?.[0]?.finish_reason === 'string' ? data.choices[0].finish_reason : null,
            requestId: typeof data?.id === 'string' ? data.id : null,
          })
        })
        .catch(() => {})
      return response
    }

    const [forCaller, forMeter] = response.body.tee()
    void (async () => {
      const reader = forMeter.getReader()
      const decoder = new TextDecoder()
      let text = ''
      let ttft: number | null = null
      try {
        for (;;) {
          const { done, value } = await reader.read()
          if (done) break
          if (ttft === null) ttft = nowMs() - started
          text += decoder.decode(value, { stream: true })
          // Only the tail carries usage; keep memory bounded on long generations.
          if (text.length > 64_000) text = text.slice(-32_000)
        }
        const { usage, model, id, finishReason } = parseStreamedUsage(text)
        recordAiUsage({
          ...meta,
          requestedModel,
          returnedModel: model,
          status: 'ok',
          httpStatus: response.status,
          durationMs: nowMs() - started,
          ttftMs: ttft,
          streamed: true,
          promptTokens: usage?.promptTokens,
          completionTokens: usage?.completionTokens,
          reasoningTokens: usage?.reasoningTokens,
          cachedTokens: usage?.cachedTokens,
          costUsd: usage?.costUsd,
          finishReason,
          requestId: id,
        })
      } catch (error) {
        recordAiUsage({
          ...meta,
          requestedModel,
          status: 'error',
          httpStatus: response.status,
          errorMessage: shortError(error),
          durationMs: nowMs() - started,
          ttftMs: ttft,
          streamed: true,
        })
      }
    })()

    return new Response(forCaller, {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    })
  }
}
