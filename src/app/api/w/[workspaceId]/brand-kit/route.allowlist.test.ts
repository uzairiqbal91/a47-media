/**
 * ENG-930 — an external user may read the brand kit only on a workspace they are allowlisted for.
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
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: mocks.createClient,
  createServiceClient: mocks.createServiceClient,
}))
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: mocks.createServiceClient }))

import { GET } from './route'

const workspaceRow = {
  id: WORKSPACE_ID, workspace_kind: 'standard', name: 'Client', slug: 'client', created_by: OWNER_ID,
  lens_id: null, brand_kit_id: 'kit-1', agent_config: null, archived_at: null,
  onboarding_status: 'onboarded', content_language: null, content_languages: null,
}

function externalServiceClient(allowlistedHere: boolean) {
  const readBrandKit = vi.fn(async () => ({ data: { id: 'kit-1', colors: null, templates: null }, error: null }))
  const from = vi.fn((table: string) => {
    if (table === 'external_workspace_allowlist_block') {
      return {
        select: () => ({
          eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }),
        }),
      }
    }
    if (table === 'client_workspaces') {
      return {
        select: () => ({
          eq: () => ({
            is: () => ({ single: async () => ({ data: workspaceRow, error: null }) }),
            single: async () => ({ data: { brand_kit_id: 'kit-1' }, error: null }),
          }),
        }),
      }
    }
    return { select: () => ({ eq: () => ({ single: readBrandKit }) }) }
  })
  const rpc = vi.fn(async (fn: string) => {
    if (fn === 'is_staff') return { data: false, error: null }
    if (fn === 'is_workspace_allowlisted') return { data: allowlistedHere, error: null }
    if (fn === 'get_allowlisted_workspaces') {
      return { data: [{ workspace_id: allowlistedHere ? WORKSPACE_ID : OTHER_WORKSPACE_ID }], error: null }
    }
    return { data: null, error: null }
  })
  const getUserById = vi.fn(async () => ({ data: { user: { email: 'client@example.com', email_confirmed_at: '2026-09-01T00:00:00Z' } }, error: null }))
  return { from, rpc, auth: { admin: { getUserById } }, readBrandKit }
}

const params = { params: Promise.resolve({ workspaceId: WORKSPACE_ID }) }
const request = () => new NextRequest(`http://localhost/api/w/${WORKSPACE_ID}/brand-kit`)

beforeEach(() => {
  vi.clearAllMocks()
  mocks.createClient.mockResolvedValue({
    auth: { getUser: async () => ({ data: { user: { id: EXTERNAL_ID } } }) },
  })
})

describe('workspace brand kit GET — external user', () => {
  it('refuses GET on another client’s brand kit', async () => {
    const service = externalServiceClient(false)
    mocks.createServiceClient.mockResolvedValue(service)

    const res = await GET(request(), params)

    expect(res.status).toBe(403)
    expect(service.readBrandKit).not.toHaveBeenCalled()
  })

  it('returns the brand kit of a workspace they are allowlisted for', async () => {
    const service = externalServiceClient(true)
    mocks.createServiceClient.mockResolvedValue(service)

    const res = await GET(request(), params)

    expect(res.status).toBe(200)
    expect((await res.json()).brandKit.id).toBe('kit-1')
    expect(service.readBrandKit).toHaveBeenCalledTimes(1)
  })
})
