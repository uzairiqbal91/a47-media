import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  meteredFetch,
  parseOpenRouterUsage,
  parseStreamedUsage,
  recordAiUsage,
} from '../usage-meter'

/**
 * ENG-571 — the usage meter must be invisible to every model call it observes: never a second
 * request under a test that counts them, never an error that reaches the caller, and never a
 * dropped stream byte. These tests pin each of those, plus the parse of the one envelope
 * OpenRouter returns cost in.
 */

const SUPABASE_URL = 'https://example.supabase.co'
const TASK_ID = '55555555-5555-4555-8555-555555555555'

function enableMeter() {
  process.env.AI_USAGE_METER = 'on'
  process.env.NEXT_PUBLIC_SUPABASE_URL = SUPABASE_URL
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-key'
}

let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 201 })
  vi.stubGlobal('fetch', fetchMock)
  delete process.env.AI_USAGE_METER
  delete process.env.NEXT_PUBLIC_SUPABASE_URL
  delete process.env.SUPABASE_SERVICE_ROLE_KEY
})

afterEach(() => {
  vi.unstubAllGlobals()
  delete process.env.AI_USAGE_METER
})

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('recordAiUsage', () => {
  it('is a no-op under Vitest unless explicitly switched on', async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = SUPABASE_URL
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-key'
    recordAiUsage({ label: 'chat:API', requestedModel: 'm', status: 'ok', durationMs: 1 })
    await flush()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('is a no-op without Supabase credentials even when switched on', async () => {
    process.env.AI_USAGE_METER = 'on'
    recordAiUsage({ label: 'chat:API', requestedModel: 'm', status: 'ok', durationMs: 1 })
    await flush()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('posts one row to the REST endpoint with the service role, snake_cased', async () => {
    enableMeter()
    recordAiUsage({
      label: 'chat:API',
      tag: 'writer.article',
      requestedModel: 'anthropic/claude-sonnet-4.5',
      returnedModel: 'anthropic/claude-sonnet-4.5',
      status: 'ok',
      httpStatus: 200,
      durationMs: 1234.6,
      promptTokens: 10,
      completionTokens: 5,
      costUsd: 0.0012,
      finishReason: 'stop',
    })
    await flush()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe(`${SUPABASE_URL}/rest/v1/ai_call_usage`)
    const headers = init.headers as Record<string, string>
    expect(headers.Authorization).toBe('Bearer service-key')
    expect(headers.Prefer).toBe('return=minimal')
    const row = JSON.parse(init.body as string)
    expect(row).toMatchObject({
      label: 'chat:API',
      tag: 'writer.article',
      requested_model: 'anthropic/claude-sonnet-4.5',
      status: 'ok',
      http_status: 200,
      duration_ms: 1235,
      prompt_tokens: 10,
      completion_tokens: 5,
      cost_usd: 0.0012,
      finish_reason: 'stop',
      attempt: 1,
      streamed: false,
    })
  })

  it('swallows a failing insert rather than surfacing it', async () => {
    enableMeter()
    fetchMock.mockRejectedValueOnce(new Error('network down'))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(() =>
      recordAiUsage({ label: 'chat:API', requestedModel: 'm', status: 'ok', durationMs: 1 }),
    ).not.toThrow()
    await flush()
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('insert failed'))
    warn.mockRestore()
  })
})

describe('parseOpenRouterUsage', () => {
  it('reads tokens, cached/reasoning details, and OpenRouter cost', () => {
    expect(
      parseOpenRouterUsage({
        prompt_tokens: 100,
        completion_tokens: 20,
        total_tokens: 120,
        cost: 0.00045,
        prompt_tokens_details: { cached_tokens: 80 },
        completion_tokens_details: { reasoning_tokens: 7 },
      }),
    ).toEqual({
      promptTokens: 100,
      completionTokens: 20,
      totalTokens: 120,
      costUsd: 0.00045,
      cachedTokens: 80,
      reasoningTokens: 7,
    })
  })

  it('returns null for a missing envelope and nulls for missing fields', () => {
    expect(parseOpenRouterUsage(undefined)).toBeNull()
    expect(parseOpenRouterUsage({ prompt_tokens: 3 })).toMatchObject({
      promptTokens: 3,
      completionTokens: null,
      costUsd: null,
      cachedTokens: null,
    })
  })
})

describe('parseStreamedUsage', () => {
  it('finds the usage chunk at the tail of an SSE body', () => {
    const sse = [
      'data: {"id":"gen-1","model":"x/y","choices":[{"delta":{"content":"hi"}}]}',
      'data: {"id":"gen-1","model":"x/y","choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":4,"completion_tokens":1,"cost":0.001}}',
      'data: [DONE]',
      '',
    ].join('\n')
    expect(parseStreamedUsage(sse)).toEqual({
      usage: expect.objectContaining({ promptTokens: 4, completionTokens: 1, costUsd: 0.001 }),
      model: 'x/y',
      id: 'gen-1',
      finishReason: 'stop',
    })
  })
})

describe('meteredFetch', () => {
  it('adds usage accounting to the body and records a non-streaming response without consuming it', async () => {
    enableMeter()
    const upstream = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(init?.body as string)
      expect(body.usage).toEqual({ include: true })
      expect(body.model).toBe('openai/gpt-5.6-sol')
      return new Response(
        JSON.stringify({
          id: 'gen-9',
          model: 'openai/gpt-5.6-sol',
          choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 11, completion_tokens: 2, cost: 0.0003 },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )
    })
    const wrapped = meteredFetch(upstream as unknown as typeof fetch, { label: 'agent', tag: 'agent.chat', taskId: TASK_ID })
    const res = await wrapped('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      body: JSON.stringify({ model: 'openai/gpt-5.6-sol', messages: [] }),
    })
    // The caller's body is intact.
    expect((await res.json()).choices[0].message.content).toBe('ok')
    await flush()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const row = JSON.parse((fetchMock.mock.calls[0] as [string, RequestInit])[1].body as string)
    expect(row).toMatchObject({
      label: 'agent',
      tag: 'agent.chat',
      task_id: TASK_ID,
      requested_model: 'openai/gpt-5.6-sol',
      returned_model: 'openai/gpt-5.6-sol',
      prompt_tokens: 11,
      completion_tokens: 2,
      cost_usd: 0.0003,
      finish_reason: 'stop',
      request_id: 'gen-9',
      streamed: false,
    })
  })

  it('tees a streamed response: the caller reads every byte, the meter records the tail', async () => {
    enableMeter()
    const chunks = [
      'data: {"id":"gen-2","model":"x/y","choices":[{"delta":{"content":"hel"}}]}\n\n',
      'data: {"id":"gen-2","model":"x/y","choices":[{"delta":{"content":"lo"}}]}\n\n',
      'data: {"id":"gen-2","model":"x/y","choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":7,"completion_tokens":2,"cost":0.0002}}\n\n',
      'data: [DONE]\n\n',
    ]
    const encoder = new TextEncoder()
    const upstream = vi.fn(async () =>
      new Response(
        new ReadableStream({
          start(controller) {
            for (const c of chunks) controller.enqueue(encoder.encode(c))
            controller.close()
          },
        }),
        { status: 200, headers: { 'content-type': 'text/event-stream' } },
      ),
    )
    const wrapped = meteredFetch(upstream as unknown as typeof fetch, { label: 'agent', tag: 'agent.chat' })
    const res = await wrapped('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      body: JSON.stringify({ model: 'x/y', messages: [], stream: true }),
    })
    const text = await res.text()
    expect(text).toBe(chunks.join(''))
    await flush()
    await flush()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const row = JSON.parse((fetchMock.mock.calls[0] as [string, RequestInit])[1].body as string)
    expect(row).toMatchObject({
      streamed: true,
      prompt_tokens: 7,
      completion_tokens: 2,
      cost_usd: 0.0002,
      finish_reason: 'stop',
      request_id: 'gen-2',
    })
    expect(typeof row.ttft_ms).toBe('number')
  })

  it('records an error row when the upstream rejects, and rethrows', async () => {
    enableMeter()
    const upstream = vi.fn(async () => {
      throw new Error('boom')
    })
    const wrapped = meteredFetch(upstream as unknown as typeof fetch, { label: 'agent' })
    await expect(
      wrapped('https://openrouter.ai/api/v1/chat/completions', { method: 'POST', body: JSON.stringify({ model: 'm' }) }),
    ).rejects.toThrow('boom')
    await flush()
    const row = JSON.parse((fetchMock.mock.calls[0] as [string, RequestInit])[1].body as string)
    expect(row).toMatchObject({ status: 'error', error_message: 'boom', requested_model: 'm' })
  })
})
