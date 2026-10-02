import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  resolveWorkspaceActor: vi.fn(),
  maybeSingle: vi.fn(),
  getRun: vi.fn(),
  served: null as ReadableStream<unknown> | null,
  createUIMessageStreamResponse: vi.fn((input: { headers?: HeadersInit, stream?: ReadableStream }) => {
    mocks.served = input.stream ?? null
    return new Response('stream', { headers: input.headers })
  }),
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({ auth: { getUser: mocks.getUser } })),
  createServiceClient: vi.fn(async () => {
    const query = {
      select: vi.fn(() => query),
      eq: vi.fn(() => query),
      maybeSingle: mocks.maybeSingle,
    }
    return { from: vi.fn(() => query) }
  }),
}))
vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({
  resolveWorkspaceActor: mocks.resolveWorkspaceActor,
  workspaceActorErrorResponse: vi.fn(() => Response.json({ error: 'denied' }, { status: 403 })),
}))
// ENG-1016 — the stream asks the task row whether an early end of a read was a cut. It was not.
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: async () => ({ from: () => {
  const query = { select: () => query, eq: () => query, maybeSingle: async () => ({ data: { status: 'completed', status_reason: null }, error: null }) }
  return query
} }) }))
vi.mock('workflow/api', () => ({ getRun: mocks.getRun }))
vi.mock('@ai-sdk/workflow', () => ({
  // Mirrors the real mapping. The route's own transform adds `start`/`start-step` before the first
  // chunk and closes with a BARE `finish` — no `finishReason`. That omission is ENG-424.
  toUIMessageChunk: vi.fn((part: { type?: string }) => (part.type === 'finish' ? undefined : part)),
}))
vi.mock('ai', () => ({
  createUIMessageStreamResponse: mocks.createUIMessageStreamResponse,
}))

import { GET } from './route'

const workspaceId = '11111111-1111-4111-8111-111111111111'
const taskId = '33333333-3333-4333-8333-333333333333'

interface FakeChunk { type: string }

/**
 * A workflow run whose stream NEVER CLOSES once it runs out of written chunks.
 *
 * That is the real shape — a live run between steps has written everything it has written and is
 * simply not done — and it is what makes the seam scan's bound load-bearing rather than decorative.
 * A scan that terminates because the fixture ended would prove nothing; this one hangs the test if
 * the bound is wrong.
 */
function fakeRun(
  chunks: FakeChunk[],
  tailIndex = chunks.length - 1,
  { ends = false }: { ends?: boolean } = {},
) {
  const startIndexes: Array<number | undefined> = []
  const getReadable = vi.fn((options?: { startIndex?: number }) => {
    startIndexes.push(options?.startIndex)
    const pending = chunks.slice(options?.startIndex ?? 0)
    let cursor = 0
    const stream = new ReadableStream<FakeChunk>({
      pull(controller) {
        if (cursor < pending.length) return void controller.enqueue(pending[cursor++])
        // `ends` is opt-in, and only the drain tests use it. A live run does NOT close.
        if (ends) controller.close()
      },
    })
    return Object.assign(stream, { getTailIndex: vi.fn(async () => tailIndex) })
  })
  mocks.getRun.mockReturnValue({ getReadable })
  return {
    /** Where the stream we actually return was opened. */
    servedFrom: () => startIndexes[startIndexes.length - 1],
    startIndexes,
  }
}

/** The client's own arithmetic, from `WorkflowChatTransport.reconnectToStreamIterator`. */
function clientResolves(header: string | null, requestedStartIndex: number): number {
  return Math.max(0, Number(header) + 1 + requestedStartIndex)
}

function get(query: string) {
  return GET(
    new Request(`http://localhost/api${query}`),
    { params: Promise.resolve({ workspaceId, taskId }) },
  )
}

/** `seams` are indexes that carry a `start-step`; everything else is filler. */
function streamOf(length: number, seams: number[]): FakeChunk[] {
  return Array.from({ length }, (_, index) => (
    seams.includes(index) ? { type: 'start-step' } : { type: 'text-delta' }
  ))
}

describe('production task stream route', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.served = null
    mocks.getUser.mockResolvedValue({ data: { user: { id: '22222222-2222-4222-8222-222222222222' } } })
    mocks.resolveWorkspaceActor.mockResolvedValue({ ok: true, via: 'owner' })
    mocks.maybeSingle.mockResolvedValue({
      data: { id: taskId, conversation_id: 'conv-1', external_run_id: 'vendor-run-1' },
      error: null,
    })
    fakeRun(streamOf(60, [5, 20]))
  })

  it('rejects invalid replay cursors before opening a workflow stream', async () => {
    const response = await get('?startIndex=nope')

    expect(response.status).toBe(400)
    expect(mocks.getRun).not.toHaveBeenCalled()
  })

  it.each([
    [null, 404, 'Task not found'],
    [{ id: taskId, conversation_id: 'conv-1', external_run_id: null }, 409, 'Task workflow has not started'],
  ])('preserves missing and unstarted task responses', async (task, status, error) => {
    mocks.maybeSingle.mockResolvedValue({ data: task, error: null })
    const response = await get('')
    expect(response.status).toBe(status)
    expect(await response.json()).toEqual({ error })
    expect(mocks.getRun).not.toHaveBeenCalled()
  })

  it('maps the A47 task id to the private vendor run and never exposes the vendor id', async () => {
    const response = await get('?startIndex=-50')

    expect(response.status).toBe(200)
    expect(mocks.getRun).toHaveBeenCalledWith('vendor-run-1')
    expect(response.headers.get('x-workflow-run-id')).toBe(taskId)
    expect(response.headers.get('x-a47-agent-task-id')).toBe(taskId)
    expect(response.headers.get('x-vendor-workflow-run-id')).toBeNull()
  })

  describe('ENG-423 — resuming at a step seam', () => {
    it('rewinds a tail-relative cursor back to the most recent start-step', async () => {
      // 60 chunks, seams at 5 and 20. `-50` asks for chunk 10; the seam that opened the step
      // containing chunk 10 is chunk 5. Serving from 10 is what orphaned a tool's output on
      // prod run 59206d50; serving from 5 replays the part's opening chunk with it.
      const run = fakeRun(streamOf(60, [5, 20]))

      await get('?startIndex=-50')

      expect(run.servedFrom()).toBe(5)
    })

    it('reports the tail index that lands the client on the seam it was actually served', async () => {
      const run = fakeRun(streamOf(60, [5, 20]))

      const response = await get('?startIndex=-50')

      // The header exists so the client can resolve a negative cursor for its NEXT hop. Report the
      // true tail (59) here and the client's counter starts at 10 while the stream it is reading
      // starts at 5 — the next hop then skips five chunks and re-creates the orphans.
      const header = response.headers.get('x-workflow-stream-tail-index')
      expect(clientResolves(header, -50)).toBe(run.servedFrom())
      expect(Number(header)).toBeLessThanOrEqual(59)
    })

    it('rewinds further than asked, never less, when no seam is inside the lookback', async () => {
      // 300 chunks, seams only at the very start. `-50` asks for chunk 250; the 200-chunk lookback
      // reaches 50 and finds nothing, so it serves from 50.
      const run = fakeRun(streamOf(300, [0]))

      const response = await get('?startIndex=-50')

      expect(run.servedFrom()).toBe(50)
      expect(run.servedFrom()!).toBeLessThan(250)
      expect(clientResolves(response.headers.get('x-workflow-stream-tail-index'), -50)).toBe(50)
    })

    it('rewinds an absolute cursor too, and leaves the reported tail alone', async () => {
      const run = fakeRun(streamOf(300, [5, 20]))

      const response = await get('?startIndex=30')

      expect(run.servedFrom()).toBe(20)
      // Nothing to correct: the client does not run its formula on a positive cursor.
      expect(response.headers.get('x-workflow-stream-tail-index')).toBe('299')
    })

    it('serves the whole stream and the true tail when no cursor is given', async () => {
      const run = fakeRun(streamOf(300, [5, 20]))

      const response = await get('')

      // From the top, as an absolute index (ENG-1016 re-opens a read from the index it reached).
      expect(run.servedFrom()).toBe(0)
      expect(response.headers.get('x-workflow-stream-tail-index')).toBe('299')
    })

    it('does not scan when the cursor already resolves to the start of the stream', async () => {
      // tail 42 with `-50` wants chunk 0 — there is nothing behind it to rewind to.
      const run = fakeRun(streamOf(43, [5, 20]))

      const response = await get('?startIndex=-50')

      expect(run.servedFrom()).toBe(0)
      expect(clientResolves(response.headers.get('x-workflow-stream-tail-index'), -50)).toBe(0)
    })
  })

  describe('ENG-423 — the duplicate-card half', () => {
    async function drain(stream: ReadableStream<unknown> | null): Promise<string[]> {
      if (!stream) throw new Error('route served no stream')
      const types: string[] = []
      for await (const chunk of stream as unknown as AsyncIterable<{ type?: string }>) {
        if (chunk?.type) types.push(chunk.type)
      }
      return types
    }

    it('drops the leading step markers a resume re-announces', async () => {
      // Served from the seam at 5, so the wire carries: injected `start`, injected `start-step`,
      // the seam's own replayed `start-step`, then content. All three markers are ones the client
      // already holds, and each `start-step` empties the window `updateToolPart` searches — which is
      // what pushed a SECOND copy of a tool call the message already had.
      fakeRun(streamOf(60, [5, 20]), 59, { ends: true })

      await get('?startIndex=-50')
      const types = await drain(mocks.served)

      expect(types[0]).toBe('text-delta')
      expect(types.slice(0, 3)).not.toContain('start')
      expect(types.slice(0, 3)).not.toContain('start-step')
    })

    it('keeps a genuine step break that arrives later in the window', async () => {
      // Seam at 5 opens the served window; the seam at 20 is a real new step inside it and must
      // survive, or every step after the resume point collapses into one.
      fakeRun(streamOf(60, [5, 20]), 59, { ends: true })

      const types = await drain(await get('?startIndex=-50').then(() => mocks.served))

      expect(types).toContain('start-step')
      expect(types.indexOf('start-step')).toBeGreaterThan(types.indexOf('text-delta'))
      expect(types.filter((type) => type === 'start-step')).toHaveLength(1)
    })

    it('leaves the markers alone when the stream is served from the very top', async () => {
      // No cursor means this is not a resume: the leading markers ARE the message's opening.
      fakeRun(streamOf(10, [0]), 9, { ends: true })

      await get('')
      const types = await drain(mocks.served)

      expect(types[0]).toBe('start')
      expect(types[1]).toBe('start-step')
    })
  })

  describe('ENG-424 — the closing chunk must say it closed', () => {
    async function finishChunk(query: string) {
      fakeRun(streamOf(10, [0]), 9, { ends: true })
      await get(query)
      if (!mocks.served) throw new Error('route served no stream')
      const chunks: Array<{ type?: string, finishReason?: unknown }> = []
      for await (const chunk of mocks.served as unknown as AsyncIterable<{ type?: string }>) {
        chunks.push(chunk)
      }
      return chunks.find((chunk) => chunk.type === 'finish')
    }

    it('closes a resumed stream with a reason, so the panel stops re-attaching to a finished turn', async () => {
      // `createModelCallToUIChunkTransform()` flushes a bare `finish`. The AI SDK only sets
      // `state.finishReason` inside `if (chunk.finishReason != null)`, so the panel's
      // `if (!finishReason)` branch fired on every healthy turn and spent a reconnect on it —
      // five of them, then "This turn is taking too long" on a turn that had already finished.
      expect(await finishChunk('?startIndex=-50')).toEqual({
        type: 'finish',
        finishReason: 'other',
      })
    })

    it('closes a from-the-top stream with a reason too', async () => {
      // The chat route shares this omission, and a short turn hides it: the re-attach finds no
      // active task and quietly tidies up, which looks exactly like working.
      expect(await finishChunk('')).toEqual({ type: 'finish', finishReason: 'other' })
    })
  })
})
