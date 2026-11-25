/**
 * ENG-930 — an external user cannot read or change connectors on a workspace they are not allowlisted for.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

const WORKSPACE_ID = '11111111-1111-4111-8111-111111111111'
const OWNER_ID = '22222222-2222-4222-8222-222222222222'
const EXTERNAL_ID = '33333333-3333-4333-8333-333333333333'
const OTHER_WORKSPACE_ID = '44444444-4444-4444-8444-444444444444'

const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
  createServiceClient: vi.fn(),
  disconnectProviderAccount: vi.fn(),
  accountUsedElsewhere: vi.fn(async (): Promise<boolean | null> => false),
}))

vi.mock('@/lib/social/connection-ownership', async (io) => ({
  ...(await io<typeof import('@/lib/social/connection-ownership')>()),
  accountUsedElsewhere: mocks.accountUsedElsewhere,
}))
vi.mock('@/lib/supabase/server', () => ({ createClient: mocks.createClient }))
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: mocks.createServiceClient }))
vi.mock('@/lib/social/disconnect-provider-account', () => ({
  disconnectProviderAccount: mocks.disconnectProviderAccount,
}))

import { GET, DELETE } from './route'

const workspaceRow = {
  id: WORKSPACE_ID, workspace_kind: 'standard', name: 'Client', slug: 'client', created_by: OWNER_ID,
  lens_id: null, brand_kit_id: null, agent_config: null, archived_at: null,
  onboarding_status: 'onboarded', content_language: null, content_languages: null,
}
const connections = [
  { platform: 'linkedin', connected: true, connected_at: '2026-09-01T00:00:00Z', platform_username: 'client' },
]

function externalServiceClient(opts: { allowlisted?: boolean; twoRows?: boolean } = {}) {
  const updateEq = vi.fn(async () => ({ error: null }))
  const update = vi.fn(() => ({ eq: updateEq }))
  const maybeSingle = vi.fn(async () => opts.twoRows
    ? { data: null, error: { code: 'PGRST116', message: 'multiple rows' } }
    : { data: { id: 'row-1', postforme_account_id: 'pfm-1' }, error: null })
  const readConnections = vi.fn(function eqChain() {
    return {
      eq: eqChain,
      maybeSingle,
      then: (resolve: (value: unknown) => unknown) =>
        Promise.resolve({ data: connections, error: null }).then(resolve),
    }
  })
  const from = vi.fn((table: string) => {
    if (table === 'client_workspaces') {
      return {
        select: () => ({ eq: () => ({ is: () => ({ single: async () => ({ data: workspaceRow, error: null }) }) }) }),
      }
    }
    if (table === 'external_workspace_allowlist_block') {
      return {
        select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }),
      }
    }
    return {
      select: () => ({ eq: readConnections }),
      update,
    }
  })
  const rpc = vi.fn(async (fn: string) => {
    if (fn === 'is_staff') return { data: false, error: null }
    if (fn === 'is_workspace_allowlisted') return { data: opts.allowlisted === true, error: null }
    if (fn === 'get_allowlisted_workspaces') {
      return {
        data: [{ workspace_id: opts.allowlisted === true ? WORKSPACE_ID : OTHER_WORKSPACE_ID }],
        error: null,
      }
    }
    return { data: null, error: null }
  })
  const getUserById = vi.fn(async () => ({ data: { user: { email: 'client@example.com', email_confirmed_at: '2026-09-01T00:00:00Z' } }, error: null }))
  return { from, rpc, auth: { admin: { getUserById } }, update, readConnections }
}

const params = { params: Promise.resolve({ workspaceId: WORKSPACE_ID }) }

beforeEach(() => {
  vi.clearAllMocks()
  mocks.createClient.mockResolvedValue({
    auth: { getUser: async () => ({ data: { user: { id: EXTERNAL_ID } } }) },
  })
})

describe('workspace social connectors — external user on a workspace they are not allowlisted for', () => {
  it('GET refuses them before reading connections', async () => {
    const service = externalServiceClient()
    mocks.createServiceClient.mockResolvedValue(service)

    const res = (await GET(new NextRequest(`http://localhost/api/w/${WORKSPACE_ID}/connectors/social`), params))!

    expect(res.status).toBe(403)
    expect(service.readConnections).not.toHaveBeenCalled()
  })

  it('DELETE refuses them before touching the provider or the row', async () => {
    const service = externalServiceClient()
    mocks.createServiceClient.mockResolvedValue(service)

    const res = (await DELETE(
      new NextRequest(`http://localhost/api/w/${WORKSPACE_ID}/connectors/social`, {
        method: 'DELETE',
        body: JSON.stringify({ platform: 'linkedin' }),
      }),
      params,
    ))!

    expect(res.status).toBe(403)
    expect(mocks.disconnectProviderAccount).not.toHaveBeenCalled()
    expect(service.update).not.toHaveBeenCalled()
  })
})

describe('workspace social connectors — allowlisted external on their own client (ENG-1017)', () => {
  it('GET still shows connection status', async () => {
    const service = externalServiceClient({ allowlisted: true })
    mocks.createServiceClient.mockResolvedValue(service)

    const res = (await GET(new NextRequest(`http://localhost/api/w/${WORKSPACE_ID}/connectors/social`), params))!

    expect(res.status).toBe(200)
    expect(service.readConnections).toHaveBeenCalled()
  })

  it('DELETE lets them disconnect on their own client', async () => {
    const service = externalServiceClient({ allowlisted: true })
    mocks.createServiceClient.mockResolvedValue(service)
    mocks.disconnectProviderAccount.mockResolvedValue(undefined)

    const res = (await DELETE(
      new NextRequest(`http://localhost/api/w/${WORKSPACE_ID}/connectors/social`, {
        method: 'DELETE',
        body: JSON.stringify({ platform: 'linkedin' }),
      }),
      params,
    ))!

    expect(res.status).toBe(200)
    expect(mocks.disconnectProviderAccount).toHaveBeenCalledWith('pfm-1')
    expect(service.update).toHaveBeenCalled()
  })

  const del = () => DELETE(
    new NextRequest(`http://localhost/api/w/${WORKSPACE_ID}/connectors/social`, {
      method: 'DELETE',
      body: JSON.stringify({ platform: 'linkedin' }),
    }),
    params,
  )

  it('ENG-2382: DELETE never revokes an account another connection uses, and still disconnects this row', async () => {
    const service = externalServiceClient({ allowlisted: true })
    mocks.createServiceClient.mockResolvedValue(service)
    mocks.accountUsedElsewhere.mockResolvedValueOnce(true)

    expect((await del())!.status).toBe(200)
    expect(mocks.accountUsedElsewhere).toHaveBeenCalledWith(expect.anything(), 'pfm-1', 'row-1')
    expect(mocks.disconnectProviderAccount).not.toHaveBeenCalled()
    expect(service.update).toHaveBeenCalled()
  })

  it('ENG-2382: DELETE changes nothing when that could not be read', async () => {
    const service = externalServiceClient({ allowlisted: true })
    mocks.createServiceClient.mockResolvedValue(service)
    mocks.accountUsedElsewhere.mockResolvedValueOnce(null)

    expect((await del())!.status).toBe(503)
    expect(mocks.disconnectProviderAccount).not.toHaveBeenCalled()
    expect(service.update).not.toHaveBeenCalled()
  })

  it('ENG-2382: DELETE with two rows says so and touches neither', async () => {
    const service = externalServiceClient({ allowlisted: true, twoRows: true })
    mocks.createServiceClient.mockResolvedValue(service)

    const res = (await del())!
    expect(res.status).toBe(409)
    expect((await res.json()).error).toContain('More than one account')
    expect(mocks.disconnectProviderAccount).not.toHaveBeenCalled()
    expect(service.update).not.toHaveBeenCalled()
  })
})
