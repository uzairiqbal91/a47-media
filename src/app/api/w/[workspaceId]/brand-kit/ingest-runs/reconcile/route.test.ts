import { beforeEach, describe, expect, it, vi } from 'vitest'

const getUserMock = vi.fn()
const fetchRunMock = vi.fn()
const finalizeMock = vi.fn()

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: getUserMock } }),
}))
vi.mock('@/lib/workspace/resolve-workspace-actor', async (orig) => {
  const actual = await orig<typeof import('@/lib/workspace/resolve-workspace-actor')>()
  return { ...actual, resolveWorkspaceActor: vi.fn() }
})
vi.mock('@/lib/ingest/apify', () => ({
  isApifyConfigured: () => true,
  fetchRun: (...args: unknown[]) => fetchRunMock(...args),
}))
vi.mock('@/lib/ingest/finalize-run', () => ({
  finalizeClaimedIngestRun: (...args: unknown[]) => finalizeMock(...args),
}))

import { POST } from './route'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'

const WS = '11111111-1111-1111-1111-111111111111'
const USER = 'user-1'
const params = Promise.resolve({ workspaceId: WS })

const row = {
  id: 'run-1',
  brand_kit_id: 'kit-1',
  client_workspace_id: WS,
  external_run_id: 'apify-1',
  source_type: 'instagram',
  status: 'running',
}

function makeClient(rows = [row], claimed = true) {
  const updates: Array<Record<string, unknown>> = []
  const client = {
    from: () => {
      const query: Record<string, unknown> = {}
      query.select = () => query
      query.eq = () => query
      query.not = () => query
      query.order = () => query
      query.limit = async () => ({ data: rows, error: null })
      query.update = (value: Record<string, unknown>) => {
        updates.push(value)
        const updateQuery: Record<string, unknown> = {}
        updateQuery.eq = () => updateQuery
        updateQuery.select = () => updateQuery
        updateQuery.maybeSingle = async () => ({
          data: claimed ? { id: row.id } : null,
          error: null,
        })
        return updateQuery
      }
      return query
    },
  }
  return { client, updates }
}

beforeEach(() => {
  vi.clearAllMocks()
  getUserMock.mockResolvedValue({ data: { user: { id: USER } } })
})

describe('POST brand-kit ingest reconciliation', () => {
  it('leaves a genuinely active Apify run alone', async () => {
    const { client, updates } = makeClient()
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({
      ok: true,
      client,
      actorUserId: USER,
      workspaceId: WS,
      via: 'owner',
    } as never)
    fetchRunMock.mockResolvedValue({
      status: 'RUNNING',
      defaultDatasetId: 'dataset-1',
      usageTotalUsd: 0.01,
    })

    const response = await POST({} as Request, { params })

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      ok: true,
      checked: 1,
      active: 1,
      completed: 0,
      failed: 0,
    })
    expect(updates).toHaveLength(0)
    expect(finalizeMock).not.toHaveBeenCalled()
  })

  it('claims and finalizes a terminal run through the shared finalizer', async () => {
    const { client, updates } = makeClient()
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({
      ok: true,
      client,
      actorUserId: USER,
      workspaceId: WS,
      via: 'owner',
    } as never)
    const terminal = {
      status: 'SUCCEEDED',
      defaultDatasetId: 'dataset-1',
      usageTotalUsd: 0.02,
    }
    fetchRunMock.mockResolvedValue(terminal)
    finalizeMock.mockResolvedValue('completed')

    const response = await POST({} as Request, { params })

    expect(response.status).toBe(200)
    expect(updates).toHaveLength(1)
    expect(updates[0]).toEqual(expect.objectContaining({ status: 'ingesting' }))
    expect(finalizeMock).toHaveBeenCalledWith(client, row, terminal)
    expect(await response.json()).toEqual({
      ok: true,
      checked: 1,
      active: 0,
      completed: 1,
      failed: 0,
    })
  })

  it('rejects an unauthenticated caller before querying a workspace', async () => {
    getUserMock.mockResolvedValue({ data: { user: null } })

    const response = await POST({} as Request, { params })

    expect(response.status).toBe(401)
    expect(resolveWorkspaceActor).not.toHaveBeenCalled()
    expect(fetchRunMock).not.toHaveBeenCalled()
  })
})
