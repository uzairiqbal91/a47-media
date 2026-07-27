import { describe, expect, it, vi } from 'vitest'
import { WORKFLOW_DESERIALIZE, WORKFLOW_SERIALIZE } from '@ai-sdk/provider-utils'
import { createOpenRouterWorkflowModel } from '../openrouter-workflow-model'

const prompt = [
  { role: 'user', content: [{ type: 'text', text: 'hello' }] },
]

describe('createOpenRouterWorkflowModel', () => {
  it('reconstructs provider functions after a durable workflow boundary', () => {
    const model = createOpenRouterWorkflowModel('anthropic/claude-sonnet-4.5', {
      apiKey: 'test-key',
      referer: 'https://a47.test',
    })
    const modelClass = model.constructor as typeof model.constructor & {
      [WORKFLOW_SERIALIZE]: (value: typeof model) => unknown
      [WORKFLOW_DESERIALIZE]: (value: unknown) => typeof model
    }

    const serialized = modelClass[WORKFLOW_SERIALIZE](model)
    const restored = modelClass[WORKFLOW_DESERIALIZE](serialized)
    const providerConfig = (restored as unknown as {
      delegate?: { config?: { url?: unknown } }
      config?: { url?: unknown }
    }).delegate?.config ?? (restored as unknown as { config?: { url?: unknown } }).config

    expect(providerConfig?.url).toBeTypeOf('function')
  })

  it('keeps WorkflowAgent model traffic behind the central OpenRouter configuration', async () => {
    const baseFetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers)
      expect(headers.get('authorization')).toBe('Bearer test-key')
      expect(headers.get('http-referer')).toBe('https://a47.test')
      expect(headers.get('x-title')).toBe('A47 WorkflowAgent Runtime')

      return Response.json({
        id: 'chatcmpl-1',
        created: 1,
        model: 'anthropic/claude-sonnet-4.5',
        choices: [{
          index: 0,
          message: { role: 'assistant', content: 'hello back' },
          finish_reason: 'stop',
        }],
        usage: { prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 },
      })
    })

    const model = createOpenRouterWorkflowModel('anthropic/claude-sonnet-4.5', {
      apiKey: 'test-key',
      referer: 'https://a47.test',
      fetch: baseFetch,
    })

    const result = await model.doGenerate({ prompt } as never)

    expect(baseFetch).toHaveBeenCalledOnce()
    expect(result.content).toContainEqual({ type: 'text', text: 'hello back' })
  })

  it('turns OpenRouter HTTP-200 error bodies into provider failures', async () => {
    const baseFetch = vi.fn(async () =>
      Response.json({ error: { code: 429, message: 'rate limited upstream' } }),
    )
    const model = createOpenRouterWorkflowModel('anthropic/claude-sonnet-4.5', {
      apiKey: 'test-key',
      referer: 'https://a47.test',
      fetch: baseFetch,
    })

    await expect(model.doGenerate({ prompt } as never)).rejects.toThrow(/rate limited|429/i)
  })
})
