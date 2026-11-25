/**
 * `POST /api/automations` — the agent-driven create contract (dashboard-consolidation Phase 2, U11).
 *
 * An automation now belongs to exactly ONE client workspace (R12) and stores a natural-language
 * instruction (R13) — no self-serve path, no lens, no format. This suite pins:
 *   - the required instruction + workspace,
 *   - the per-CLIENT budget (per workspace, not per creator),
 *   - that the insert writes the instruction into `selection_criteria` with NULL lens/format,
 *   - and that workspace authorization gates the create before any quota is consulted.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(),
  createServiceClient: vi.fn(async () => ({
    rpc: async (name: string) => {
      if (name === 'is_staff') return { data: true, error: null }
      return { data: [], error: null }
    },
  })),
}))
vi.mock('@/lib/workspace/resolve-workspace-actor', async (importOriginal) => ({
  // Keep the REAL requireOnboarded; stub only the lookup + error mapper.
  ...(await importOriginal<typeof import('@/lib/workspace/resolve-workspace-actor')>()),
  resolveWorkspaceActor: vi.fn(),
  workspaceActorErrorResponse: vi.fn(),
}))

import { createClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import { POST } from '@/app/api/automations/route'

const USER = '11111111-1111-4111-8111-111111111111'
const CLIENT_A = '22222222-2222-4222-8222-222222222222'
const CLIENT_B = '33333333-3333-4333-8333-333333333333'

const getUser = vi.fn()
const insertMock = vi.fn()

/** A Supabase double modelling the per-workspace count + the insert. */
function stubDb(rows: Array<{ publisher_id: string; client_workspace_id: string | null }>) {
  const from = (table: string) => {
    if (table !== 'automations') throw new Error(`unexpected table ${table}`)
    let filtered = [...rows]
    const b: Record<string, unknown> = {}
    b.select = () => b
    b.eq = (col: string, val: unknown) => {
      filtered = filtered.filter((r) => (r as Record<string, unknown>)[col] === val)
      return b
    }
    b.is = (col: string, val: unknown) => {
      filtered = filtered.filter((r) => (r as Record<string, unknown>)[col] === val)
      return b
    }
    b.insert = (payload: unknown) => {
      insertMock(payload)
      return {
        select: () => ({
          single: async () => ({ data: { id: 'new-automation', ...(payload as object) }, error: null }),
        }),
      }
    }
    b.then = (resolve: (v: unknown) => unknown) =>
      Promise.resolve({ count: filtered.length, data: filtered, error: null }).then(resolve)
    return b
  }
  return { from }
}

/**
 * ENG-2377: rows are counted and written by the service client the workspace check hands back. The
 * person's own client only says who they are; touching the table with it fails the test.
 */
function useDb(rows: Array<{ publisher_id: string; client_workspace_id: string | null }>) {
  vi.mocked(createClient).mockResolvedValue({
    auth: { getUser },
    from: (table: string) => { throw new Error(`the person's client must not touch ${table}`) },
  } as never)
  const client = stubDb(rows)
  vi.mocked(resolveWorkspaceActor).mockImplementation(
    async (workspaceId: string) =>
      ({ ok: true, workspaceId, client, workspace: { onboarding_status: 'onboarded' } }) as never,
  )
}

function req(body: Record<string, unknown>) {
  return new NextRequest('http://localhost/api/automations', {
    method: 'POST',
    body: JSON.stringify({
      name: 'Daily roundup',
      schedule_type: 'daily',
      schedule_time: '09:00',
      instruction: 'Write a short daily news roundup in the client voice.',
      client_workspace_id: CLIENT_A,
      ...body,
    }),
  })
}

/** N automations bound to a client. */
const forClient = (n: number, ws: string) =>
  Array.from({ length: n }, () => ({ publisher_id: USER, client_workspace_id: ws }))

beforeEach(() => {
  vi.clearAllMocks()
  getUser.mockResolvedValue({ data: { user: { id: USER } } })
})

describe('the agent-driven create contract', () => {
  it('creates an automation with an instruction + workspace, writing NULL lens/format', async () => {
    useDb([])

    const res = await POST(req({}))

    expect(res.status).toBe(200)
    expect(insertMock).toHaveBeenCalledWith(
      expect.objectContaining({
        client_workspace_id: CLIENT_A,
        publisher_id: USER,
        selection_criteria: { instruction: 'Write a short daily news roundup in the client voice.' },
        format_spec_id: null,
        lens_id: null,
      }),
    )
  })

  it('REFUSES an empty instruction', async () => {
    useDb([])

    const res = await POST(req({ instruction: '   ' }))

    expect(res.status).toBe(400)
    await expect(res.json()).resolves.toMatchObject({ error: expect.stringContaining('instruction') })
    expect(insertMock).not.toHaveBeenCalled()
  })

  it('REFUSES a create with no client workspace', async () => {
    useDb([])

    const res = await POST(req({ client_workspace_id: undefined }))

    expect(res.status).toBe(400)
    await expect(res.json()).resolves.toMatchObject({ error: expect.stringContaining('client workspace') })
    expect(insertMock).not.toHaveBeenCalled()
  })
})

describe('the client budget is PER WORKSPACE, not per creator', () => {
  it('REFUSES an 11th automation on the SAME client (limit is 10)', async () => {
    useDb(forClient(10, CLIENT_A))

    const res = await POST(req({ client_workspace_id: CLIENT_A }))

    expect(res.status).toBe(400)
    await expect(res.json()).resolves.toMatchObject({
      error: expect.stringContaining('This client already has the maximum'),
    })
    expect(insertMock).not.toHaveBeenCalled()
  })

  it('a FULL client does not block a DIFFERENT client', async () => {
    useDb(forClient(10, CLIENT_A))

    const res = await POST(req({ client_workspace_id: CLIENT_B }))

    expect(res.status).toBe(200)
    expect(insertMock).toHaveBeenCalledWith(
      expect.objectContaining({ client_workspace_id: CLIENT_B }),
    )
  })

  it('counts a client’s automations regardless of WHICH staff member created them', async () => {
    const OTHER_STAFF = '44444444-4444-4444-8444-444444444444'
    // 10 automations on CLIENT_A from a MIX of staff → the 11th is refused, proving the budget counts
    // the whole workspace regardless of which staff member created each one.
    useDb([
      ...Array.from({ length: 5 }, () => ({ publisher_id: OTHER_STAFF, client_workspace_id: CLIENT_A })),
      ...Array.from({ length: 5 }, () => ({ publisher_id: USER, client_workspace_id: CLIENT_A })),
    ])

    const res = await POST(req({ client_workspace_id: CLIENT_A }))

    expect(res.status).toBe(400)
  })
})

describe('authorization still gates the create', () => {
  it('a caller who may not act in the workspace is refused BEFORE any quota is consulted', async () => {
    useDb([])
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({
      ok: false,
      reason: 'not_authorized',
    } as never)
    const { workspaceActorErrorResponse } = await import('@/lib/workspace/resolve-workspace-actor')
    vi.mocked(workspaceActorErrorResponse).mockReturnValue(
      new Response(JSON.stringify({ error: 'denied' }), { status: 403 }) as never,
    )

    const res = await POST(req({ client_workspace_id: CLIENT_A }))

    expect(res.status).toBe(403)
    expect(insertMock).not.toHaveBeenCalled()
  })
})
