/**
 * ENG-1258 — a client reject starts the staff desk. A staff reject does not.
 * If that start fails, the reject is already saved and the route still succeeds.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('next/server', async () => {
  const actual = await vi.importActual<typeof import('next/server')>('next/server')
  return { ...actual, after: vi.fn() }
})
vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn(), createServiceClient: vi.fn() }))
vi.mock('@/lib/workspace/resolve-workspace-actor', async () => {
  const actual = await vi.importActual<typeof import('@/lib/workspace/resolve-workspace-actor')>(
    '@/lib/workspace/resolve-workspace-actor',
  )
  return { ...actual, resolveWorkspaceActor: vi.fn() }
})
vi.mock('@/lib/workspace/mc-capability-gates', () => ({
  assertCanReview: vi.fn(async () => null),
  forbidIfExternal: vi.fn(async () => null),
}))
vi.mock('@/lib/compliance/regulated', () => ({ isRegulatedWorkspace: vi.fn(async () => false) }))
vi.mock('@/lib/learning/record-rejection', () => ({ recordRejectionLearning: vi.fn() }))
vi.mock('@/lib/agent/durable/dispatcher', () => ({ dispatchAgentTask: vi.fn(async () => ({ started: true })) }))
vi.mock('@/lib/agent/durable/task-store', async () => {
  const actual = await vi.importActual<typeof import('@/lib/agent/durable/task-store')>(
    '@/lib/agent/durable/task-store',
  )
  return { ...actual, createAgentTurn: vi.fn() }
})

import { createClient, createServiceClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import { createAgentTurn } from '@/lib/agent/durable/task-store'
import { POST } from '@/app/api/content-feed/[id]/review/route'

const WS = '11111111-1111-4111-8111-111111111111'
const CLIENT = '22222222-2222-4222-8222-222222222222'
const PUBLISHER = '33333333-3333-4333-8333-333333333333'
const STAFF = '44444444-4444-4444-8444-444444444444'
const CO = '55555555-5555-4555-8555-555555555555'
const CONV = '66666666-6666-4666-8666-666666666666'

type Row = Record<string, unknown>
let tables: Record<string, Row[]>
let requester = CLIENT

function service() {
  return {
    from(table: string) {
      let rows = [...(tables[table] ?? [])]
      let patch: Row | null = null
      const apply = () => { if (patch) for (const row of rows) Object.assign(row, patch) }
      const api = {
        select: () => api,
        update: (next: Row) => { patch = next; return api },
        eq: (col: string, val: unknown) => { rows = rows.filter((row) => row[col] === val); return api },
        is: () => api,
        in: (col: string, vals: unknown[]) => { rows = rows.filter((row) => vals.includes(row[col])); return api },
        order: () => api,
        limit: () => api,
        maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
        single: async () => {
          apply()
          const row = rows[0]
          return row ? { data: row, error: null } : { data: null, error: { message: 'none' } }
        },
        then: (resolve: (value: { data: Row[]; error: null }) => void) => {
          apply()
          resolve({ data: rows, error: null })
        },
      }
      return api
    },
    rpc: async (name: string, args?: { uid?: string }) => {
      if (name !== 'is_staff') return { data: null, error: null }
      return { data: args?.uid === PUBLISHER || args?.uid === STAFF, error: null }
    },
  }
}

function req(body: Record<string, unknown>) {
  return new NextRequest(`http://localhost/api/content-feed/${CO}/review`, {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'content-type': 'application/json' },
  })
}
const PARAMS = { params: Promise.resolve({ id: CO }) }

beforeEach(() => {
  requester = CLIENT
  tables = {
    content_outputs: [{
      id: CO,
      client_workspace_id: WS,
      review_status: 'pending_review',
      rejection_reason: null,
      content: { body: 'sample' },
      carousel_copy: null,
      hero_image: null,
      generated_image_urls: null,
      run_id: null,
      version_number: 1,
      created_at: '2026-10-14T09:00:00.000Z',
      regeneration_feedback: null,
      content_log: null,
      runs: { publisher_id: PUBLISHER },
    }],
    client_workspaces: [{ id: WS, created_by: CLIENT }],
    agent_conversations: [],
    publishers: [],
  }
  vi.mocked(createClient).mockResolvedValue({
    auth: { getUser: async () => ({ data: { user: { id: requester } } }) },
  } as never)
  vi.mocked(createServiceClient).mockResolvedValue(service() as never)
  vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: true, workspaceId: WS, via: 'allowlist' } as never)
  vi.mocked(createAgentTurn).mockReset()
  vi.mocked(createAgentTurn).mockImplementation(async (input) => {
    const id = input.conversationId ?? CONV
    if (!tables.agent_conversations.some((row) => row.id === id)) {
      tables.agent_conversations.push({ id, workspace_id: WS, started_by: input.actorUserId, title: null })
    }
    return { id: 'task-1', conversationId: id, messageId: 'msg-1', created: !input.conversationId }
  })
})

describe('client feedback on reject', () => {
  it('starts the staff turn only when the client requests changes', async () => {
    const res = await POST(req({ action: 'reject', rejection_reason: 'cut the last line' }), PARAMS)
    expect(res.status).toBe(200)
    expect(tables.content_outputs[0].rejection_reason).toBe('cut the last line')
    expect(tables.content_outputs[0].review_status).toBe('rejected')
    expect(createAgentTurn).toHaveBeenCalledTimes(1)
    const input = vi.mocked(createAgentTurn).mock.calls[0][0]
    expect(input.actorUserId).toBe(PUBLISHER)
    expect(input.actorUserId).not.toBe(CLIENT)
    expect(input.instruction).toContain('This is feedback from the client.')
    expect(input.instruction).toContain(`Piece id: ${CO}.`)
    expect(input.instruction).toContain('cut the last line')
    expect(input.instruction).toMatch(/same piece/i)
    expect(input.conversationId).toBeUndefined()
    expect(tables.agent_conversations[0].title).toBe('Feedback from the client')
    const log = tables.content_outputs[0].content_log as Array<{ feedbackConversationId?: string }>
    expect(log[0].feedbackConversationId).toBe(CONV)

    const again = await POST(req({ action: 'reject', rejection_reason: 'shorter still' }), PARAMS)
    expect(again.status).toBe(200)
    expect(createAgentTurn).toHaveBeenCalledTimes(2)
    expect(vi.mocked(createAgentTurn).mock.calls[1][0].conversationId).toBe(CONV)
  })

  it('does not start a turn when staff reject, and still saves the reject', async () => {
    requester = STAFF
    const res = await POST(req({ action: 'reject', rejection_reason: 'off-brand' }), PARAMS)
    expect(res.status).toBe(200)
    expect(tables.content_outputs[0]).toMatchObject({
      review_status: 'rejected',
      rejection_reason: 'off-brand',
    })
    expect(createAgentTurn).not.toHaveBeenCalled()
  })

  it('still saves the reject when starting the turn fails', async () => {
    vi.mocked(createAgentTurn).mockRejectedValue(new Error('desk down'))
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await POST(req({ action: 'reject', rejection_reason: 'cut the last line' }), PARAMS)
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.contentOutput.rejection_reason).toBe('cut the last line')
    expect(tables.content_outputs[0]).toMatchObject({
      review_status: 'rejected',
      rejection_reason: 'cut the last line',
    })
    expect(errorSpy).toHaveBeenCalled()
    errorSpy.mockRestore()
  })
})
