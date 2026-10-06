import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createServiceClient } from '@/lib/supabase/server'
import { GET } from '@/app/api/v1/workspaces/[id]/tasks/[taskId]/route'
import {
  ACTOR_ID,
  JOB_ID,
  VALID_TOKEN,
  WORKSPACE_ID,
  bearerHeaders,
  makeChain,
  makeRequest,
  type Resolved,
} from '../../test-helpers'

vi.mock('@/lib/supabase/server', () => ({
  createServiceClient: vi.fn(),
}))

const TASK_ID = JOB_ID
const OTHER_ID = '99999999-9999-4999-8999-999999999999'
const NOT_FOUND = { error: 'not_found' }

const PARAMS = (id = WORKSPACE_ID, taskId = TASK_ID) => ({
  params: Promise.resolve({ id, taskId }),
})

function actorHeaders(actorId = ACTOR_ID, extra: Record<string, string> = {}): Record<string, string> {
  return { ...bearerHeaders(), 'X-Actor-Id': actorId, ...extra }
}

function withSingle(resolved: Resolved) {
  const chain = makeChain(resolved)
  return Object.assign(chain, {
    single: vi.fn(async () => resolved),
  })
}

const TASK_ROW = {
  id: TASK_ID,
  workspace_id: WORKSPACE_ID,
  status: 'waiting',
  status_reason: 'approval',
  current_stage: 'awaiting approval',
  trigger_type: 'chat',
  triggered_by: ACTOR_ID,
  conversation_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  runtime: 'workflow-agent-v1',
  created_at: '2026-09-20T12:00:00.000Z',
  updated_at: '2026-09-20T12:01:00.000Z',
  started_at: '2026-09-20T12:00:05.000Z',
  finished_at: null,
  waiting_at: '2026-09-20T12:01:00.000Z',
  last_error_code: null,
}

function workspaceRow(createdBy = ACTOR_ID) {
  return {
    id: WORKSPACE_ID,
    workspace_kind: 'standard',
    name: 'Desk',
    slug: 'desk',
    created_by: createdBy,
    lens_id: null,
    brand_kit_id: null,
    agent_config: null,
    archived_at: null,
    onboarding_status: 'onboarded',
    content_language: 'en',
    content_languages: ['en'],
  }
}

function mockDb(opts: {
  isStaff?: boolean
  staffError?: unknown
  workspace?: Resolved
  task?: Resolved
}) {
  const workspaceChain = withSingle(
    opts.workspace ?? { data: workspaceRow(), error: null },
  )
  const taskChain = makeChain(opts.task ?? { data: TASK_ROW, error: null })
  const from = vi.fn((table: string) => {
    if (table === 'client_workspaces') return workspaceChain
    if (table === 'agent_tasks') return taskChain
    if (table === 'external_workspace_allowlist_block') {
      return {
        select: () => ({
          eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }),
        }),
      }
    }
    throw new Error(`unexpected table ${table}`)
  })
  const rpc = vi.fn(async (fn: string) => {
    if (fn === 'is_staff') return { data: opts.isStaff ?? false, error: opts.staffError ?? null }
    if (fn === 'is_workspace_allowlisted') return { data: false, error: null }
    throw new Error(`unexpected rpc ${fn}`)
  })
  vi.mocked(createServiceClient).mockImplementation(async () => ({
    from,
    rpc,
    auth: {
      admin: {
        getUserById: async () => ({
          data: {
            user: {
              email: 'stranger@example.com',
              email_confirmed_at: '2026-09-01T00:00:00Z',
            },
          },
          error: null,
        }),
      },
    },
  }) as never)
  return { from, rpc, taskChain, workspaceChain }
}

beforeEach(() => {
  vi.clearAllMocks()
  process.env.MASTER_LENS_EXPORT_TOKEN = VALID_TOKEN
})

afterEach(() => {
  delete process.env.MASTER_LENS_EXPORT_TOKEN
})

describe('GET /api/v1/workspaces/:id/tasks/:taskId', () => {
  it('returns 401 when Bearer is missing, wrong, or only a cookie is sent', async () => {
    for (const headers of [
      {},
      bearerHeaders('wrong-token'),
      bearerHeaders('bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'),
      { authorization: `bearer ${VALID_TOKEN}` },
      { Cookie: 'sb-access-token=session' },
    ]) {
      const res = await GET(makeRequest(headers), PARAMS())
      expect(res.status).toBe(401)
      expect(await res.json()).toEqual({ error: 'Unauthorized' })
    }
    expect(createServiceClient).not.toHaveBeenCalled()
  })

  it('returns one 404 body for a bad id or a missing actor, before any read', async () => {
    for (const [headers, params] of [
      [actorHeaders(), PARAMS('not-a-uuid', TASK_ID)],
      [actorHeaders(), PARAMS(WORKSPACE_ID, 'not-a-uuid')],
      [bearerHeaders(), PARAMS()],
      [actorHeaders('not-a-person'), PARAMS()],
    ] as const) {
      const res = await GET(makeRequest(headers), params)
      expect(res.status).toBe(404)
      expect(await res.json()).toEqual(NOT_FOUND)
    }
    expect(createServiceClient).not.toHaveBeenCalled()
  })

  it('returns the same 404 when the actor is not the owner and not staff', async () => {
    const { from } = mockDb({
      isStaff: false,
      workspace: { data: workspaceRow(OTHER_ID), error: null },
    })
    const res = await GET(
      makeRequest({ ...actorHeaders(), Cookie: 'sb-access-token=session' }),
      PARAMS(),
    )
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual(NOT_FOUND)
    expect(from).not.toHaveBeenCalledWith('agent_tasks')
  })

  it('returns the same 404 when the workspace or the durable task is missing', async () => {
    mockDb({
      workspace: { data: null, error: { code: 'PGRST116', message: 'No rows' } },
    })
    const missingWorkspace = await GET(makeRequest(actorHeaders()), PARAMS())
    expect(missingWorkspace.status).toBe(404)
    expect(await missingWorkspace.json()).toEqual(NOT_FOUND)

    mockDb({ task: { data: null, error: null } })
    const missingTask = await GET(makeRequest(actorHeaders()), PARAMS())
    expect(missingTask.status).toBe(404)
    expect(await missingTask.json()).toEqual(NOT_FOUND)
  })

  it('returns task status for the workspace owner without a browser session', async () => {
    const { from, rpc, taskChain } = mockDb({})
    const res = await GET(
      makeRequest({ ...actorHeaders(), Cookie: 'sb-access-token=ignored' }),
      PARAMS(),
    )
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual(TASK_ROW)
    expect(rpc).not.toHaveBeenCalled()
    expect(from).toHaveBeenCalledWith('agent_tasks')
    expect(taskChain.select).toHaveBeenCalledWith(
      'id, workspace_id, status, status_reason, current_stage, trigger_type, triggered_by, conversation_id, runtime, created_at, updated_at, started_at, finished_at, waiting_at, last_error_code',
    )
    expect(taskChain.eq).toHaveBeenCalledWith('runtime', 'workflow-agent-v1')
    expect(taskChain.eq).toHaveBeenCalledWith('workspace_id', WORKSPACE_ID)
    expect(taskChain.update).not.toHaveBeenCalled()
    expect(taskChain.insert).not.toHaveBeenCalled()
  })

  it('returns task status for staff who do not own the workspace', async () => {
    const { rpc } = mockDb({
      isStaff: true,
      workspace: { data: workspaceRow(OTHER_ID), error: null },
    })
    const res = await GET(makeRequest(actorHeaders()), PARAMS())
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual(TASK_ROW)
    expect(rpc).toHaveBeenCalledWith('is_staff', { uid: ACTOR_ID })
  })

  it('returns server_error when the staff check fails', async () => {
    mockDb({
      staffError: { message: 'rpc down' },
      workspace: { data: workspaceRow(OTHER_ID), error: null },
    })
    const res = await GET(makeRequest(actorHeaders()), PARAMS())
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'server_error' })
  })

  it('returns server_error when access or the status row cannot be read', async () => {
    mockDb({
      workspace: { data: null, error: { code: '57014', message: 'timeout' } },
    })
    const access = await GET(makeRequest(actorHeaders()), PARAMS())
    expect(access.status).toBe(500)
    expect(await access.json()).toEqual({ error: 'server_error' })

    mockDb({ task: { data: null, error: { message: 'db down' } } })
    const lookup = await GET(makeRequest(actorHeaders()), PARAMS())
    expect(lookup.status).toBe(500)
    expect(await lookup.json()).toEqual({ error: 'server_error' })

    mockDb({
      task: { data: { ...TASK_ROW, status: 'processing' }, error: null },
    })
    const unmapped = await GET(makeRequest(actorHeaders()), PARAMS())
    expect(unmapped.status).toBe(500)
    expect(await unmapped.json()).toEqual({ error: 'server_error' })
  })
})
