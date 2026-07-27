import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import type { LanguageModelV4 } from '@ai-sdk/provider'
import { WORKFLOW_DESERIALIZE, WORKFLOW_SERIALIZE } from '@ai-sdk/provider-utils'

const OPENROUTER_BASE_URL = 'https://openrouter.ai/api/v1'

type WorkflowFetch = typeof globalThis.fetch

export interface OpenRouterWorkflowModelOptions {
  apiKey?: string
  referer?: string
  fetch?: WorkflowFetch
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
  private readonly delegate: LanguageModelV4

  constructor(modelId: string, options: OpenRouterWorkflowModelOptions = {}) {
    this.modelId = modelId
    this.referer = options.referer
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
      fetch: normalizeOpenRouterFetch(options.fetch ?? globalThis.fetch),
      includeUsage: true,
    })
    this.delegate = provider.chatModel(modelId)
  }

  static [WORKFLOW_SERIALIZE](model: OpenRouterWorkflowLanguageModel) {
    return {
      modelId: model.modelId,
      referer: model.referer,
    }
  }

  static [WORKFLOW_DESERIALIZE](options: { modelId: string; referer?: string }) {
    return new OpenRouterWorkflowLanguageModel(options.modelId, {
      referer: options.referer,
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
