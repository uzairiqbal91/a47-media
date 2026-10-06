import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  callOpenRouterVision,
  callOpenRouterVisionDetailed,
} from '@/lib/ai/openrouter'

const okResponse = () => new Response(JSON.stringify({
  model: 'google/gemini-3.1-flash-lite',
  choices: [{ message: { content: 'structured result' }, finish_reason: 'stop' }],
  usage: { prompt_tokens: 12, completion_tokens: 8, total_tokens: 20 },
}), { status: 200, headers: { 'Content-Type': 'application/json' } })

describe('OpenRouter vision compatibility and metadata', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(async () => okResponse()))
    process.env.OPENROUTER_API_KEY = 'test-key'
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    delete process.env.OPENROUTER_API_KEY
  })

  it('keeps callOpenRouterVision content-only while the detailed helper returns metadata', async () => {
    const content = await callOpenRouterVision('system', [], 'rank')
    const detailed = await callOpenRouterVisionDetailed('system', [], 'rank')

    expect(content).toBe('structured result')
    expect(detailed).toEqual({
      content: 'structured result',
      finishReason: 'stop',
      model: 'google/gemini-3.1-flash-lite',
      usage: { promptTokens: 12, completionTokens: 8, totalTokens: 20 },
      annotationUrls: [],
      // ENG-1041 — the cost and request id, so a call can be charged to a client.
      costUsd: expect.toSatisfy((v: unknown) => v === null || typeof v === 'number'),
      requestId: expect.toSatisfy((v: unknown) => v === null || typeof v === 'string'),
    })
  })

  it('passes retry and low-reasoning controls through the detailed vision helper', async () => {
    const fetchMock = fetch as unknown as ReturnType<typeof vi.fn>
    await callOpenRouterVisionDetailed('system', [], 'rank', {
      maxRetries: 1,
      reasoning: { effort: 'low', exclude: true },
    })

    const payload = JSON.parse(fetchMock.mock.calls[0][1].body as string)
    expect(payload.reasoning).toEqual({ effort: 'low', exclude: true })
  })

  it.each([
    ['an HTTP error', 400, { error: { message: 'PRIVATE_PROVIDER_BODY_CANARY', url: 'https://private.example/image.png' } }, 'http_error', 400],
    ['a wrapped HTTP-200 error', 200, { error: { code: 429, message: 'PRIVATE_PROVIDER_BODY_CANARY', authorization: 'Bearer private' } }, 'provider_error', 429],
  ])('redacts provider response bodies from errors and logs for %s', async (_case, status, body, outcome, safeStatus) => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    })))

    let thrown: unknown
    try {
      await callOpenRouterVisionDetailed('system', [], 'rank', { maxRetries: 1 })
    } catch (error) {
      thrown = error
    }

    expect(thrown).toBeInstanceOf(Error)
    expect((thrown as Error).message).toContain(String(status === 200 ? 429 : status))
    expect((thrown as Error).message).not.toContain('PRIVATE_PROVIDER_BODY_CANARY')
    expect((thrown as Error).message).not.toContain('private.example')
    expect((thrown as Error).message).not.toContain('Bearer private')
    expect(errorSpy).toHaveBeenCalledWith('[openrouter] Vision API request failed', {
      attempt: 1,
      outcome,
      status: safeStatus,
    })
    const logged = errorSpy.mock.calls.flat().map(value => String(value)).join(' ')
    expect(logged).not.toContain('PRIVATE_PROVIDER_BODY_CANARY')
    expect(logged).not.toContain('private.example')
    expect(logged).not.toContain('Bearer private')
  })

  it('logs only validated scalars for a non-string provider response', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      model: 'PRIVATE_MODEL_CANARY',
      choices: [{
        message: { content: null },
        finish_reason: 'PRIVATE_FINISH_CANARY',
        native_finish_reason: { private: 'PRIVATE_NATIVE_FINISH_CANARY' },
      }],
      usage: {
        prompt_tokens: 12,
        completion_tokens: 'PRIVATE_TOKEN_CANARY',
        total_tokens: -1,
        private: 'PRIVATE_USAGE_CANARY',
      },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } })))

    const completion = await callOpenRouterVisionDetailed('system', [], 'rank', { maxRetries: 1 })

    expect(completion.content).toBeNull()
    expect(warnSpy).toHaveBeenCalledWith('[openrouter] Vision API returned non-string content — ENG-271', {
      outcome: 'non_string_content',
      status: 200,
      promptTokens: 12,
      completionTokens: null,
      totalTokens: null,
    })
    const logged = warnSpy.mock.calls.flat().map(value => JSON.stringify(value)).join(' ')
    expect(logged).not.toContain('PRIVATE_MODEL_CANARY')
    expect(logged).not.toContain('PRIVATE_FINISH_CANARY')
    expect(logged).not.toContain('PRIVATE_NATIVE_FINISH_CANARY')
    expect(logged).not.toContain('PRIVATE_TOKEN_CANARY')
    expect(logged).not.toContain('PRIVATE_USAGE_CANARY')
  })

  it.each([99, 600, 999, -1, 429.5, '999'])('rejects out-of-range provider status %s from safe diagnostics', async (code) => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      error: { code, message: 'PRIVATE_PROVIDER_BODY_CANARY' },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } })))

    let thrown: unknown
    try {
      await callOpenRouterVisionDetailed('system', [], 'rank', { maxRetries: 1 })
    } catch (error) {
      thrown = error
    }

    expect(thrown).toBeInstanceOf(Error)
    expect((thrown as Error).message).toBe('Failed Vision API after 1 attempts. OpenRouter Vision API error')
    expect(errorSpy).toHaveBeenCalledWith('[openrouter] Vision API request failed', {
      attempt: 1,
      outcome: 'provider_error',
      status: null,
    })
  })
})
