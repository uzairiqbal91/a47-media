/**
 * ENG-2009 — "Reject & fix it": a staff reject with `fix: true` stores the reject (and its lesson)
 * exactly as before, then starts a turn as the reviewer that fixes this same piece from the note.
 * Clients cannot ask for it; a piece has at most three; "Just reject" is unchanged.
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
const TASK = '77777777-7777-4777-8777-777777777777'

type Row = Record<string, unknown>
let tables: Record<string, Row[]>
let requester = STAFF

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
  requester = STAFF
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
    return { id: TASK, conversationId: id, messageId: 'msg-1', created: !input.conversationId }
  })
})

import { recordRejectionLearning } from '@/lib/learning/record-rejection'
import { after } from 'next/server'

function storedFix(n: number) {
  return {
    taskId: TASK, conversationId: CONV, note: `fix ${n}`, requestedAt: '2026-11-01T00:00:00.000Z', requestedBy: STAFF, outcome: 'changed',
  }
}

describe('Reject & fix it', () => {
  it('stores the reject, then starts a fix turn as the reviewer and marks the version', async () => {
    const res = await POST(req({ action: 'reject', rejection_reason: 'Headline is wrong: say Gunn steps down', fix: true }), PARAMS)
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.fix).toEqual({ started: true, conversationId: CONV })

    const row = tables.content_outputs[0]
    expect(row.review_status).toBe('rejected')
    expect(row.rejection_reason).toBe('Headline is wrong: say Gunn steps down')
    // The lesson is still learned, as for any reject.
    expect(after).toHaveBeenCalled()
    ;(vi.mocked(after).mock.calls.at(-1)?.[0] as () => unknown)()
    expect(recordRejectionLearning).toHaveBeenCalled()

    expect(createAgentTurn).toHaveBeenCalledTimes(1)
    const input = vi.mocked(createAgentTurn).mock.calls[0][0]
    expect(input.actorUserId).toBe(STAFF)
    expect(input.instruction).toContain('This is a fix the team asked for.')
    expect(input.instruction).toContain(`Piece id: ${CO}.`)
    expect(input.instruction).toMatch(/only what the note/i)
    expect(input.instruction).toContain('Headline is wrong: say Gunn steps down')
    expect(tables.agent_conversations[0].title).toMatch(/^Fix: /)

    const log = row.content_log as Array<{ version: number; rejection: unknown; fixes?: Array<{ taskId: string; note: string; before?: string }> }>
    expect(log).toHaveLength(1)
    expect(log[0].rejection).toBeTruthy()
    expect(log[0].fixes?.[0]).toMatchObject({ taskId: TASK, note: 'Headline is wrong: say Gunn steps down' })
    expect(log[0].fixes?.[0].before).toMatch(/^[0-9a-f]{32}$/)
  })

  it('a plain reject from staff starts nothing', async () => {
    const res = await POST(req({ action: 'reject', rejection_reason: 'Wrong angle' }), PARAMS)
    expect(res.status).toBe(200)
    expect((await res.json()).fix).toBeUndefined()
    expect(createAgentTurn).not.toHaveBeenCalled()
  })

  it('refuses a client before anything is stored', async () => {
    requester = CLIENT
    vi.mocked(createClient).mockResolvedValue({
      auth: { getUser: async () => ({ data: { user: { id: CLIENT } } }) },
    } as never)
    const res = await POST(req({ action: 'reject', rejection_reason: 'fix the photo', fix: true }), PARAMS)
    expect(res.status).toBe(403)
    expect(tables.content_outputs[0].review_status).toBe('pending_review')
    expect(createAgentTurn).not.toHaveBeenCalled()
  })

  it('refuses a fourth fix before anything is stored', async () => {
    tables.content_outputs[0].content_log = [1, 2, 3].map((version) => ({
      version, generatedAt: null, createdBy: 'The agent', createdByKind: 'agent', rejection: { issue: null, feedback: 'x' }, changed: null, fixes: [storedFix(version)],
    }))
    tables.content_outputs[0].version_number = 4
    tables.content_outputs[0].content_log = [
      ...(tables.content_outputs[0].content_log as Row[]),
      { version: 4, generatedAt: null, createdBy: 'The agent', createdByKind: 'agent', rejection: null, changed: 'Fixed.' },
    ]
    const res = await POST(req({ action: 'reject', rejection_reason: 'still wrong', fix: true }), PARAMS)
    expect(res.status).toBe(409)
    expect((await res.json()).error).toMatch(/fixed 3 times/i)
    expect(tables.content_outputs[0].review_status).toBe('pending_review')
    expect(createAgentTurn).not.toHaveBeenCalled()
  })

  it('refuses a second fix while one is running, even when the piece shows as draft', async () => {
    tables.content_outputs[0].review_status = 'draft'
    tables.content_outputs[0].content_log = [{
      version: 1, generatedAt: null, createdBy: 'The agent', createdByKind: 'agent', rejection: { issue: null, feedback: 'x' }, changed: null,
      fixes: [{ ...storedFix(1), outcome: undefined }],
    }]
    const res = await POST(req({ action: 'reject', rejection_reason: 'also the photo', fix: true }), PARAMS)
    expect(res.status).toBe(409)
    expect((await res.json()).code).toBe('fix_running')
    expect(tables.content_outputs[0].review_status).toBe('draft')
  })

  it('a fix that cannot start still leaves the reject, and says so', async () => {
    vi.mocked(createAgentTurn).mockRejectedValueOnce(new Error('queue down'))
    const res = await POST(req({ action: 'reject', rejection_reason: 'swap the photo', fix: true }), PARAMS)
    expect(res.status).toBe(200)
    expect((await res.json()).fix).toEqual({ started: false })
    expect(tables.content_outputs[0].review_status).toBe('rejected')
  })
})
