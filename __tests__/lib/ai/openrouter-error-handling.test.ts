/**
 * Tests for the `data.error` body-level check inside `callOpenRouterBase`
 * (U3 one-line fix). The pattern was previously only in
 * `callOpenRouterImageGen`, so non-image callers (chat, vision via the base)
 * silently treated HTTP 200 + body-level error as "invalid response format".
 *
 * We exercise `callOpenRouter` because it routes through `callOpenRouterBase`
 * — that gives us coverage of the base behavior every text caller uses.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

import { callOpenRouter, callOpenRouterWithFinishReason } from '@/lib/ai/openrouter'

function jsonResponse(body: unknown, init: { status?: number } = {}) {
  return {
    ok: (init.status ?? 200) >= 200 && (init.status ?? 200) < 300,
    status: init.status ?? 200,
    json: async () => body,
  } as unknown as Response
}

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn())
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('callOpenRouterBase data.error handling (via callOpenRouter)', () => {
  it('throws with the upstream code in the message when body is { error: { code: 429, message } }', async () => {
    vi.mocked(fetch).mockResolvedValue(
      jsonResponse({ error: { code: 429, message: 'Rate limited by upstream' } })
    )

    await expect(
      callOpenRouter('sys', 'user', { maxRetries: 1 })
    ).rejects.toThrow(/429/)
  })

  it('includes a user-friendly hint for 429 rate-limit errors', async () => {
    vi.mocked(fetch).mockResolvedValue(
      jsonResponse({ error: { code: 429, message: 'Slow down' } })
    )

    await expect(
      callOpenRouter('sys', 'user', { maxRetries: 1 })
    ).rejects.toThrow(/rate limited/i)
  })

  it('throws on 502 body-level error (with maxRetries: 1 to skip the retry path)', async () => {
    vi.mocked(fetch).mockResolvedValue(
      jsonResponse({ error: { code: 502, message: 'Bad gateway' } })
    )

    await expect(
      callOpenRouter('sys', 'user', { maxRetries: 1 })
    ).rejects.toThrow(/502/)
  })

  it('returns content normally when body has { choices } and no error', async () => {
    vi.mocked(fetch).mockResolvedValue(
      jsonResponse({
        choices: [{ message: { content: 'hello world' } }],
      })
    )

    const result = await callOpenRouter('sys', 'user', { maxRetries: 1 })
    expect(result).toBe('hello world')
  })

  it('returns successful model, finish reason, and normalized token usage on the detailed path', async () => {
    vi.mocked(fetch).mockResolvedValue(
      jsonResponse({
        model: 'anthropic/claude-sonnet-4.5',
        choices: [{ message: { content: '{"body":"complete"}' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 120, completion_tokens: 80, total_tokens: 200 },
      }),
    )

    const completion = await callOpenRouterWithFinishReason('sys', 'user', { maxRetries: 1 })

    expect(completion).toEqual({
      content: '{"body":"complete"}',
      finishReason: 'stop',
      model: 'anthropic/claude-sonnet-4.5',
      usage: { promptTokens: 120, completionTokens: 80, totalTokens: 200 },
      // ENG-482 — always present, and EMPTY on a non-search call like this one. The citation
      // envelope only exists when the web plugin ran; an empty array here is the proof that a
      // plain completion cannot smuggle one in.
      annotationUrls: [],
      // ENG-1041 — the call's cost and request id, for the cost ledger. Null when the provider sent
      // neither: an unknown cost, never a zero.
      costUsd: null,
      requestId: null,
    })
  })

  it('handles string-form data.error without exposing its contents', async () => {
    vi.mocked(fetch).mockResolvedValue(jsonResponse({ error: 'PRIVATE_PROVIDER_BODY_CANARY' }))

    let thrown: unknown
    try {
      await callOpenRouter('sys', 'user', { maxRetries: 1 })
    } catch (error) {
      thrown = error
    }

    expect(thrown).toBeInstanceOf(Error)
    expect((thrown as Error).message).toContain('OpenRouter API error')
    expect((thrown as Error).message).not.toContain('PRIVATE_PROVIDER_BODY_CANARY')
  })

  it('handles object-form data.error without exposing its contents', async () => {
    vi.mocked(fetch).mockResolvedValue(
      jsonResponse({ error: { message: 'PRIVATE_PROVIDER_BODY_CANARY' } })
    )

    let thrown: unknown
    try {
      await callOpenRouter('sys', 'user', { maxRetries: 1 })
    } catch (error) {
      thrown = error
    }

    expect(thrown).toBeInstanceOf(Error)
    expect((thrown as Error).message).toContain('OpenRouter API error')
    expect((thrown as Error).message).not.toContain('PRIVATE_PROVIDER_BODY_CANARY')
  })

  it('surfaces body-level errors instead of "Invalid response format"', async () => {
    // Regression: before U3 fix, body-level errors fell through to the
    // !data.choices branch and surfaced as "Invalid response format from
    // OpenRouter API", hiding the upstream code from logs and users.
    vi.mocked(fetch).mockResolvedValue(
      jsonResponse({ error: { code: 429, message: 'rate limit' } })
    )

    await expect(
      callOpenRouter('sys', 'user', { maxRetries: 1 })
    ).rejects.not.toThrow(/Invalid response format/)
  })
})
