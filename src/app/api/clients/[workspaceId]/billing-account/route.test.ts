import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * ENG-1144 — staff pick the client account that pays for a workspace. Staff only; every change is
 * audit-logged; the account must already exist.
 */
const mocks = vi.hoisted(() => ({
  session: { ok: true } as Record<string, unknown>,
  audit: vi.fn(async () => ({ written: true })),
  updates: [] as Array<Record<string, unknown>>,
  rpc: vi.fn(),
  current: 'old-account' as string | null,
  publisherExists: true,
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'staff-1' } } }) } })),
}))
vi.mock('@/lib/workspace/staff-workspace-client', () => ({
  createStaffWorkspaceSession: vi.fn(async () => mocks.session),
  staffSessionErrorResponse: vi.fn(() => Response.json({ error: 'denied' }, { status: 403 })),
}))
vi.mock('@/lib/clients/audit-log', () => ({ writeAuditLog: mocks.audit }))
vi.mock('@/lib/usage/workspace-billing-display', () => ({
  loadBillingAccountSummary: vi.fn(async () => null),
  loadClientUsageDisplay: vi.fn(async () => null),
}))

import { GET, PUT } from './route'

const WS = 'ws-1'
const NEW_ACCOUNT = '99999999-9999-4999-8999-999999999999'

function serviceClient() {
  return {
    rpc: mocks.rpc,
    from: (table: string) => {
      if (table === 'external_workspace_allowlist') {
        throw new Error('Who pays must not write the allowlist')
      }
      const chain: Record<string, unknown> = {
        select: () => chain,
        eq: () => chain,
        maybeSingle: async () => ({ data: table === 'publishers' && mocks.publisherExists ? { id: NEW_ACCOUNT } : null, error: null }),
        single: async () => ({ data: { billing_publisher_id: mocks.current }, error: null }),
        update: (patch: Record<string, unknown>) => {
          mocks.updates.push(patch)
          return { eq: async () => ({ error: null }) }
        },
      }
      return chain
    },
  }
}

const params = { params: Promise.resolve({ workspaceId: WS }) }
const put = (body: unknown) => PUT(new NextRequest('http://localhost/api', { method: 'PUT', body: JSON.stringify(body) }), params)

describe('billing-account route', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.updates = []
    mocks.current = 'old-account'
    mocks.publisherExists = true
    mocks.session = { ok: true, client: serviceClient(), workspace: { id: WS }, workspaceId: WS }
    mocks.rpc.mockImplementation(async (name: string) => (name === 'staff_find_accounts_by_email'
      ? { data: [{ publisher_id: NEW_ACCOUNT, email: 'client@example.com', display_name: 'Client', is_staff: false }], error: null }
      : { data: null, error: null }))
  })

  it('refuses anyone who is not staff', async () => {
    mocks.session = { ok: false, reason: 'not_staff' }
    expect((await GET(new NextRequest('http://localhost/api?q=client'), params)).status).toBe(403)
    expect((await put({ publisherId: NEW_ACCOUNT })).status).toBe(403)
    expect(mocks.updates).toHaveLength(0)
  })

  it('searches existing accounts by the start of their email (3+ characters)', async () => {
    const short = await (await GET(new NextRequest('http://localhost/api?q=cl'), params)).json()
    expect(short).toEqual({ accounts: [] })
    const found = await (await GET(new NextRequest('http://localhost/api?q=Client@'), params)).json()
    expect(mocks.rpc).toHaveBeenCalledWith('staff_find_accounts_by_email', { p_query: 'client@', p_limit: 10 })
    expect(found.accounts).toEqual([{ publisherId: NEW_ACCOUNT, email: 'client@example.com', displayName: 'Client', isStaff: false }])
  })

  it('picks an existing account: writes who and when, logs the change, and makes the allowance row', async () => {
    const response = await put({ publisherId: NEW_ACCOUNT })
    expect(response.status).toBe(200)
    expect(mocks.updates).toEqual([expect.objectContaining({ billing_publisher_id: NEW_ACCOUNT, billing_set_by: 'staff-1', billing_set_at: expect.any(String) })])
    expect(mocks.audit).toHaveBeenCalledWith(expect.anything(), {
      workspaceId: WS,
      field: 'billing_publisher_id',
      oldValue: 'old-account',
      newValue: NEW_ACCOUNT,
      changedByUserId: 'staff-1',
    })
    expect(mocks.rpc).toHaveBeenCalledWith('ensure_usage_allowance', { p_publisher_id: NEW_ACCOUNT })
  })

  it('refuses an account that does not exist, and anything that is not an id', async () => {
    mocks.publisherExists = false
    expect((await put({ publisherId: NEW_ACCOUNT })).status).toBe(400)
    expect((await put({ publisherId: 'client@example.com' })).status).toBe(400)
    expect(mocks.updates).toHaveLength(0)
    expect(mocks.audit).not.toHaveBeenCalled()
  })

  it('picking Who pays never writes the Mission Control allowlist', async () => {
    const source = readFileSync(join(process.cwd(), 'src/app/api/clients/[workspaceId]/billing-account/route.ts'), 'utf8')
    expect(source).not.toMatch(/external_workspace_allowlist/)
    expect((await put({ publisherId: NEW_ACCOUNT })).status).toBe(200)
    expect(mocks.updates.every((patch) => !('email' in patch))).toBe(true)
  })

  it('clearing the account goes back to A47 paying, and is logged', async () => {
    const response = await put({ publisherId: null })
    expect(response.status).toBe(200)
    expect(mocks.updates[0]).toMatchObject({ billing_publisher_id: null })
    expect(mocks.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ oldValue: 'old-account', newValue: null }))
  })
})
