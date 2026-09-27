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

  describe('ENG-848 — an OpenAI model (GPT-6 Sol) through the same factory', () => {
    function captureFetch(reply: Record<string, unknown>) {
      const bodies: Array<Record<string, unknown>> = []
      const fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>)
        return Response.json(reply)
      })
      return { fetch, bodies }
    }
    const textReply = {
      id: 'chatcmpl-1', created: 1, model: 'openai/gpt-6-sol',
      choices: [{ index: 0, message: { role: 'assistant', content: 'done' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 },
    }
    // Long enough to clear the cache helper's minimum, so only the model decides whether it fires.
    const longSystem = 'You are the agent. '.repeat(1_000)

    it('sends `reasoning` as OpenRouter expects it, and it survives the durable boundary', async () => {
      const { fetch, bodies } = captureFetch(textReply)
      const model = createOpenRouterWorkflowModel('openai/gpt-6-sol', {
        apiKey: 'test-key', fetch, reasoning: { effort: 'none' },
      })
      const modelClass = model.constructor as typeof model.constructor & {
        [WORKFLOW_SERIALIZE]: (value: typeof model) => unknown
        [WORKFLOW_DESERIALIZE]: (value: unknown) => typeof model
      }
      expect(modelClass[WORKFLOW_SERIALIZE](model)).toMatchObject({ modelId: 'openai/gpt-6-sol', reasoning: { effort: 'none' } })

      await model.doGenerate({ prompt } as never)
      expect(bodies[0]).toMatchObject({ model: 'openai/gpt-6-sol', reasoning: { effort: 'none' } })
      // The provider's own mapping would drop 'none'; nothing else should carry a thinking field.
      expect(bodies[0]).not.toHaveProperty('reasoning_effort')
    })

    it('sends no reasoning field when none was asked for (Sonnet turns bill as before)', async () => {
      const { fetch, bodies } = captureFetch(textReply)
      const model = createOpenRouterWorkflowModel('anthropic/claude-sonnet-4.5', { apiKey: 'test-key', fetch })
      await model.doGenerate({ prompt } as never)
      expect(bodies[0]).not.toHaveProperty('reasoning')
    })

    it('adds no Anthropic cache_control block to an OpenAI request, even with cachePrompt on', async () => {
      const sol = captureFetch(textReply)
      await createOpenRouterWorkflowModel('openai/gpt-6-sol', { apiKey: 'test-key', fetch: sol.fetch, cachePrompt: true, reasoning: { effort: 'none' } })
        .doGenerate({ prompt: [{ role: 'system', content: longSystem }, ...prompt] } as never)
      expect(JSON.stringify(sol.bodies[0])).not.toContain('cache_control')
      expect((sol.bodies[0].messages as Array<{ content: unknown }>)[0].content).toBe(longSystem)

      // The control: the same call on Sonnet does get the breakpoint, so the check above is live.
      const sonnet = captureFetch(textReply)
      await createOpenRouterWorkflowModel('anthropic/claude-sonnet-4.5', { apiKey: 'test-key', fetch: sonnet.fetch, cachePrompt: true })
        .doGenerate({ prompt: [{ role: 'system', content: longSystem }, ...prompt] } as never)
      expect(JSON.stringify(sonnet.bodies[0])).toContain('cache_control')
    })

    it('round-trips a tool call and its result in the plain OpenAI chat shape', async () => {
      const { fetch, bodies } = captureFetch({
        ...textReply,
        choices: [{
          index: 0,
          message: {
            role: 'assistant', content: null,
            tool_calls: [{ id: 'call_2', type: 'function', function: { name: 'research_topic', arguments: '{"topic":"rates"}' } }],
          },
          finish_reason: 'tool_calls',
        }],
      })
      const model = createOpenRouterWorkflowModel('openai/gpt-6-sol', { apiKey: 'test-key', fetch, cachePrompt: true, reasoning: { effort: 'none' } })
      const result = await model.doGenerate({
        prompt: [
          { role: 'system', content: longSystem },
          { role: 'user', content: [{ type: 'text', text: 'Read this link' }] },
          { role: 'assistant', content: [{ type: 'tool-call', toolCallId: 'call_1', toolName: 'read_social_post', input: { url: 'https://x.com/a/status/1' } }] },
          { role: 'tool', content: [{ type: 'tool-result', toolCallId: 'call_1', toolName: 'read_social_post', output: { type: 'json', value: { text: 'the post' } } }] },
        ],
        tools: [{ type: 'function', name: 'research_topic', description: 'Research', inputSchema: { type: 'object', properties: { topic: { type: 'string' } }, required: ['topic'] } }],
      } as never)

      const messages = bodies[0].messages as Array<Record<string, unknown>>
      expect(messages[2]).toMatchObject({ role: 'assistant', tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'read_social_post' } }] })
      expect(messages[3]).toMatchObject({ role: 'tool', tool_call_id: 'call_1' })
      expect(bodies[0].tools).toEqual([expect.objectContaining({ type: 'function', function: expect.objectContaining({ name: 'research_topic' }) })])
      expect(JSON.stringify(bodies[0])).not.toContain('cache_control')
      expect(result.content).toContainEqual(expect.objectContaining({ type: 'tool-call', toolCallId: 'call_2', toolName: 'research_topic' }))
      expect(result.finishReason).toMatchObject({ unified: 'tool-calls' })
    })
  })
})
