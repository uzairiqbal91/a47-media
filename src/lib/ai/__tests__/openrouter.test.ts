import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  DEAD_MODEL_PIN_NOTE,
  callOpenRouterVision,
  callOpenRouterVisionDetailed,
  callOpenRouterWithFinishReason,
  deadModelPinSuffix,
} from '@/lib/ai/openrouter'
import { isDeadModelPinError } from '@/lib/agent/watch-video'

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

describe('ENG-2467 — a dead model pin is named in fixed words (the provider text is never kept)', () => {
  // The bodies OpenRouter sent on 28 Nov (probed): no provider, banned on our organisation, not a model.
  const bodies = [
    [404, 'No allowed providers are available for the selected model. Providers serving google/gemini-4-hydrogen-20261112: google-vertex, google-ai-studio, but your request\'s provider.only preference permits only: openai.'],
    [403, 'Model google/gemini-4-neon-20261118 is banned'],
    [400, 'google/gemini-4-nosuchmodel is not a valid model ID'],
  ] as const

  beforeEach(() => { process.env.OPENROUTER_API_KEY = 'test-key' })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    delete process.env.OPENROUTER_API_KEY
  })

  it.each(bodies)('HTTP %s with a dead-pin body: the error says so, and the fallbacks can read it', async (status, message) => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: { message, code: status } }), { status })))
    const thrown = await callOpenRouterWithFinishReason('s', 'u', { model: 'google/gemini-4-hydrogen', maxRetries: 1 }).catch((e: Error) => e)
    expect((thrown as Error).message).toBe(`Failed API after 1 attempts. OpenRouter API error: ${status} (${DEAD_MODEL_PIN_NOTE})`)
    expect(isDeadModelPinError((thrown as Error).message)).toBe(true)
    // Never the provider's own words.
    expect((thrown as Error).message).not.toContain('google-vertex')
  })

  it('any other 4xx stays a plain status: a moderation refusal or a bad video is never another model\'s job', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    for (const [status, message] of [[403, 'Your chosen model requires moderation and your input was flagged'], [404, 'video not found'], [400, 'Cannot fetch content from the provided URL.'], [404, 'No endpoints found that support image input'], [404, 'No endpoints found matching your data policy']] as const) {
      vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: { message, code: status } }), { status })))
      const thrown = await callOpenRouterWithFinishReason('s', 'u', { maxRetries: 1 }).catch((e: Error) => e)
      expect((thrown as Error).message).toBe(`Failed API after 1 attempts. OpenRouter API error: ${status}`)
      expect(isDeadModelPinError((thrown as Error).message)).toBe(false)
    }
  })

  it('a 200 that carries the dead-pin error in its body is named the same way', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: { code: 404, message: 'No endpoints found for google/gemini-4-hydrogen.' } }), { status: 200 })))
    const thrown = await callOpenRouterWithFinishReason('s', 'u', { maxRetries: 1 }).catch((e: Error) => e)
    expect(isDeadModelPinError((thrown as Error).message)).toBe(true)
  })

  it('a 5xx body is never read (it is retried at once)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const text = vi.fn(async () => 'No allowed providers are available for the selected model.')
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 503, text }) as unknown as Response))
    const thrown = await callOpenRouterWithFinishReason('s', 'u', { maxRetries: 1 }).catch((e: Error) => e)
    expect((thrown as Error).message).toBe('Failed API after 1 attempts. OpenRouter API error: 503')
    expect(text).not.toHaveBeenCalled()
  })

  it('deadModelPinSuffix — PURE', () => {
    expect(deadModelPinSuffix('Model google/gemini-4-neon-20261118 is banned')).toBe(` (${DEAD_MODEL_PIN_NOTE})`)
    expect(deadModelPinSuffix('rate limited')).toBe('')
    expect(deadModelPinSuffix(undefined)).toBe('')
  })
})
