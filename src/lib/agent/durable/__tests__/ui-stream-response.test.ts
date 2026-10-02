import { beforeEach, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  getRun: vi.fn(),
  served: null as ReadableStream | null,
  task: null as { status: string; status_reason: string | null } | null,
  taskError: null as { message: string } | null,
}))
vi.mock('workflow/api', () => ({ getRun: mocks.getRun }))
// Identity mapping, except the SDK's model-level `finish` part, which has no UI chunk (as in the
// real `toUIMessageChunk`).
vi.mock('@ai-sdk/workflow', () => ({
  toUIMessageChunk: (part: { type?: string }) => (part.type === 'finish' ? undefined : part),
}))
vi.mock('ai', () => ({ createUIMessageStreamResponse: ({ stream, headers }: { stream: ReadableStream; headers: HeadersInit }) => {
  mocks.served = stream
  return new Response('stream', { headers })
} }))
vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: async () => ({
    from: () => ({
      select: () => ({
        eq: () => ({ maybeSingle: async () => ({ data: mocks.task, error: mocks.taskError }) }),
      }),
    }),
  }),
}))

import {
  createDurableUIStreamResponse,
  parseStartIndex,
  readAcrossCuts,
  STREAM_CUT,
  turnIsStillWorking,
} from '../ui-stream-response'

beforeEach(() => { vi.clearAllMocks(); mocks.served = null; mocks.task = null; mocks.taskError = null })

const notLive = async () => false

function run() {
  const chunks = [{ type: 'start-step' }, { type: 'text-delta' }, { type: 'start-step' }, { type: 'text-delta' }]
  const getReadable = vi.fn((options?: { startIndex?: number }) => Object.assign(new ReadableStream({
    start(c) { chunks.slice(options?.startIndex ?? 0).forEach(chunk => c.enqueue(chunk)); c.close() },
  }), { getTailIndex: async () => 3 }))
  mocks.getRun.mockReturnValue({ getReadable })
  return getReadable
}

async function drain(stream: ReadableStream | null = mocks.served) {
  const chunks = []
  const reader = stream!.getReader()
  for (;;) { const result = await reader.read(); if (result.done) break; chunks.push(result.value) }
  return chunks
}

/** A stream that yields `parts` and then either closes (a read that ended) or stays open. */
function readOf(parts: unknown[], end: 'close' | 'hang' = 'close') {
  return new ReadableStream({
    start(c) { parts.forEach(part => c.enqueue(part)); if (end === 'close') c.close() },
  })
}

it('keeps initial stream framing, task headers, and a fifty-chunk window resolved to an absolute index', async () => {
  const getReadable = run()
  const response = await createDurableUIStreamResponse({ runId: 'private-run', taskId: 'task', conversationId: 'conversation', created: false, mode: 'initial', isLive: notLive })
  expect(mocks.getRun).toHaveBeenCalledWith('private-run')
  // Tail 3 → max(0, 3 + 1 - 50) = 0. Never a negative index: those cannot be re-opened from.
  expect(getReadable).toHaveBeenLastCalledWith({ startIndex: 0 })
  expect(Object.fromEntries(response.headers)).toMatchObject({ 'x-workflow-run-id': 'task', 'x-a47-agent-task-id': 'task', 'x-a47-task-id': 'task', 'x-a47-conversation-id': 'conversation', 'x-a47-agent-task-created': 'false' })
  expect(response.headers.has('x-workflow-stream-tail-index')).toBe(false)
  const chunks = await drain()
  expect(chunks[0]).toEqual({ type: 'start' })
  expect(chunks.at(-1)).toEqual({ type: 'finish', finishReason: 'other' })
})

it('reads a run this request just created from the top without asking for its tail', async () => {
  const getTailIndex = vi.fn(async () => { throw new Error('stream not created yet') })
  const getReadable = vi.fn(() => Object.assign(readOf([{ type: 'finish' }]), { getTailIndex }))
  mocks.getRun.mockReturnValue({ getReadable })
  await createDurableUIStreamResponse({ runId: 'r', taskId: 'task', created: true, mode: 'initial', isLive: notLive })
  expect(getTailIndex).not.toHaveBeenCalled()
  expect(getReadable).toHaveBeenCalledWith({ startIndex: 0 })
  expect((await drain()).at(-1)).toEqual({ type: 'finish', finishReason: 'other' })
})

it('rewinds resumes and strips only leading markers with the corrected tail', async () => {
  const getReadable = run()
  const response = await createDurableUIStreamResponse({ runId: 'private-run', taskId: 'task', mode: 'resume', startIndex: -3, isLive: notLive })
  expect(getReadable).toHaveBeenLastCalledWith({ startIndex: 0 })
  expect(response.headers.get('x-workflow-stream-tail-index')).toBe('2')
  expect(await drain()).toEqual([{ type: 'text-delta' }, { type: 'start-step' }, { type: 'text-delta' }, { type: 'finish-step' }, { type: 'finish', finishReason: 'other' }])
})

it('preserves opening markers when reading a completed run from the top', async () => {
  run()
  const response = await createDurableUIStreamResponse({ runId: 'private-run', taskId: 'task', mode: 'resume', isLive: notLive })
  expect(response.headers.get('x-workflow-stream-tail-index')).toBe('3')
  expect((await drain())[0]).toEqual({ type: 'start' })
})

// ENG-1016 — the bug itself. The workflow server ends a read of a LIVE run cleanly about two
// minutes in; the old pipeline answered that with `finish`, and the panel took the turn as over.
it('re-opens a read that ended while the turn is still working, from the next index, and says finish only at the real end', async () => {
  const reads = [
    readOf([{ type: 'tool-input-available', toolCallId: 'pipeline' }]),
    readOf([{ type: 'tool-output-available', toolCallId: 'pipeline' }, { type: 'text-delta' }, { type: 'finish' }]),
  ]
  const getReadable = vi.fn((options?: { startIndex?: number }) => Object.assign(
    options?.startIndex === undefined ? readOf([]) : reads.shift()!,
    { getTailIndex: async () => 40 },
  ))
  mocks.getRun.mockReturnValue({ getReadable })
  const isLive = vi.fn(async () => true)

  await createDurableUIStreamResponse({ runId: 'r', taskId: 'task', mode: 'resume', isLive, reopenDelayMs: 0 })
  const chunks = await drain()

  expect(getReadable.mock.calls.map(([options]) => options?.startIndex)).toEqual([undefined, 0, 1])
  expect(isLive).toHaveBeenCalledTimes(1)
  expect(chunks.filter(chunk => chunk.type === 'finish')).toEqual([{ type: 'finish', finishReason: 'other' }])
  expect(chunks.map(chunk => chunk.type)).toEqual([
    'start', 'start-step', 'tool-input-available', 'tool-output-available', 'text-delta', 'finish-step', 'finish',
  ])
})

it('by default reads the task row AND the run: a row still saying running over an ended run is the end', async () => {
  mocks.task = { status: 'running', status_reason: null }
  const getReadable = vi.fn(() => Object.assign(readOf([{ type: 'tool-input-available' }]), { getTailIndex: async () => 0 }))
  mocks.getRun.mockReturnValue({ getReadable, status: Promise.resolve('failed') })

  await createDurableUIStreamResponse({ runId: 'r', taskId: 'task', created: true, mode: 'initial' })

  expect((await drain()).at(-1)).toEqual({ type: 'finish', finishReason: 'other' })
  expect(getReadable).toHaveBeenCalledTimes(1)
})

it('serves a resume from the top when the stream cannot report its tail yet, instead of failing', async () => {
  const getReadable = vi.fn(() => Object.assign(readOf([{ type: 'finish' }]), {
    getTailIndex: async () => { throw new Error('stream not created yet') },
  }))
  mocks.getRun.mockReturnValue({ getReadable })

  const response = await createDurableUIStreamResponse({ runId: 'r', taskId: 'task', mode: 'resume', startIndex: 2, isLive: notLive })

  expect(getReadable).toHaveBeenLastCalledWith({ startIndex: 0 })
  expect(response.headers.get('x-workflow-stream-tail-index')).toBe('-1')
})

it('clamps a reconnect cursor that runs past the tail, so the seam scan never waits on unwritten chunks', async () => {
  // The client counts UI chunks; the stream counts model parts. A cursor past the tail used to make
  // the scan await chunks that did not exist yet — on a live run, until the server cut the read.
  // A LIVE run: its stream does not close after the last written chunk, so an unclamped scan hangs.
  const chunks = [{ type: 'start-step' }, { type: 'text-delta' }, { type: 'start-step' }, { type: 'text-delta' }]
  const getReadable = vi.fn((options?: { startIndex?: number }) => Object.assign(
    readOf(chunks.slice(options?.startIndex ?? 0), 'hang'),
    { getTailIndex: async () => 3 },
  ))
  mocks.getRun.mockReturnValue({ getReadable })

  await createDurableUIStreamResponse({ runId: 'private-run', taskId: 'task', mode: 'resume', startIndex: 40, isLive: notLive })

  expect(getReadable.mock.calls.at(-1)?.[0]).toEqual({ startIndex: 2 })
})

it('ends a response that reaches its window WITHOUT finish, so the transport re-attaches', async () => {
  const getReadable = vi.fn(() => Object.assign(readOf([{ type: 'tool-input-available' }], 'hang'), { getTailIndex: async () => 0 }))
  mocks.getRun.mockReturnValue({ getReadable })

  await createDurableUIStreamResponse({ runId: 'r', taskId: 'task', created: true, mode: 'initial', isLive: async () => true, windowMs: 30 })
  const types = (await drain()).map(chunk => chunk.type)

  expect(types).toEqual(['start', 'start-step', 'tool-input-available'])
})

it('still says finish when the read ends and the turn is not working by itself (parked on a question)', async () => {
  const getReadable = vi.fn(() => Object.assign(readOf([{ type: 'tool-input-available' }]), { getTailIndex: async () => 0 }))
  mocks.getRun.mockReturnValue({ getReadable })

  await createDurableUIStreamResponse({ runId: 'r', taskId: 'task', created: true, mode: 'initial', isLive: notLive })

  expect((await drain()).at(-1)).toEqual({ type: 'finish', finishReason: 'other' })
  expect(getReadable).toHaveBeenCalledTimes(1)
})

it('readAcrossCuts closes with the cut marker at its deadline and releases the open read', async () => {
  let cancelled = false
  const hanging = new ReadableStream({ cancel() { cancelled = true } })
  const stream = readAcrossCuts({ open: () => hanging, startIndex: 7, isLive: async () => true, deadlineAt: Date.now() + 20 })
  expect(await drain(stream)).toEqual([STREAM_CUT])
  expect(cancelled).toBe(true)
})

it('readAcrossCuts stops for good when the reader goes away mid-check, and opens no new read', async () => {
  let releaseCheck: (live: boolean) => void = () => {}
  const isLive = vi.fn(() => new Promise<boolean>((resolve) => { releaseCheck = resolve }))
  const open = vi.fn(() => readOf([]))
  const stream = readAcrossCuts({ open, startIndex: 0, isLive, deadlineAt: Date.now() + 10_000, reopenDelayMs: 0 })
  const reader = stream.getReader()
  const pending = reader.read()
  await vi.waitFor(() => expect(isLive).toHaveBeenCalledTimes(1))

  await reader.cancel()
  releaseCheck(true)
  await pending
  await new Promise((resolve) => setTimeout(resolve, 20))

  expect(open).toHaveBeenCalledTimes(1)
})

it('readAcrossCuts backs off when re-opened reads come back empty at once', async () => {
  const opened: number[] = []
  const open = vi.fn(() => { opened.push(Date.now()); return readOf([]) })
  let checks = 0
  const isLive = vi.fn(async () => ++checks < 4)
  const stream = readAcrossCuts({ open, startIndex: 0, isLive, deadlineAt: Date.now() + 10_000, reopenDelayMs: 10 })

  expect(await drain(stream)).toEqual([])
  const gaps = opened.slice(1).map((at, i) => at - opened[i])
  // 20, 40, 80 ms: each immediate empty read doubles the pause.
  expect(gaps[2]).toBeGreaterThan(gaps[0])
})

it('readAcrossCuts does not ask the task row when the SDK closed the stream itself', async () => {
  const isLive = vi.fn(async () => true)
  const stream = readAcrossCuts({ open: () => readOf([{ type: 'text-delta' }, { type: 'finish' }]), startIndex: 0, isLive, deadlineAt: Date.now() + 10_000 })
  expect(await drain(stream)).toEqual([{ type: 'text-delta' }, { type: 'finish' }])
  expect(isLive).not.toHaveBeenCalled()
})

it.each([
  [{ status: 'running', status_reason: null }, true],
  [{ status: 'dispatching', status_reason: null }, true],
  [{ status: 'queued', status_reason: null }, true],
  [{ status: 'waiting', status_reason: 'external_job' }, true],
  [{ status: 'waiting', status_reason: 'user_input' }, false],
  [{ status: 'waiting', status_reason: 'approval' }, false],
  [{ status: 'cancelling', status_reason: null }, false],
  [{ status: 'needs_reconciliation', status_reason: null }, false],
  [{ status: 'completed', status_reason: null }, false],
  [{ status: 'failed', status_reason: null }, false],
  [null, false],
])('turnIsStillWorking(%o) is %s', async (task, expected) => {
  mocks.task = task
  expect(await turnIsStillWorking('task')).toBe(expected)
})

it('turnIsStillWorking answers not-live when the task row cannot be read', async () => {
  mocks.task = { status: 'running', status_reason: null }
  mocks.taskError = { message: 'boom' }
  expect(await turnIsStillWorking('task')).toBe(false)
})

it.each(['nope', '1.5', '1000001'])('rejects an invalid replay cursor %s', value => {
  expect(() => parseStartIndex(new Request(`http://localhost/?startIndex=${value}`))).toThrow('Invalid startIndex')
})
