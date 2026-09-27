import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import type { LanguageModelV4 } from '@ai-sdk/provider'
import { WORKFLOW_DESERIALIZE, WORKFLOW_SERIALIZE } from '@ai-sdk/provider-utils'

import type { OpenRouterReasoning } from './openrouter'
import { withPromptCache } from './prompt-cache'
import { meteredFetch } from './usage-meter'

const OPENROUTER_BASE_URL = 'https://openrouter.ai/api/v1'

type WorkflowFetch = typeof globalThis.fetch

/**
 * ENG-571 — what the usage meter records against every request this model makes. Plain strings
 * only: the model is serialized into the workflow's durable state and rebuilt on resume, so this
 * must survive `WORKFLOW_SERIALIZE` / `WORKFLOW_DESERIALIZE` unchanged.
 */
export interface OpenRouterWorkflowModelMeter {
  tag: string
  workspaceId?: string | null
  taskId?: string | null
}

export interface OpenRouterWorkflowModelOptions {
  apiKey?: string
  referer?: string
  fetch?: WorkflowFetch
  meter?: OpenRouterWorkflowModelMeter
  /**
   * ENG-571 — ask the provider to cache the repeated prefix (system brief + tool schemas).
   *
   * A BOOLEAN, not a function, because this object crosses the durable workflow boundary as plain
   * data; a callback here would fail to serialize and take chat down, which is the failure
   * `tool-registrations.ts:44-50` records.
   */
  cachePrompt?: boolean
  /**
   * ENG-848 — OpenRouter's `reasoning` request field, e.g. `{ effort: 'none' }` for a model that
   * would otherwise think before every step. Plain data for the same reason as `cachePrompt`. Added
   * to the body as-is (the provider's own `reasoning_effort` mapping drops `'none'`); omitted
   * entirely when unset, so a model that was never measured with it bills exactly as before.
   */
  reasoning?: OpenRouterReasoning
}

/**
 * OpenRouter can report an upstream failure as HTTP 200 with `{ error }`. AI SDK providers treat a
 * 2xx response as a model response, so normalize that envelope into an HTTP failure before their
 * parser sees it. This mirrors the guard in `callOpenRouterBase`.
 */
function normalizeOpenRouterFetch(baseFetch: WorkflowFetch): WorkflowFetch {
  return async (input, init) => {
    const response = await baseFetch(input, init)
    const contentType = response.headers.get('content-type') ?? ''
    if (!response.ok || !contentType.includes('application/json')) return response

    const body = await response.clone().json().catch(() => null) as {
      error?: { code?: number; message?: string } | string
    } | null
    if (!body?.error) return response

    const code = typeof body.error === 'object' ? body.error.code : undefined
    const status = typeof code === 'number' && code >= 400 && code <= 599 ? code : 502
    return new Response(JSON.stringify(body), {
      status,
      headers: response.headers,
    })
  }
}

class OpenRouterWorkflowLanguageModel implements LanguageModelV4 {
  readonly specificationVersion = 'v4'
  readonly modelId: string
  private readonly referer?: string
  private readonly meter?: OpenRouterWorkflowModelMeter
  private readonly cachePrompt?: boolean
  private readonly reasoning?: OpenRouterReasoning
  private readonly delegate: LanguageModelV4

  constructor(modelId: string, options: OpenRouterWorkflowModelOptions = {}) {
    this.modelId = modelId
    this.referer = options.referer
    this.meter = options.meter
    this.cachePrompt = options.cachePrompt
    this.reasoning = options.reasoning
    const reasoning = options.reasoning
    // Order matters, outermost first:
    //   meter → cache breakpoint → error normalizer → real fetch
    // The meter is outermost so it times and prices the request the provider ACTUALLY receives,
    // breakpoint included, and so `cached_tokens` lands on the row that proves caching works. The
    // normalizer stays innermost so a wrapped-200 failure is recorded with the status it assigns
    // rather than as a healthy 200.
    const baseFetch = normalizeOpenRouterFetch(options.fetch ?? globalThis.fetch)
    const cached = options.cachePrompt ? withPromptCache(baseFetch) : baseFetch
    const fetch = options.meter
      ? meteredFetch(cached, {
          label: 'agent',
          tag: options.meter.tag,
          workspaceId: options.meter.workspaceId ?? null,
          taskId: options.meter.taskId ?? null,
        })
      : cached
    const provider = createOpenAICompatible({
      name: 'openrouter',
      baseURL: OPENROUTER_BASE_URL,
      apiKey: options.apiKey ?? process.env.OPENROUTER_API_KEY,
      headers: {
        'HTTP-Referer': options.referer
          ?? process.env.NEXT_PUBLIC_SITE_URL
          ?? process.env.NEXT_PUBLIC_APP_URL
          ?? 'http://localhost:3000',
        'X-Title': 'A47 WorkflowAgent Runtime',
      },
      fetch,
      includeUsage: true,
      ...(reasoning ? { transformRequestBody: (body: Record<string, unknown>) => ({ ...body, reasoning }) } : {}),
    })
    this.delegate = provider.chatModel(modelId)
  }

  static [WORKFLOW_SERIALIZE](model: OpenRouterWorkflowLanguageModel) {
    return {
      modelId: model.modelId,
      referer: model.referer,
      meter: model.meter,
      cachePrompt: model.cachePrompt,
      reasoning: model.reasoning,
    }
  }

  static [WORKFLOW_DESERIALIZE](options: {
    modelId: string
    referer?: string
    meter?: OpenRouterWorkflowModelMeter
    cachePrompt?: boolean
    reasoning?: OpenRouterReasoning
  }) {
    return new OpenRouterWorkflowLanguageModel(options.modelId, {
      referer: options.referer,
      meter: options.meter,
      cachePrompt: options.cachePrompt,
      reasoning: options.reasoning,
    })
  }

  get provider() {
    return this.delegate.provider
  }

  get supportedUrls() {
    return this.delegate.supportedUrls
  }

  doGenerate: LanguageModelV4['doGenerate'] = (options) =>
    this.delegate.doGenerate(options)

  doStream: LanguageModelV4['doStream'] = (options) =>
    this.delegate.doStream(options)
}

/** Central OpenRouter LanguageModel adapter used by the durable WorkflowAgent runtime. */
export function createOpenRouterWorkflowModel(
  modelId: string,
  options: OpenRouterWorkflowModelOptions = {},
) {
  return new OpenRouterWorkflowLanguageModel(modelId, options)
}
