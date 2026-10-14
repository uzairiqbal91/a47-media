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
    inserts: [] as Array<{ table: string; payload: Record<string, unknown> }>,
  },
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
        maybeSingle: async () => ({ data: selectingFinal ? null : state.parent, error: null }),
        single: async () => ({ data: inserting ? { id: `${table}-new`, status: 'pending' } : null, error: null }),
      }
      return chain
    },
    rpc: async () => ({ error: null }),
  }),
}))
vi.mock('@/lib/workspace/mc-capability-gates', () => ({ forbidIfExternal: async () => null }))
vi.mock('@/lib/ai/drain-pending-jobs', () => ({ drainPendingJobs: vi.fn(async () => undefined) }))

import { POST } from './route'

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
