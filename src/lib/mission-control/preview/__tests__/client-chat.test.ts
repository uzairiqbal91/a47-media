import { describe, expect, it, vi } from 'vitest'
import { previewQuotaFromResponse, previewSessionUpdates, createPreviewClientChat } from '../client-chat'

describe('preview chat protocol', () => {
  it('retains the request ID after an unknown outcome and gives only a new message a fresh ID', async () => {
    const requests: Record<string, unknown>[] = []
    const reconcile = vi.fn(async () => {})
    const runtime = createPreviewClientChat({ sessionId: 's', clientSlug: 'meranti-coffee', reconcile, onQuota: vi.fn(), onActive: vi.fn(), onIssue: vi.fn(), fetch: async (_url, init) => {
      requests.push(JSON.parse(String(init?.body)))
      if (requests.length === 1) throw new TypeError('network disconnected')
      return new Response('data: {"type":"start","messageId":"a"}\n\ndata: {"type":"finish","finishReason":"stop"}\n\n', { headers: { 'x-workflow-run-id': 'task-1', 'x-a47-conversation-id': 'conversation-1' } })
    } })
    await runtime.send('Hello')
    expect(runtime.pending).toBe(true)
    await runtime.resume()
    expect(runtime.pending).toBe(false)
    await runtime.send('Next message')
    expect(requests[1].clientRequestId).toBe(requests[0].clientRequestId)
    expect(requests[1].message).toBe('Hello')
    expect(requests[2].clientRequestId).not.toBe(requests[0].clientRequestId)
    expect(requests[2].conversationId).toBe('conversation-1')
    expect(reconcile).toHaveBeenCalledTimes(3)
  })
  it('reconciles once on abort and preserves the unresolved request', async () => {
    const reconcile = vi.fn(async () => {})
    let started!: () => void
    const pendingFetch = new Promise<void>(resolve => { started = resolve })
    const runtime = createPreviewClientChat({ sessionId: 's', clientSlug: 'meranti-coffee', reconcile, onQuota: vi.fn(), onActive: vi.fn(), onIssue: vi.fn(), fetch: async (_url, init) => {
      started()
      return new Promise<Response>((_resolve, reject) => { init?.signal?.addEventListener('abort', () => reject(new DOMException('Stopped', 'AbortError')), { once: true }) })
    } })
    const turn = runtime.send('Hello')
    await pendingFetch
    await runtime.stop()
    await turn
    expect(reconcile).toHaveBeenCalledTimes(1)
    expect(runtime.pending).toBe(true)
  })
  it('reads account quota headers and rejects malformed quota', () => {
    expect(previewQuotaFromResponse(new Response(null, { headers: { 'x-a47-preview-limit': '10', 'x-a47-preview-remaining': '0', 'x-a47-preview-resets-at': '2026-09-16T00:00:00.000Z' } }))).toMatchObject({ limit: 10, remaining: 0 })
    expect(previewQuotaFromResponse(new Response())).toBeNull()
  })
  it('reads only completed tool session notifications', () => {
    expect(previewSessionUpdates([{ id: 'a', role: 'assistant', parts: [
      { type: 'dynamic-tool', toolName: 'preview_get_status', toolCallId: 't', state: 'output-available', input: {}, output: { sessionUpdate: { revision: 3, patch: null } } },
    ] }])).toEqual([{ revision: 3 }])
  })
  it.each(['success', 'failure', 'empty-resume'])('reconciles once after %s and sends the strict preview contract', async outcome => {
    const reconcile = vi.fn(async () => {})
    const requests: RequestInit[] = []
    const fetchImpl: typeof fetch = vi.fn(async (_url, init) => {
      requests.push(init ?? {})
      if (outcome === 'failure') throw new TypeError('network disconnected')
      if (outcome === 'empty-resume') return new Response(null, { status: 204 })
      return new Response('data: {"type":"start","messageId":"a"}\n\ndata: {"type":"finish","finishReason":"stop"}\n\n', { headers: { 'content-type': 'text/event-stream', 'x-workflow-run-id': 'task-1', 'x-a47-agent-task-id': 'task-1' } })
    })
    const runtime = createPreviewClientChat({ sessionId: 's', clientSlug: 'meranti-coffee', fetch: fetchImpl, reconcile, onQuota: vi.fn(), onActive: vi.fn(), onIssue: vi.fn() })
    if (outcome === 'empty-resume') await runtime.resume()
    else await runtime.send('Hello')
    expect(reconcile).toHaveBeenCalledTimes(1)
    if (outcome !== 'empty-resume') expect(JSON.parse(String(requests[0].body))).toEqual({ message: 'Hello', clientRequestId: expect.any(String) })
  })
})
