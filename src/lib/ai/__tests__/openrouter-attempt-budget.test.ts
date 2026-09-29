import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { callOpenRouter, callOpenRouterImageGen } from '../openrouter'

/**
 * `maxRetries` counts ATTEMPTS, not retries.
 *
 * The loop is `for (attempt = 0; attempt < maxRetries; attempt++)`, so the number is how many times
 * the request is SENT — `1` means one call and no retry, which is what every caller in this
 * codebase means by it. Read as "how many retries are allowed", `0` looks like the careful choice
 * for a best-effort pass on a budget. It used to send nothing at all and throw
 * "Failed API after 0 attempts" before touching the network; since ENG-892 it is clamped to one.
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

  it('sends ONE request for maxRetries: 0 — a value below 1 is never "send nothing" (ENG-892)', async () => {
    // The trap, closed at the root. A caller that wanted "one call, no retries" and wrote 0 used to
    // get a guaranteed failure before the network, which its catch block read as "the provider was
    // down" — four times in this codebase. Now 0 (or a negative) is one attempt, with a warning.
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const content = await callOpenRouter('sys', 'user', { maxRetries: 0 })
    expect(content).toBe('hello')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await callOpenRouter('sys', 'user', { maxRetries: -2 })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    warn.mockRestore()
  })

  it('warns once PER TAG, so every caller that passed 0 is named (PR #1257 r2, #12)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    await callOpenRouter('sys', 'user', { maxRetries: 0, tag: 'test.tag-a' })
    await callOpenRouter('sys', 'user', { maxRetries: 0, tag: 'test.tag-a' })
    await callOpenRouter('sys', 'user', { maxRetries: 0, tag: 'test.tag-b' })
    const tags = warn.mock.calls.map((call) => (call[1] as { tag?: string } | undefined)?.tag).filter((tag) => tag?.startsWith('test.'))
    expect(tags).toEqual(['test.tag-a', 'test.tag-b'])
    warn.mockRestore()
  })

  it('the image loop clamps too: maxRetries 0 sends ONE image request (PR #1257 r2, #8)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ choices: [{ message: { content: '', images: [{ image_url: { url: 'data:image/png;base64,QUJD' } }] } }] }),
    })
    const result = await callOpenRouterImageGen('a picture', { model: 'google/gemini-2.5-flash-image', maxRetries: 0, tag: 'test.image' })
    expect(result.base64Data).toBe('QUJD')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    warn.mockRestore()
  })
})
