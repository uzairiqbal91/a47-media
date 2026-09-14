import { beforeEach, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ getRun: vi.fn(), served: null as ReadableStream | null }))
vi.mock('workflow/api', () => ({ getRun: mocks.getRun }))
vi.mock('@ai-sdk/workflow', () => ({
  createModelCallToUIChunkTransform: () => new TransformStream({
    start(c) { c.enqueue({ type: 'start' }); c.enqueue({ type: 'start-step' }) },
    flush(c) { c.enqueue({ type: 'finish' }) },
  }),
}))
vi.mock('ai', () => ({ createUIMessageStreamResponse: ({ stream, headers }: { stream: ReadableStream; headers: HeadersInit }) => {
  mocks.served = stream
  return new Response('stream', { headers })
} }))

import { createDurableUIStreamResponse, parseStartIndex } from '../ui-stream-response'

beforeEach(() => { vi.clearAllMocks(); mocks.served = null })

function run() {
  const chunks = [{ type: 'start-step' }, { type: 'text-delta' }, { type: 'start-step' }, { type: 'text-delta' }]
  const getReadable = vi.fn((options?: { startIndex?: number }) => Object.assign(new ReadableStream({
    start(c) { chunks.slice(options?.startIndex ?? 0).forEach(chunk => c.enqueue(chunk)); c.close() },
  }), { getTailIndex: async () => 3 }))
  mocks.getRun.mockReturnValue({ getReadable })
  return getReadable
}

async function drain() {
  const chunks = []
  const reader = mocks.served!.getReader()
  for (;;) { const result = await reader.read(); if (result.done) break; chunks.push(result.value) }
  return chunks
}

it('keeps initial stream framing, task headers, and the -50 cursor', async () => {
  const getReadable = run()
  const response = await createDurableUIStreamResponse({ runId: 'private-run', taskId: 'task', conversationId: 'conversation', created: false, mode: 'initial' })
  expect(mocks.getRun).toHaveBeenCalledWith('private-run')
  expect(getReadable).toHaveBeenCalledWith({ startIndex: -50 })
  expect(Object.fromEntries(response.headers)).toMatchObject({ 'x-workflow-run-id': 'task', 'x-a47-agent-task-id': 'task', 'x-a47-task-id': 'task', 'x-a47-conversation-id': 'conversation', 'x-a47-agent-task-created': 'false' })
  expect(response.headers.has('x-workflow-stream-tail-index')).toBe(false)
  const chunks = await drain()
  expect(chunks[0]).toEqual({ type: 'start' })
  expect(chunks.at(-1)).toEqual({ type: 'finish', finishReason: 'other' })
})

it('rewinds resumes and strips only leading markers with the corrected tail', async () => {
  const getReadable = run()
  const response = await createDurableUIStreamResponse({ runId: 'private-run', taskId: 'task', mode: 'resume', startIndex: -3 })
  expect(getReadable).toHaveBeenLastCalledWith({ startIndex: 0 })
  expect(response.headers.get('x-workflow-stream-tail-index')).toBe('2')
  expect(await drain()).toEqual([{ type: 'text-delta' }, { type: 'start-step' }, { type: 'text-delta' }, { type: 'finish', finishReason: 'other' }])
})

it('preserves opening markers when reading a completed run from the top', async () => {
  run()
  const response = await createDurableUIStreamResponse({ runId: 'private-run', taskId: 'task', mode: 'resume' })
  expect(response.headers.get('x-workflow-stream-tail-index')).toBe('3')
  expect((await drain())[0]).toEqual({ type: 'start' })
})

it.each(['nope', '1.5', '1000001'])('rejects an invalid replay cursor %s', value => {
  expect(() => parseStartIndex(new Request(`http://localhost/?startIndex=${value}`))).toThrow('Invalid startIndex')
})
