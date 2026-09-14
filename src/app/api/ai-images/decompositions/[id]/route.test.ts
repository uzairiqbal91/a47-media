import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
  createServiceClient: vi.fn(),
  resolveWorkspaceActor: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: mocks.createClient,
  createServiceClient: mocks.createServiceClient,
}))
vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({
  resolveWorkspaceActor: mocks.resolveWorkspaceActor,
  workspaceActorErrorResponse: () => new Response('{}', { status: 403 }),
}))

import { GET } from './route'

function maybeSingleQuery(data: unknown, error: unknown = null) {
  const query: Record<string, unknown> = {}
  query.select = vi.fn(() => query)
  query.eq = vi.fn(() => query)
  query.maybeSingle = vi.fn(async () => ({ data, error }))
  return query
}

const params = { params: Promise.resolve({ id: 'job-1' }) }

beforeEach(() => {
  vi.clearAllMocks()
  mocks.createClient.mockResolvedValue({
    auth: { getUser: vi.fn(async () => ({ data: { user: { id: 'user-1' } }, error: null })) },
  })
})

describe('GET layer decomposition detail', () => {
  it('returns the settled billing state needed for truthful credit messaging', async () => {
    const job = {
      id: 'job-1', publisher_id: 'user-1', workspace_id: null,
      source_kind: 'carousel_slide', source_image_generation_id: null,
      status: 'failed', prompt: null, size: 'auto', expected_asset_count: null,
      error_code: 'provider_rejected', error_message: 'Provider rejected the split',
      created_at: '2026-09-09T03:07:26Z', completed_at: '2026-09-09T03:08:00Z',
    }
    const billing = { status: 'released', credits_charged: 0 }
    const from = vi.fn((table: string) => {
      if (table === 'image_layer_decompositions') return maybeSingleQuery(job)
      if (table === 'image_layer_billing') return maybeSingleQuery(billing)
      throw new Error(`Unexpected table ${table}`)
    })
    mocks.createServiceClient.mockResolvedValue({ from })

    const response = await GET(new NextRequest('http://localhost/api/ai-images/decompositions/job-1'), params)
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body.decomposition.billing).toEqual(billing)
    expect(body.decomposition.publisher_id).toBeUndefined()
    expect(body.decomposition.workspace_id).toBeUndefined()
    expect(body.assets).toEqual([])
  })
})
