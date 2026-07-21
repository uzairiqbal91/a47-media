import { createOpenAICompatible } from '@ai-sdk/openai-compatible'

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

/** Central OpenRouter LanguageModel adapter used only by the durable-runtime spike. */
export function createOpenRouterWorkflowModel(
  modelId: string,
  options: OpenRouterWorkflowModelOptions = {},
) {
  const provider = createOpenAICompatible({
    name: 'openrouter',
    baseURL: OPENROUTER_BASE_URL,
    apiKey: options.apiKey ?? process.env.OPENROUTER_API_KEY,
    headers: {
      'HTTP-Referer': options.referer
        ?? process.env.NEXT_PUBLIC_SITE_URL
        ?? process.env.NEXT_PUBLIC_APP_URL
        ?? 'http://localhost:3000',
      'X-Title': 'Publisher Lens Workflow Spike',
    },
    fetch: normalizeOpenRouterFetch(options.fetch ?? globalThis.fetch),
    includeUsage: true,
  })

  return provider.chatModel(modelId)
}
