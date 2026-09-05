import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { callOpenRouter } from '../openrouter'

/**
 * `maxRetries` counts ATTEMPTS, not retries.
 *
 * The loop is `for (attempt = 0; attempt < maxRetries; attempt++)`, so the number is how many times
 * the request is SENT — `1` means one call and no retry, which is what every caller in this
 * codebase means by it. Read as "how many retries are allowed", `0` looks like the careful choice
 * for a best-effort pass on a budget. It is not: it sends nothing at all and throws
 * "Failed API after 0 attempts" before touching the network.
 *
 * That shipped once (ENG-477's master-lens coherence pass), and it was invisible, because the
 * caller catches provider failures by design and the caller's own tests mock `callOpenRouter` — a
 * mock accepts any `maxRetries` happily, so nothing between the call site and production could see
 * it. These tests exercise the REAL function against a stubbed `fetch` so the count is observed
 * where it is actually spent.
 */

const OK_RESPONSE = {
  ok: true,
  status: 200,
  json: async () => ({
    choices: [{ message: { content: 'hello' }, finish_reason: 'stop' }],
  }),
}

let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  process.env.OPENROUTER_API_KEY = 'test-key'
  fetchMock = vi.fn().mockResolvedValue(OK_RESPONSE)
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('the OpenRouter attempt budget is a count of calls', () => {
  it('sends exactly one request for maxRetries: 1', async () => {
    const content = await callOpenRouter('sys', 'user', { maxRetries: 1 })

    expect(content).toBe('hello')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('sends NOTHING for maxRetries: 0, and fails without ever asking the provider', async () => {
    // The trap. A caller that wanted "one call, no retries" and wrote 0 gets a guaranteed failure
    // on a path whose catch block reads it as "the provider was down".
    await expect(callOpenRouter('sys', 'user', { maxRetries: 0 })).rejects.toThrow(
      /after 0 attempts/,
    )
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
