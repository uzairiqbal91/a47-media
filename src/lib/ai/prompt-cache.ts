/**
 * ENG-571 — prompt caching for the agent chat's repeated prefix.
 *
 * ── The measurement this exists for ──
 * OpenRouter's activity export for the 30 days to 2026-09-07: Claude Sonnet 4.5, 138M prompt
 * tokens, **0 cached**. The agent chat re-sends the same brief on every step — 45,929 characters of
 * system prompt plus 28,759 characters of 21 tool schemas, ~19k tokens — and the median turn is 4
 * steps. Sending the same real brief cold and then warm measured $0.060735 → $0.010472, an 83% cut
 * per repeated step.
 *
 * ── Why only the agent chat ──
 * A cache WRITE costs 1.25× input and only pays back if the prefix repeats inside the TTL, so this
 * is a loss on a prefix used once. Measured over 30 days: 3,399 of 3,755 non-first chat steps
 * (**90.5%**) happen within 5 minutes of the previous step, while only 23% of article generations
 * land within 5 minutes of another in the same workspace — and the writer's prompt is dominated by
 * per-article content that could never be shared anyway. So the chat path is the one that pays.
 *
 * ── Why the ONE-HOUR cache (ENG-848) ──
 * The 5-minute default covered 90.5% of steps, and the 9.5% it missed are the ones that matter for
 * speed: the step AFTER a long tool call. A carousel pipeline runs ~4–6 minutes (p90 ~13), so the
 * final reply that follows it found the prefix expired and re-read all ~19k tokens cold, on the
 * slowest turn of the day. Anthropic's 1-hour TTL (`ttl: '1h'`, supported through OpenRouter's
 * chat-completions `cache_control`) keeps that prefix warm across the pipeline. It costs 2× input on
 * a cache WRITE instead of 1.25×; Andre ruled cost out of scope for ENG-848, and a write happens once
 * per brief change, not per step.
 *
 * ── Why this is a fetch wrapper ──
 * The agent runs through the AI SDK's openai-compatible provider, which owns request building. The
 * one seam the workflow runtime already gives us is `fetch`. It must ALSO survive the durable
 * boundary: `OpenRouterWorkflowLanguageModel` is serialized as plain data between steps, so this is
 * configured by a boolean on the model options, never by passing a function
 * (`tool-registrations.ts:44-50` records what a function across that boundary cost in production).
 *
 * ── Providers differ, so this asks only where asking is needed ──
 * Anthropic requires an explicit `cache_control` breakpoint on a content block. OpenAI, Google,
 * DeepSeek and xAI cache automatically above a minimum prefix length and were already warm on the
 * first probe call. Sending `cache_control` to a provider that does not expect it risks a 400 on a
 * path that has no fallback, so the breakpoint is added for Anthropic models only and everything
 * else is passed through untouched — which is not a limitation, because those providers are already
 * caching.
 */

/** Anthropic is the only provider here that needs to be ASKED to cache. */
const NEEDS_EXPLICIT_BREAKPOINT = /^anthropic\//

/** ENG-848 — one hour, so the reply after a multi-minute pipeline still reads the prefix warm. */
export const CHAT_PREFIX_CACHE_CONTROL = Object.freeze({ type: 'ephemeral', ttl: '1h' } as const)

/**
 * Anthropic will not cache a prefix below its minimum (1,024 tokens for Sonnet/Opus, 2,048 for
 * Haiku); below that the breakpoint is ignored and the write premium is not charged either, so this
 * is a guard against pointless request rewriting rather than against a cost. Characters, not
 * tokens, because this runs on a serialized request body with no tokenizer: ~4 chars/token, and
 * 12,000 characters clears even Haiku's 2,048-token floor with room to spare.
 */
const MIN_CACHEABLE_CHARS = 12_000

type JsonRecord = Record<string, unknown>

interface ChatMessage {
  role?: unknown
  content?: unknown
}

/**
 * Put a cache breakpoint at the end of the system message.
 *
 * Everything BEFORE the breakpoint is cached, and in OpenRouter's translation to Anthropic the tool
 * definitions sit in that prefix — which is why one breakpoint on the system message caught 18,616
 * of 18,965 prompt tokens in the probe, ~7k of them tool schemas. A second breakpoint on the tools
 * would buy nothing and spend one of Anthropic's four.
 *
 * Returns the body unchanged when there is nothing to do, so a caller can apply it unconditionally.
 */
export function withCacheBreakpoint(body: JsonRecord): JsonRecord {
  const model = body.model
  if (typeof model !== 'string' || !NEEDS_EXPLICIT_BREAKPOINT.test(model)) return body
  const messages = body.messages
  if (!Array.isArray(messages) || messages.length === 0) return body

  const first = messages[0] as ChatMessage | undefined
  if (!first || first.role !== 'system') return body
  // Already an array form — either someone else set a breakpoint, or the caller sent structured
  // content. Either way this must not double-wrap it.
  if (typeof first.content !== 'string') return body
  if (first.content.length < MIN_CACHEABLE_CHARS) return body

  return {
    ...body,
    messages: [
      {
        ...first,
        content: [{ type: 'text', text: first.content, cache_control: { ...CHAT_PREFIX_CACHE_CONTROL } }],
      },
      ...messages.slice(1),
    ],
  }
}

/**
 * A `fetch` that adds the breakpoint to every outgoing chat-completions body.
 *
 * Failure here must never cost a turn: an unparseable or unexpected body is forwarded exactly as it
 * arrived, so the worst case is the uncached request the platform sends today.
 */
export function withPromptCache(baseFetch: typeof globalThis.fetch): typeof globalThis.fetch {
  return (input, init) => {
    if (!init || typeof init.body !== 'string') return baseFetch(input, init)
    try {
      const parsed = JSON.parse(init.body) as JsonRecord
      const next = withCacheBreakpoint(parsed)
      if (next === parsed) return baseFetch(input, init)
      return baseFetch(input, { ...init, body: JSON.stringify(next) })
    } catch {
      return baseFetch(input, init)
    }
  }
}
