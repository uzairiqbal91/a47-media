import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

/**
 * Tenant-isolation coverage for the ENG-89 workspace social boundary.
 *
 * The whole point of that change is that a per-client (workspace) connection and
 * an operator's personal connection are DIFFERENT rows in `social_connections`,
 * distinguished only by `client_workspace_id`. Every query therefore has to
 * carry one half of a predicate pair:
 *
 *   workspace scope -> .eq('client_workspace_id', <id>)
 *   personal scope  -> .is('client_workspace_id', null)
 *
 * Getting one wrong does not throw; it silently reads or writes the wrong
 * tenant's row. These tests record the actual filter calls each route makes and
 * assert the pairing, so dropping a predicate fails a test instead of leaking.
 */

vi.mock('@/lib/social/connection-ownership', async (io) => ({
  ...(await io<typeof import('@/lib/social/connection-ownership')>()),
  accountUsedElsewhere: vi.fn(async () => false),
}))
vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(),
  createServiceClient: vi.fn(),
}))
vi.mock('@/lib/workspace/resolve-workspace-actor', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/workspace/resolve-workspace-actor')>()),
  resolveWorkspaceActor: vi.fn(),
}))
vi.mock('@/lib/social/postforme-client', () => ({
  disconnectAccount: vi.fn(async () => {}),
  getAuthUrl: vi.fn(async () => ({ url: 'https://pfm.example/auth', platform: 'linkedin' })),
  listAccounts: vi.fn(async () => []),
}))

import { createClient, createServiceClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import { accountUsedElsewhere } from '@/lib/social/connection-ownership'
import { disconnectAccount } from '@/lib/social/postforme-client'
import { DELETE as workspaceDisconnect, GET as workspaceList } from '@/app/api/w/[workspaceId]/connectors/social/route'
import { DELETE as personalDisconnect } from '@/app/api/social/disconnect/route'

const WORKSPACE_ID = 'ws-1'
const USER_ID = 'user-1'

interface FilterCall {
  table: string
  op: 'eq' | 'is'
  column: string
  value: unknown
}

/**
 * Supabase double that records every .eq()/.is() filter per table so the tests
 * can assert on the scoping predicates the route actually applied.
 */
function recordingClient(row: Record<string, unknown> | null, calls: FilterCall[]) {
  return {
    from(table: string) {
      const b: Record<string, unknown> = {}
      b.select = () => b
      b.update = () => b
      b.eq = (column: string, value: unknown) => {
        calls.push({ table, op: 'eq', column, value })
        return b
      }
      b.is = (column: string, value: unknown) => {
        calls.push({ table, op: 'is', column, value })
        return b
      }
      b.single = async () => ({ data: row, error: null })
      b.maybeSingle = async () => ({ data: row, error: null })
      b.then = undefined
      return b
    },
  }
}

function authedUser() {
  return { auth: { getUser: async () => ({ data: { user: { id: USER_ID } } }) } }
}

function connectionFilters(calls: FilterCall[]) {
  return calls.filter((c) => c.table === 'social_connections')
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(createClient).mockResolvedValue(authedUser() as never)
})

describe('workspace social connectors are scoped to their client_workspace_id', () => {
  it('GET reads only rows bound to this workspace, and never the personal row', async () => {
    const calls: FilterCall[] = []
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({
      ok: true,
      workspace: { id: WORKSPACE_ID, created_by: 'owner-1' },
      client: recordingClient(null, calls),
      workspaceId: WORKSPACE_ID,
      actorUserId: USER_ID,
      via: 'owner',
    } as never)

    const res = (await workspaceList(
      new NextRequest('https://example.com/api/w/ws-1/connectors/social'),
      { params: Promise.resolve({ workspaceId: WORKSPACE_ID }) },
    ))!

    expect(res.status).toBe(200)
    const filters = connectionFilters(calls)
    expect(filters).toContainEqual({
      table: 'social_connections', op: 'eq', column: 'client_workspace_id', value: WORKSPACE_ID,
    })
    // Must NOT fall back to the personal row, and must not scope by publisher.
    expect(filters.some((c) => c.column === 'client_workspace_id' && c.op === 'is')).toBe(false)
    expect(filters.some((c) => c.column === 'publisher_id')).toBe(false)
  })

  it('DELETE disconnects only this workspace binding', async () => {
    const calls: FilterCall[] = []
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({
      ok: true,
      workspace: { id: WORKSPACE_ID, created_by: 'owner-1' },
      client: recordingClient({ id: 'conn-1', postforme_account_id: 'pfm-1' }, calls),
      workspaceId: WORKSPACE_ID,
      actorUserId: USER_ID,
      via: 'owner',
    } as never)

    const res = (await workspaceDisconnect(
      new NextRequest('https://example.com/api/w/ws-1/connectors/social', {
        method: 'DELETE',
        body: JSON.stringify({ platform: 'linkedin' }),
      }),
      { params: Promise.resolve({ workspaceId: WORKSPACE_ID }) },
    ))!

    expect(res.status).toBe(200)
    const filters = connectionFilters(calls)
    expect(filters).toContainEqual({
      table: 'social_connections', op: 'eq', column: 'client_workspace_id', value: WORKSPACE_ID,
    })
    expect(filters.some((c) => c.column === 'client_workspace_id' && c.op === 'is')).toBe(false)
  })

  it('DELETE still clears the local row when the provider disconnect fails', async () => {
    // A Post for Me outage must not strand the client showing "Connected" with
    // no operator recourse -- /api/social/disconnect has always behaved this way.
    const calls: FilterCall[] = []
    vi.mocked(disconnectAccount).mockRejectedValueOnce(new Error('provider 503'))
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({
      ok: true,
      workspace: { id: WORKSPACE_ID, created_by: 'owner-1' },
      client: recordingClient({ id: 'conn-1', postforme_account_id: 'pfm-1' }, calls),
      workspaceId: WORKSPACE_ID,
      actorUserId: USER_ID,
      via: 'owner',
    } as never)

    const res = (await workspaceDisconnect(
      new NextRequest('https://example.com/api/w/ws-1/connectors/social', {
        method: 'DELETE',
        body: JSON.stringify({ platform: 'linkedin' }),
      }),
      { params: Promise.resolve({ workspaceId: WORKSPACE_ID }) },
    ))!

    expect(res.status).toBe(200)
    // The local row was still updated by id despite the provider throwing.
    expect(calls.some((c) => c.table === 'social_connections' && c.column === 'id')).toBe(true)
  })

  it('an unauthorized actor gets the resolveWorkspaceActor refusal, not workspace data', async () => {
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: false, reason: 'not_authorized' } as never)

    const res = (await workspaceList(
      new NextRequest('https://example.com/api/w/ws-1/connectors/social'),
      { params: Promise.resolve({ workspaceId: WORKSPACE_ID }) },
    ))!

    expect(res.status).toBe(403)
    expect(await res.json()).not.toHaveProperty('connections')
  })
})

describe('the personal disconnect route never touches a client workspace binding', () => {
  it('scopes both the lookup and the update to client_workspace_id IS NULL', async () => {
    const calls: FilterCall[] = []
    vi.mocked(createServiceClient).mockResolvedValue(
      recordingClient({ postforme_account_id: 'pfm-personal' }, calls) as never,
    )

    const res = (await personalDisconnect(
      new NextRequest('https://example.com/api/social/disconnect', {
        method: 'DELETE',
        body: JSON.stringify({ platform: 'linkedin' }),
      }),
    ))!

    expect(res.status).toBe(200)
    const filters = connectionFilters(calls)
    // Both the read and the write must carry publisher_id + IS NULL.
    expect(filters).toContainEqual({
      table: 'social_connections', op: 'is', column: 'client_workspace_id', value: null,
    })
    expect(filters).toContainEqual({
      table: 'social_connections', op: 'eq', column: 'publisher_id', value: USER_ID,
    })
    expect(
      filters.filter((c) => c.column === 'client_workspace_id' && c.op === 'is').length,
    ).toBeGreaterThanOrEqual(2)
    // It must never scope to a concrete workspace id.
    expect(filters.some((c) => c.column === 'client_workspace_id' && c.op === 'eq')).toBe(false)
  })

  it('ENG-2382: the personal disconnect changes nothing when the account could not be checked', async () => {
    const calls: FilterCall[] = []
    const update = vi.fn()
    vi.mocked(accountUsedElsewhere).mockResolvedValueOnce(null)
    const client = recordingClient({ id: 'conn-1', postforme_account_id: 'pfm-1' }, calls)
    vi.mocked(createServiceClient).mockResolvedValue({
      from: (table: string) => ({ ...client.from(table), update }),
    } as never)
    const res = (await personalDisconnect(
      new NextRequest('https://example.com/api/social/disconnect', { method: 'DELETE', body: JSON.stringify({ platform: 'linkedin' }) }),
    ))!
    expect(res.status).toBe(503)
    expect(update).not.toHaveBeenCalled()
    expect(disconnectAccount).not.toHaveBeenCalled()
  })
})
