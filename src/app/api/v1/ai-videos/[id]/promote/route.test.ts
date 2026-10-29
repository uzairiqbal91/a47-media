/**
 * POST /api/v1/ai-videos/[id]/promote (ENG-1263).
 *
 * BytePlus keeps a Seedance 2.5 draft on the account that made it. The 1080p row must carry the
 * preview's account, or the queue sends it on another key and BytePlus cannot find the draft.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const USER_ID = 'user-1'

const { state } = vi.hoisted(() => ({
  state: {
    parent: {} as Record<string, unknown>,
    // The live 1080p of the parent, as the "already made" lookup sees it.
    final: null as Record<string, unknown> | null,
    inserts: [] as Array<{ table: string; payload: Record<string, unknown> }>,
    // ENG-1351: work handed to `after()`, collected so a test can wait for it.
    afterWork: [] as Promise<unknown>[],
  },
}))

vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  after: (work: () => Promise<unknown>) => { state.afterWork.push(Promise.resolve().then(work)) },
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: USER_ID } } }) },
  }),
  createServiceClient: async () => ({
    from(table: string) {
      let inserting: Record<string, unknown> | null = null
      let selectingFinal = false
      const chain = {
        select: () => chain,
        eq: (column: string, value: unknown) => {
          if (column === 'seedance_draft_role' && value === 'final') selectingFinal = true
          return chain
        },
        in: () => chain,
        limit: () => chain,
        insert: (payload: Record<string, unknown>) => {
          inserting = payload
          state.inserts.push({ table, payload })
          return chain
        },
        maybeSingle: async () => ({ data: selectingFinal ? state.final : state.parent, error: null }),
        single: async () => ({ data: inserting ? { id: `${table}-new`, status: 'pending' } : null, error: null }),
      }
      return chain
    },
    rpc: async () => ({ error: null }),
  }),
}))
vi.mock('@/lib/workspace/mc-capability-gates', () => ({ forbidIfExternal: async () => null }))
vi.mock('@/lib/ai/drain-pending-jobs', () => ({ drainPendingJobs: vi.fn(async () => undefined) }))

import { GET, POST } from './route'
import { drainPendingJobs } from '@/lib/ai/drain-pending-jobs'

function preview(over: Record<string, unknown> = {}) {
  return {
    id: 'preview-1',
    publisher_id: USER_ID,
    prompt: 'a quiet street',
    negative_prompt: null,
    model: 'seedance-2-5',
    options: { duration: 5, ratio: '16:9' },
    status: 'completed',
    external_task_id: 'cgt-preview-1',
    credit_cost: 10,
    created_at: new Date().toISOString(),
    duration_sec: 5,
    billing_input_tier: 'without-reference-video',
    seedance_draft_role: 'preview',
    account_index: 2,
    ...over,
  }
}

async function promote() {
  const res = await POST(new Request('http://localhost/api/v1/ai-videos/preview-1/promote', { method: 'POST' }), {
    params: Promise.resolve({ id: 'preview-1' }),
  })
  const final = state.inserts.find(entry => entry.table === 'ai_video_generations')?.payload
  return { res, final }
}

describe('POST /api/v1/ai-videos/[id]/promote', () => {
  beforeEach(() => {
    state.inserts = []
    state.afterWork = []
    state.final = null
    vi.mocked(drainPendingJobs).mockClear()
  })

  // ENG-1351: a fire-and-forget drain was cut off once the response went out, so a 1080p started
  // from a page that does not watch the new row (the Library) sat in `pending` on staging.
  it('sends the queued 1080p after the response, not as a dropped promise', async () => {
    state.parent = preview()
    const { res } = await promote()
    expect(res.status).toBe(202)
    expect(state.afterWork).toHaveLength(1)
    await Promise.all(state.afterWork)
    expect(drainPendingJobs).toHaveBeenCalledTimes(1)
  })

  it('puts the 1080p on the BytePlus account that made the preview', async () => {
    state.parent = preview({ account_index: 2 })
    const { res, final } = await promote()
    expect(res.status).toBe(202)
    expect(final).toMatchObject({
      seedance_draft_role: 'final',
      seedance_draft_task_id: 'cgt-preview-1',
      account_index: 2,
    })
  })

  it('puts a preview with no saved account on the first key', async () => {
    state.parent = preview({ account_index: null })
    const { res, final } = await promote()
    expect(res.status).toBe(202)
    expect(final).toMatchObject({ account_index: 0 })
  })
})

// ENG-1453: Power Studio asks which 1080p belongs to a take, wherever the 1080p was started.
describe('GET /api/v1/ai-videos/[id]/promote', () => {
  beforeEach(() => {
    state.inserts = []
    state.final = null
  })

  async function lookup(id = 'preview-1') {
    const res = await GET(new Request(`http://localhost/api/v1/ai-videos/${id}/promote`), { params: Promise.resolve({ id }) })
    return { status: res.status, body: await res.json() }
  }

  it('answers a preview with its live 1080p', async () => {
    state.parent = preview()
    state.final = { id: 'final-1', status: 'processing' }
    expect(await lookup()).toEqual({ status: 200, body: { previewId: 'preview-1', final: { id: 'final-1', status: 'processing' } } })
  })

  it('answers a preview with no 1080p with none', async () => {
    state.parent = preview()
    expect(await lookup()).toEqual({ status: 200, body: { previewId: 'preview-1', final: null } })
  })

  it('answers a 1080p with itself and its preview', async () => {
    state.parent = { id: 'final-1', model: 'seedance-2-5', status: 'completed', seedance_draft_role: 'final', parent_video_id: 'preview-1' }
    expect(await lookup('final-1')).toEqual({ status: 200, body: { previewId: 'preview-1', final: { id: 'final-1', status: 'completed' } } })
  })

  it('answers any other video with none', async () => {
    state.parent = { id: 'video-1', model: 'kling-3', status: 'completed', seedance_draft_role: null, parent_video_id: null }
    expect(await lookup('video-1')).toEqual({ status: 200, body: { previewId: null, final: null } })
  })

  it("answers someone else's video as not found", async () => {
    // The row is read with publisher_id = the caller, so another person's id finds nothing.
    state.parent = null as unknown as Record<string, unknown>
    expect((await lookup('theirs-1')).status).toBe(404)
  })

  it('starts no new 1080p', async () => {
    state.parent = preview()
    await lookup()
    expect(state.inserts).toEqual([])
  })
})
