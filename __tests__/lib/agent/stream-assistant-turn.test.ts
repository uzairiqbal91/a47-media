/**
 * Token-by-token streaming of an assistant turn (chat overhaul).
 *
 * Verifies the SSE parser + tool-call delta reassembly in `streamAssistantTurn`: content tokens
 * are emitted incrementally AND accumulated; fragmented tool-call deltas (id/name/arguments split
 * across chunks, keyed by index) reassemble correctly; and an in-stream error event throws.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { streamAssistantTurn, prefixAtBoundary, spliceContinuation } from '@/lib/agent/agent-loop'

/** Build a Response whose body streams the given SSE lines as separate chunks. */
function sseResponse(chunks: string[], ok = true, status = 200): Response {
  const encoder = new TextEncoder()
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const c of chunks) controller.enqueue(encoder.encode(c))
      controller.close()
    },
  })
  return { ok, status, body, text: async () => 'err' } as unknown as Response
}

/**
 * Like sseResponse, but the body ERRORS after emitting the chunks (a no-status network reset). Uses a
 * PULL source so each chunk is fully delivered to the reader BEFORE the error — erroring synchronously
 * in `start` after enqueue drops the queued chunk, which would make `emitted` false and mask the case.
 */
function sseErrorAfter(chunks: string[]): Response {
  const encoder = new TextEncoder()
  let i = 0
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (i < chunks.length) controller.enqueue(encoder.encode(chunks[i++]))
      else controller.error(new Error('network reset'))
    },
  })
  return { ok: true, status: 200, body, text: async () => 'err' } as unknown as Response
}

/** A content delta SSE line. */
const content = (s: string) => `data: {"choices":[{"delta":{"content":${JSON.stringify(s)}}}]}\n\n`
const DONE = 'data: [DONE]\n\n'

const originalFetch = global.fetch

beforeEach(() => {
  process.env.OPENROUTER_API_KEY = 'test-key'
})
afterEach(() => {
  global.fetch = originalFetch
  vi.restoreAllMocks()
})

describe('streamAssistantTurn', () => {
  it('streams content tokens incrementally and accumulates the full text', async () => {
    global.fetch = vi.fn().mockResolvedValue(
      sseResponse([
        'data: {"choices":[{"delta":{"content":"Hello"}}]}\n\n',
        'data: {"choices":[{"delta":{"content":", "}}]}\n\n',
        'data: {"choices":[{"delta":{"content":"world"}}]}\n\n',
        'data: [DONE]\n\n',
      ]),
    ) as never

    const deltas: string[] = []
    const result = await streamAssistantTurn({
      messages: [{ role: 'user', content: 'hi' }],
      tools: [],
      onTextDelta: (c) => deltas.push(c),
    })

    expect(deltas).toEqual(['Hello', ', ', 'world']) // emitted per token, in order
    expect(result.content).toBe('Hello, world')
    expect(result.tool_calls).toBeUndefined()
  })

  it('reassembles a tool call whose id/name/arguments arrive across chunks', async () => {
    global.fetch = vi.fn().mockResolvedValue(
      sseResponse([
        'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_1","function":{"name":"research_topic","arguments":""}}]}}]}\n\n',
        'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"{\\"topic\\":\\"top "}}]}}]}\n\n',
        'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"news\\"}"}}]}}]}\n\n',
        'data: [DONE]\n\n',
      ]),
    ) as never

    const result = await streamAssistantTurn({
      messages: [{ role: 'user', content: 'go' }],
      tools: [],
      onTextDelta: () => {},
    })

    expect(result.content).toBe('')
    expect(result.tool_calls).toEqual([
      { id: 'call_1', type: 'function', function: { name: 'research_topic', arguments: '{"topic":"top news"}' } },
    ])
    // The reassembled arguments parse to valid JSON.
    expect(JSON.parse(result.tool_calls![0].function.arguments)).toEqual({ topic: 'top news' })
  })

  it('handles a chunk carrying multiple SSE events + text-then-tool in one turn', async () => {
    global.fetch = vi.fn().mockResolvedValue(
      sseResponse([
        // Two events packed into one network chunk.
        'data: {"choices":[{"delta":{"content":"Let me look."}}]}\n\ndata: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c2","function":{"name":"search_articles","arguments":"{}"}}]}}]}\n\n',
        'data: [DONE]\n\n',
      ]),
    ) as never

    const deltas: string[] = []
    const result = await streamAssistantTurn({
      messages: [{ role: 'user', content: 'x' }],
      tools: [],
      onTextDelta: (c) => deltas.push(c),
    })

    expect(deltas).toEqual(['Let me look.'])
    expect(result.content).toBe('Let me look.')
    expect(result.tool_calls).toEqual([
      { id: 'c2', type: 'function', function: { name: 'search_articles', arguments: '{}' } },
    ])
  })

  it('throws on an OpenRouter error event embedded in the 200 stream', async () => {
    global.fetch = vi.fn().mockResolvedValue(
      sseResponse(['data: {"error":{"message":"rate limited"}}\n\n']),
    ) as never

    await expect(
      streamAssistantTurn({ messages: [{ role: 'user', content: 'x' }], tools: [], onTextDelta: () => {} }),
    ).rejects.toThrow(/rate limited/)
  })

  it('throws on a non-ok HTTP response', async () => {
    global.fetch = vi.fn().mockResolvedValue(sseResponse([], false, 500)) as never
    await expect(
      streamAssistantTurn({ messages: [{ role: 'user', content: 'x' }], tools: [], onTextDelta: () => {} }),
    ).rejects.toThrow(/OpenRouter error 500/)
  })
})

describe('seam helpers (U10)', () => {
  it('prefixAtBoundary trims to the last whitespace boundary (never mid-token)', () => {
    expect(prefixAtBoundary('Hello world tod')).toBe('Hello world')
    expect(prefixAtBoundary('1, 2, 3, 4')).toBe('1, 2, 3,')
    expect(prefixAtBoundary('Hello world ')).toBe('Hello') // trailing whitespace dropped first
    expect(prefixAtBoundary('singleToken')).toBe('singleToken') // no whitespace → best effort
  })

  it('spliceContinuation dedupes a boundary echo (no doubled text)', () => {
    expect(spliceContinuation('Hello', ' world')).toBe('Hello world') // no overlap
    expect(spliceContinuation('Hello', 'Hello world')).toBe('Hello world') // full echo of prefix
    expect(spliceContinuation('the cat', 'cat sat on the mat')).toBe('the cat sat on the mat') // tail echo
  })
})

describe('resumable mid-stream retry (#360.4 / U10)', () => {
  it('post-emission in-band 5xx → continuation fires; final = partial + continuation as one stream', async () => {
    const fetchMock = vi
      .fn()
      // turn 1: emits "Hello wor" then an in-band 502 error event (after emission)
      .mockResolvedValueOnce(sseResponse([content('Hello wor'), 'data: {"error":{"message":"bad gateway","code":502}}\n\n']))
      // turn 2 (continuation, prefilled with "Hello"): the model resumes " world today"
      .mockResolvedValueOnce(sseResponse([content(' world today'), DONE]))
    global.fetch = fetchMock as never

    const deltas: string[] = []
    const result = await streamAssistantTurn({
      messages: [{ role: 'user', content: 'hi' }],
      tools: [],
      onTextDelta: (c) => deltas.push(c),
    })

    expect(result.content).toBe('Hello world today')
    expect(deltas.join('')).toBe('Hello world today') // one continuous stream, seam deduped
    // the continuation request prefilled the trimmed boundary as an assistant message
    const contBody = JSON.parse((fetchMock.mock.calls[1][1] as { body: string }).body)
    expect(contBody.messages.at(-1)).toEqual({ role: 'assistant', content: 'Hello' })
  })

  it('post-emission no-status network reset → continuation fires', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(sseErrorAfter([content('Hello wor')]))
      .mockResolvedValueOnce(sseResponse([content(' world'), DONE]))
    global.fetch = fetchMock as never

    const result = await streamAssistantTurn({
      messages: [{ role: 'user', content: 'hi' }],
      tools: [],
      onTextDelta: () => {},
    })
    expect(result.content).toBe('Hello world')
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('post-emission truncated EOF (no [DONE]/finish_reason) → continuation fires', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(sseResponse([content('Hello wor')])) // no DONE → truncated
      .mockResolvedValueOnce(sseResponse([content(' world'), DONE]))
    global.fetch = fetchMock as never

    const result = await streamAssistantTurn({
      messages: [{ role: 'user', content: 'hi' }],
      tools: [],
      onTextDelta: () => {},
    })
    expect(result.content).toBe('Hello world')
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('a continuation that duplicates the boundary is deduped (no doubled text in final content)', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(sseResponse([content('Hello wor'), 'data: {"error":{"message":"x","code":503}}\n\n']))
      // model echoes the prefix "Hello" at the head of the continuation
      .mockResolvedValueOnce(sseResponse([content('Hello world'), DONE]))
    global.fetch = fetchMock as never

    const result = await streamAssistantTurn({
      messages: [{ role: 'user', content: 'hi' }],
      tools: [],
      onTextDelta: () => {},
    })
    expect(result.content).toBe('Hello world') // NOT "HelloHello world"
  })

  it('post-emission error mid-tool-call → throws (partial-turn failure), never continues', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      sseResponse([
        content('let me check'),
        'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c1","function":{"name":"search_articles","arguments":"{}"}}]}}]}\n\n',
        'data: {"error":{"message":"boom","code":502}}\n\n',
      ]),
    )
    global.fetch = fetchMock as never

    await expect(
      streamAssistantTurn({ messages: [{ role: 'user', content: 'hi' }], tools: [], onTextDelta: () => {} }),
    ).rejects.toThrow(/boom/)
    expect(fetchMock).toHaveBeenCalledTimes(1) // no continuation attempt
  })

  it('a continuation that ALSO breaks → falls to the partial-turn failure (no infinite loop)', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(sseResponse([content('Hello wor'), 'data: {"error":{"message":"first","code":502}}\n\n']))
      .mockResolvedValueOnce(sseErrorAfter([content(' wor')])) // continuation breaks too
    global.fetch = fetchMock as never

    await expect(
      streamAssistantTurn({ messages: [{ role: 'user', content: 'hi' }], tools: [], onTextDelta: () => {} }),
    ).rejects.toThrow()
    expect(fetchMock).toHaveBeenCalledTimes(2) // one continuation, then gives up
  })

  it('an abort after emission is never continued', async () => {
    const controller = new AbortController()
    const fetchMock = vi.fn().mockImplementationOnce(() => {
      // emit, then abort + error like a user cancel mid-stream
      const encoder = new TextEncoder()
      const body = new ReadableStream<Uint8Array>({
        start(c) {
          c.enqueue(encoder.encode(content('Hello')))
          controller.abort()
          c.error(Object.assign(new Error('aborted'), { name: 'AbortError' }))
        },
      })
      return Promise.resolve({ ok: true, status: 200, body, text: async () => '' } as unknown as Response)
    })
    global.fetch = fetchMock as never

    await expect(
      streamAssistantTurn({
        messages: [{ role: 'user', content: 'hi' }],
        tools: [],
        signal: controller.signal,
        onTextDelta: () => {},
      }),
    ).rejects.toThrow()
    expect(fetchMock).toHaveBeenCalledTimes(1) // never continued
  })

  it('pre-emission retryable error still retries (unchanged behavior)', async () => {
    vi.useFakeTimers()
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(sseResponse([], false, 502)) // HTTP 502 before any token
      .mockResolvedValueOnce(sseResponse([content('ok'), DONE]))
    global.fetch = fetchMock as never

    const p = streamAssistantTurn({ messages: [{ role: 'user', content: 'x' }], tools: [], onTextDelta: () => {} })
    await vi.runAllTimersAsync()
    const result = await p
    expect(result.content).toBe('ok')
    expect(fetchMock).toHaveBeenCalledTimes(2)
    vi.useRealTimers()
  })
})
