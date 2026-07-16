/**
 * Token-by-token streaming of an assistant turn (chat overhaul).
 *
 * Verifies the SSE parser + tool-call delta reassembly in `streamAssistantTurn`: content tokens
 * are emitted incrementally AND accumulated; fragmented tool-call deltas (id/name/arguments split
 * across chunks, keyed by index) reassemble correctly; and an in-stream error event throws.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { streamAssistantTurn } from '@/lib/agent/agent-loop'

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
