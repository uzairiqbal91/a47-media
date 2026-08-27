import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  resolveWorkspaceActor: vi.fn(),
  maybeSingle: vi.fn(),
  getRun: vi.fn(),
  createUIMessageStreamResponse: vi.fn((input: { headers?: HeadersInit }) => {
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
vi.mock('workflow/api', () => ({ getRun: mocks.getRun }))
vi.mock('@ai-sdk/workflow', () => ({
  createModelCallToUIChunkTransform: vi.fn(() => new TransformStream()),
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
function fakeRun(chunks: FakeChunk[], tailIndex = chunks.length - 1) {
  const startIndexes: Array<number | undefined> = []
  const getReadable = vi.fn((options?: { startIndex?: number }) => {
    startIndexes.push(options?.startIndex)
    const pending = chunks.slice(options?.startIndex ?? 0)
    let cursor = 0
    const stream = new ReadableStream<FakeChunk>({
      pull(controller) {
        if (cursor < pending.length) controller.enqueue(pending[cursor++])
        // Deliberately no `controller.close()`.
      },
    })
    return Object.assign(stream, {
      getTailIndex: vi.fn(async () => tailIndex),
      pipeThrough: vi.fn(() => new ReadableStream()),
    })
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

      expect(run.servedFrom()).toBeUndefined()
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
})
