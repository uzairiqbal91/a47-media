import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { callOpenRouter, callOpenRouterWithFinishReason } from '../openrouter'
import { onAiUsage, type AiUsageEvent } from '../usage-meter'

/**
 * ENG-571 — the meter observes the shared OpenRouter caller. What must stay true:
 *
 *  1. It records the job `tag`, the model, tokens, cost and a duration for a successful call.
 *  2. It records ONE row PER ATTEMPT, so a retried failure is visible as a failure rather than
 *     hidden inside the success that followed it. (`openrouter-attempt-budget.test.ts` pins that
 *     `maxRetries` counts attempts; this pins that the meter agrees with that count.)
 *  3. It asks OpenRouter for its own cost figure — without `usage: { include: true }` the
 *     `cost` field never arrives and every cost number in the assessment would be an estimate.
 *  4. It changes nothing the caller sees: same content, same finish reason, same request count.
 */

function okResponse(body: Record<string, unknown>) {
  return { ok: true, status: 200, json: async () => body }
}

const COMPLETION = {
  id: 'gen-1',
  model: 'anthropic/claude-sonnet-4.5',
  choices: [{ message: { content: 'hello' }, finish_reason: 'stop' }],
  usage: {
    prompt_tokens: 120,
    completion_tokens: 8,
    total_tokens: 128,
    cost: 0.00048,
    prompt_tokens_details: { cached_tokens: 100 },
    completion_tokens_details: { reasoning_tokens: 3 },
  },
}

let fetchMock: ReturnType<typeof vi.fn>
let events: AiUsageEvent[]
let stopListening: () => void

beforeEach(() => {
  process.env.OPENROUTER_API_KEY = 'test-key'
  fetchMock = vi.fn().mockResolvedValue(okResponse(COMPLETION))
  vi.stubGlobal('fetch', fetchMock)
  events = []
  stopListening = onAiUsage((event) => events.push(event))
})

afterEach(() => {
  stopListening()
  vi.unstubAllGlobals()
})

describe('the usage meter observes every OpenRouter call', () => {
  it('records the tag, model, tokens and cost of a successful call', async () => {
    const content = await callOpenRouter('sys', 'user', { tag: 'writer.article', maxRetries: 1 })

    expect(content).toBe('hello')
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({
      label: 'chat:API',
      tag: 'writer.article',
      requestedModel: 'anthropic/claude-sonnet-4.5',
      returnedModel: 'anthropic/claude-sonnet-4.5',
      status: 'ok',
      httpStatus: 200,
      attempt: 1,
      promptTokens: 120,
      completionTokens: 8,
      reasoningTokens: 3,
      cachedTokens: 100,
      costUsd: 0.00048,
      finishReason: 'stop',
      requestId: 'gen-1',
    })
    expect(events[0]!.durationMs).toBeGreaterThanOrEqual(0)
  })

  it('asks OpenRouter to return its own cost figure', async () => {
    await callOpenRouter('sys', 'user', { maxRetries: 1 })

    const body = JSON.parse((fetchMock.mock.calls[0] as [string, RequestInit])[1].body as string)
    expect(body.usage).toEqual({ include: true })
    // The caller's own payload still wins: a payload key must never be clobbered by the accounting
    // spread that precedes it.
    expect(body.model).toBe('anthropic/claude-sonnet-4.5')
  })

  it('does not let the accounting flag overwrite a caller field', async () => {
    await callOpenRouter('sys', 'user', { model: 'openai/gpt-5.6-sol', temperature: 0, maxRetries: 1 })

    const body = JSON.parse((fetchMock.mock.calls[0] as [string, RequestInit])[1].body as string)
    expect(body.model).toBe('openai/gpt-5.6-sol')
    expect(body.temperature).toBe(0)
  })

  it('records one row per attempt: a retried 500 leaves a failure row and a success row', async () => {
    fetchMock
      .mockResolvedValueOnce({ ok: false, status: 500, json: async () => ({ error: 'upstream' }) })
      .mockResolvedValueOnce(okResponse(COMPLETION))

    const content = await callOpenRouter('sys', 'user', { tag: 'judge.red-line', maxRetries: 2 })

    expect(content).toBe('hello')
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(events.map((e) => [e.status, e.attempt, e.httpStatus])).toEqual([
      ['error', 1, 500],
      ['ok', 2, 200],
    ])
    expect(events.every((e) => e.tag === 'judge.red-line')).toBe(true)
  })

  it('records exactly one row for a non-retryable 400, matching the single request sent', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 400, json: async () => ({ error: 'bad model' }) })

    await expect(callOpenRouter('sys', 'user', { maxRetries: 3 })).rejects.toThrow()

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({ status: 'error', httpStatus: 400, attempt: 1 })
  })

  it('records a wrapped-200 error envelope as a failure, not a success', async () => {
    // OpenRouter reports some upstream failures as HTTP 200 with an `error` body. A meter that
    // reads the HTTP status alone would file this as a healthy call with no tokens.
    fetchMock.mockResolvedValue(okResponse({ error: { code: 429, message: 'rate limited' } }))

    await expect(callOpenRouter('sys', 'user', { maxRetries: 1 })).rejects.toThrow()

    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({ status: 'error', httpStatus: 429 })
  })

  it('leaves the completion the caller receives untouched', async () => {
    const completion = await callOpenRouterWithFinishReason('sys', 'user', { tag: 'writer.repair', maxRetries: 1 })

    expect(completion).toMatchObject({
      content: 'hello',
      finishReason: 'stop',
      model: 'anthropic/claude-sonnet-4.5',
      usage: { promptTokens: 120, completionTokens: 8, totalTokens: 128 },
    })
    expect(events).toHaveLength(1)
  })

  it('records a call that carries no tag rather than skipping it', async () => {
    await callOpenRouter('sys', 'user', { maxRetries: 1 })

    expect(events).toHaveLength(1)
    expect(events[0]!.tag).toBeNull()
  })
})
