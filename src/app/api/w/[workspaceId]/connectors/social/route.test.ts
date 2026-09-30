/**
 * ENG-914 — an external Mission Control user sees only the workspaces they are allowlisted for.
 *
 * This user is allowlisted for a DIFFERENT workspace, so here they are a stranger: the connector GET
 * refuses them before reading anything, and the DELETE refuses them before touching the provider.
 * Both run the real resolver.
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
  disconnectAccount: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({ createClient: mocks.createClient }))
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: mocks.createServiceClient }))
vi.mock('@/lib/social/postforme-client', () => ({ disconnectAccount: mocks.disconnectAccount }))

import { GET, DELETE } from './route'

const workspaceRow = {
  id: WORKSPACE_ID, workspace_kind: 'standard', name: 'Client', slug: 'client', created_by: OWNER_ID,
  lens_id: null, brand_kit_id: null, agent_config: null, archived_at: null,
  onboarding_status: 'onboarded', content_language: null, content_languages: null,
}
const connections = [
  { platform: 'linkedin', connected: true, connected_at: '2026-09-01T00:00:00Z', platform_username: 'client' },
]

function externalServiceClient() {
  const update = vi.fn()
  const readConnections = vi.fn(async () => ({ data: connections, error: null }))
  const from = vi.fn((table: string) => {
    if (table === 'client_workspaces') {
      return {
        select: () => ({ eq: () => ({ is: () => ({ single: async () => ({ data: workspaceRow, error: null }) }) }) }),
      }
    }
    // social_connections
    return {
      select: () => ({ eq: readConnections }),
      update,
    }
  })
  const rpc = vi.fn(async (fn: string) => {
    if (fn === 'is_staff') return { data: false, error: null }
    if (fn === 'is_workspace_allowlisted') return { data: false, error: null }
    if (fn === 'get_allowlisted_workspaces') return { data: [{ workspace_id: OTHER_WORKSPACE_ID }], error: null }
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
  it('GET refuses them before reading the connections', async () => {
    const service = externalServiceClient()
    mocks.createServiceClient.mockResolvedValue(service)

    const res = (await GET(new NextRequest(`http://localhost/api/w/${WORKSPACE_ID}/connectors/social`), params))!

    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ error: 'Workspace not found or access denied' })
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
    expect(mocks.disconnectAccount).not.toHaveBeenCalled()
    expect(service.update).not.toHaveBeenCalled()
  })
})
