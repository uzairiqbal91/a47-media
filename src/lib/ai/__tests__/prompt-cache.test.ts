import { describe, expect, it, vi } from 'vitest'

import { withCacheBreakpoint, withPromptCache } from '../prompt-cache'

/**
 * ENG-571 — what the cache breakpoint must and must not do.
 *
 * The upside is measured (a repeated agent step costs $0.0607 uncached and $0.0105 cached), so
 * these tests are about the downside: this sits on the request path of every chat turn, and a
 * rewrite that malforms a body would take chat down for a saving.
 */

const LONG_SYSTEM = 'You are the A47 newsroom assistant. '.repeat(400) // ~14k chars

const anthropicBody = (system = LONG_SYSTEM) => ({
  model: 'anthropic/claude-sonnet-4.5',
  messages: [
    { role: 'system', content: system },
    { role: 'user', content: 'what should we publish?' },
  ],
  tools: [{ type: 'function', function: { name: 'search_articles' } }],
  stream: true,
})

describe('withCacheBreakpoint', () => {
  it('wraps a long Anthropic system message in a cached content block', () => {
    const out = withCacheBreakpoint(anthropicBody()) as {
      messages: Array<{ role: string; content: unknown }>
      tools: unknown
      stream: unknown
    }

    expect(out.messages[0]).toEqual({
      role: 'system',
      content: [{ type: 'text', text: LONG_SYSTEM, cache_control: { type: 'ephemeral', ttl: '1h' } }],
    })
    // Everything else survives untouched — the user turn, the tools, the stream flag.
    expect(out.messages[1]).toEqual({ role: 'user', content: 'what should we publish?' })
    expect(out.tools).toEqual([{ type: 'function', function: { name: 'search_articles' } }])
    expect(out.stream).toBe(true)
  })

  it('leaves non-Anthropic models alone — they cache automatically', () => {
    for (const model of ['openai/gpt-5.6-sol', 'google/gemini-3.8-flash', 'x-ai/grok-4.6', 'deepseek/deepseek-v4-pro']) {
      const body = { ...anthropicBody(), model }
      expect(withCacheBreakpoint(body)).toBe(body)
    }
  })

  it('leaves a short system message alone: below the provider minimum a breakpoint buys nothing', () => {
    const body = anthropicBody('short brief')
    expect(withCacheBreakpoint(body)).toBe(body)
  })

  it('never double-wraps content that is already structured', () => {
    const body = {
      model: 'anthropic/claude-sonnet-4.5',
      messages: [
        { role: 'system', content: [{ type: 'text', text: LONG_SYSTEM, cache_control: { type: 'ephemeral' } }] },
        { role: 'user', content: 'hi' },
      ],
    }
    expect(withCacheBreakpoint(body)).toBe(body)
  })

  it('leaves a body with no system message alone', () => {
    const body = { model: 'anthropic/claude-sonnet-4.5', messages: [{ role: 'user', content: LONG_SYSTEM }] }
    expect(withCacheBreakpoint(body)).toBe(body)
  })

  it('leaves a body with no messages alone', () => {
    const body = { model: 'anthropic/claude-sonnet-4.5' }
    expect(withCacheBreakpoint(body)).toBe(body)
  })
})

describe('withPromptCache', () => {
  it('rewrites the outgoing body and forwards everything else about the request', async () => {
    const base = vi.fn(async () => new Response('{}', { status: 200 }))
    const wrapped = withPromptCache(base as unknown as typeof fetch)

    await wrapped('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: { 'X-Title': 'A47 WorkflowAgent Runtime' },
      body: JSON.stringify(anthropicBody()),
    })

    const [url, init] = base.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://openrouter.ai/api/v1/chat/completions')
    expect(init.method).toBe('POST')
    expect((init.headers as Record<string, string>)['X-Title']).toBe('A47 WorkflowAgent Runtime')
    const sent = JSON.parse(init.body as string)
    expect(sent.messages[0].content[0].cache_control).toEqual({ type: 'ephemeral', ttl: '1h' })
  })

  it('forwards an unparseable body untouched rather than failing the turn', async () => {
    const base = vi.fn(async () => new Response('{}', { status: 200 }))
    const wrapped = withPromptCache(base as unknown as typeof fetch)

    await wrapped('https://openrouter.ai/api/v1/chat/completions', { method: 'POST', body: 'not json' })

    expect((base.mock.calls[0] as unknown as [string, RequestInit])[1].body).toBe('not json')
  })

  it('forwards a request with no body untouched', async () => {
    const base = vi.fn(async () => new Response('{}', { status: 200 }))
    const wrapped = withPromptCache(base as unknown as typeof fetch)

    await wrapped('https://openrouter.ai/api/v1/models')

    expect(base).toHaveBeenCalledTimes(1)
    expect((base.mock.calls[0] as unknown as [string, RequestInit | undefined])[1]).toBeUndefined()
  })
})
