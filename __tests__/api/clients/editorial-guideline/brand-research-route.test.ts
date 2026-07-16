/**
 * O5 — `POST/GET /api/clients/[workspaceId]/brand-research`.
 *
 * Covers the SYNCHRONOUS route contract: staff-gated; needs a guideline to merge into; a recent
 * running run → 409; a valid start → 202 + run id. The background sweep (`after()`) is mocked to a
 * no-op here — its behaviour is exercised by the engine/merge unit tests + the O8 live e2e.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('next/server', async () => {
  const actual = await vi.importActual<typeof import('next/server')>('next/server')
  return { ...actual, after: vi.fn() } // never run the background work in a unit test
})
vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(),
  createServiceClient: vi.fn(),
}))
vi.mock('@/lib/workspace/staff-workspace-client', async () => {
  const actual = await vi.importActual<
    typeof import('@/lib/workspace/staff-workspace-client')
  >('@/lib/workspace/staff-workspace-client')
  return { ...actual, createStaffWorkspaceSession: vi.fn() }
})
vi.mock('@/lib/clients/editorial-guideline-persistence', () => ({
  getCurrentGuidelineVersion: vi.fn(),
}))

import { createClient } from '@/lib/supabase/server'
import { createStaffWorkspaceSession } from '@/lib/workspace/staff-workspace-client'
import { getCurrentGuidelineVersion } from '@/lib/clients/editorial-guideline-persistence'
import { POST } from '@/app/api/clients/[workspaceId]/brand-research/route'

const STAFF = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
const WS = '11111111-1111-1111-1111-111111111111'
const getUser = vi.fn()

/** Client mock: inflight query returns `inflight`; insert returns a fresh run id. */
function makeClient(inflight: { id: string } | null) {
  return {
    from: (table: string) => {
      if (table !== 'brand_research_runs') throw new Error(`unexpected from(${table})`)
      return {
        select: () => ({
          eq: () => ({
            eq: () => ({
              gte: () => ({
                limit: () => ({ maybeSingle: () => Promise.resolve({ data: inflight, error: null }) }),
              }),
            }),
          }),
        }),
        insert: () => ({
          select: () => ({ single: () => Promise.resolve({ data: { id: 'run-1' }, error: null }) }),
        }),
      }
    },
  }
}

function req() {
  return new NextRequest(`http://localhost/api/clients/${WS}/brand-research`, { method: 'POST' })
}
const PARAMS = { params: Promise.resolve({ workspaceId: WS }) }

function mockSession(client: unknown) {
  vi.mocked(createStaffWorkspaceSession).mockResolvedValue({
    ok: true,
    workspace: { name: 'berita ks', primary_beats: ['politics'] } as never,
    client: client as never,
    workspaceId: WS,
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  getUser.mockResolvedValue({ data: { user: { id: STAFF } } })
  vi.mocked(createClient).mockResolvedValue({ auth: { getUser } } as never)
  vi.mocked(getCurrentGuidelineVersion).mockResolvedValue({
    id: 'v1',
    version: 1,
    json_payload: { schema_version: 1, sections: {} },
  } as never)
})

describe('POST /api/clients/[workspaceId]/brand-research', () => {
  it('401s an unauthenticated caller', async () => {
    getUser.mockResolvedValue({ data: { user: null } })
    const res = await POST(req(), PARAMS)
    expect(res.status).toBe(401)
  })

  it('400s when no guideline exists to merge into', async () => {
    vi.mocked(getCurrentGuidelineVersion).mockResolvedValue(null)
    mockSession(makeClient(null))
    const res = await POST(req(), PARAMS)
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('no_guideline')
  })

  it('409s when a research run is already in progress (concurrent guard)', async () => {
    mockSession(makeClient({ id: 'existing-run' }))
    const res = await POST(req(), PARAMS)
    expect(res.status).toBe(409)
    expect((await res.json()).error).toBe('research_in_progress')
  })

  it('202s and returns a run id on a clean start', async () => {
    mockSession(makeClient(null))
    const res = await POST(req(), PARAMS)
    expect(res.status).toBe(202)
    const body = await res.json()
    expect(body.run_id).toBe('run-1')
    expect(body.status).toBe('running')
  })
})
