import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * ENG-1255 — staff add/remove Mission Control allowlist emails for a workspace.
 * Staff only. Blocked emails (ENG-956) are refused. Search reuses staff_find_accounts_by_email.
 */
const mocks = vi.hoisted(() => ({
  session: { ok: true } as Record<string, unknown>,
  rpc: vi.fn(),
  rows: [] as Array<{ email: string; created_at: string }>,
  blocked: [] as string[],
  inserts: [] as Array<Record<string, unknown>>,
  deletes: [] as Array<Record<string, string>>,
  billingWrites: [] as Array<Record<string, unknown>>,
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'staff-1' } } }) } })),
}))
vi.mock('@/lib/workspace/staff-workspace-client', () => ({
  createStaffWorkspaceSession: vi.fn(async () => mocks.session),
  staffSessionErrorResponse: vi.fn(() => Response.json({ error: 'denied' }, { status: 403 })),
}))

import { DELETE, GET, POST } from './route'

const WS = 'ws-1'
const ACCOUNT = '99999999-9999-4999-8999-999999999999'

function serviceClient() {
  return {
    rpc: mocks.rpc,
    from: (table: string) => {
      if (table === 'client_workspaces') {
        return {
          update: (patch: Record<string, unknown>) => {
            mocks.billingWrites.push(patch)
            return { eq: async () => ({ error: null }) }
          },
        }
      }
      if (table === 'external_workspace_allowlist_block') {
        return {
          select: () => ({
            eq: (_column: string, value: string) => ({
              maybeSingle: async () => ({
                data: mocks.blocked.includes(String(value).trim().toLowerCase())
                  ? { email: value }
                  : null,
                error: null,
              }),
            }),
          }),
        }
      }
      if (table !== 'external_workspace_allowlist') {
        throw new Error(`unexpected table ${table}`)
      }
      return {
        select: () => ({
          eq: () => ({
            order: async () => ({ data: mocks.rows, error: null }),
          }),
        }),
        insert: async (row: Record<string, unknown>) => {
          mocks.inserts.push(row)
          const email = String(row.email)
          if (!mocks.rows.some((existing) => existing.email === email)) {
            mocks.rows.push({ email, created_at: '2026-10-13T00:00:00Z' })
          }
          return { error: null }
        },
        delete: () => ({
          eq: (column: string, value: string) => {
            const filter: Record<string, string> = { [column]: value }
            return {
              eq: async (column2: string, value2: string) => {
                filter[column2] = value2
                mocks.deletes.push(filter)
                mocks.rows = mocks.rows.filter((r) => r.email !== filter.email)
                return { error: null }
              },
            }
          },
        }),
      }
    },
  }
}

const params = { params: Promise.resolve({ workspaceId: WS }) }
const get = (url: string) => GET(new NextRequest(url), params)
const post = (body: unknown) =>
  POST(new NextRequest('http://localhost/api', { method: 'POST', body: JSON.stringify(body) }), params)
const del = (url: string, body?: unknown) =>
  DELETE(
    new NextRequest(url, {
      method: 'DELETE',
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    params,
  )

describe('allowlist route (ENG-1255)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.rows = []
    mocks.blocked = []
    mocks.inserts = []
    mocks.deletes = []
    mocks.billingWrites = []
    mocks.session = { ok: true, client: serviceClient(), workspace: { id: WS }, workspaceId: WS }
    mocks.rpc.mockImplementation(async (name: string) =>
      name === 'staff_find_accounts_by_email'
        ? {
            data: [
              {
                publisher_id: ACCOUNT,
                email: 'client@example.com',
                display_name: 'Client',
                is_staff: false,
              },
            ],
            error: null,
          }
        : { data: null, error: null },
    )
  })

  it('refuses anyone who is not staff', async () => {
    mocks.session = { ok: false, reason: 'not_staff' }
    expect((await get('http://localhost/api')).status).toBe(403)
    expect((await post({ email: 'a@client.com' })).status).toBe(403)
    expect((await del('http://localhost/api?email=a@client.com')).status).toBe(403)
    expect(mocks.inserts).toHaveLength(0)
    expect(mocks.deletes).toHaveLength(0)
  })

  it('lists the current allowlist', async () => {
    mocks.rows = [{ email: 'jane@client.com', created_at: '2026-10-01T00:00:00Z' }]
    const body = await (await get('http://localhost/api')).json()
    expect(body).toEqual({
      emails: [{ email: 'jane@client.com', createdAt: '2026-10-01T00:00:00Z' }],
    })
  })

  it('searches existing accounts by the start of their email (3+ characters)', async () => {
    const short = await (await get('http://localhost/api?q=cl')).json()
    expect(short).toEqual({ accounts: [] })
    const found = await (await get('http://localhost/api?q=Client@')).json()
    expect(mocks.rpc).toHaveBeenCalledWith('staff_find_accounts_by_email', {
      p_query: 'client@',
      p_limit: 10,
    })
    expect(found.accounts).toEqual([
      { publisherId: ACCOUNT, email: 'client@example.com', displayName: 'Client', isStaff: false },
    ])
  })

  it('adds one email', async () => {
    const response = await post({ email: ' Jane@Client.COM ' })
    expect(response.status).toBe(200)
    expect(mocks.inserts).toEqual([
      { email: 'jane@client.com', workspace_id: WS, created_by: 'staff-1' },
    ])
    expect(await response.json()).toEqual({
      emails: [{ email: 'jane@client.com', createdAt: '2026-10-13T00:00:00Z' }],
    })
    expect(mocks.billingWrites).toHaveLength(0)
  })

  it('adds many emails', async () => {
    const response = await post({ emails: ['one@client.com', 'two@client.com'] })
    expect(response.status).toBe(200)
    expect(mocks.inserts).toHaveLength(2)
    const body = await response.json()
    expect(body.emails.map((row: { email: string }) => row.email)).toEqual([
      'one@client.com',
      'two@client.com',
    ])
  })

  it('removes an email', async () => {
    mocks.rows = [{ email: 'jane@client.com', created_at: '2026-10-01T00:00:00Z' }]
    const response = await del('http://localhost/api?email=Jane@Client.COM')
    expect(response.status).toBe(200)
    expect(mocks.deletes).toEqual([{ workspace_id: WS, email: 'jane@client.com' }])
    expect(await response.json()).toEqual({ emails: [] })
  })

  it('rejects a blocked email (ENG-956)', async () => {
    mocks.blocked = ['blocked@client.com']
    const response = await post({ email: 'blocked@client.com' })
    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({
      error: 'blocked@client.com is blocked from Mission Control and cannot be allowlisted.',
    })
    expect(mocks.inserts).toHaveLength(0)
  })
})
