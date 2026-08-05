/**
 * O4/DoD #3 — approving the guideline flips the workspace onboarding → onboarded.
 *
 * The approve route, on a successful (or idempotent) approval, unlocks the workspace by flipping
 * `onboarding_status` to 'onboarded' and stamping the signed-in approver — but ONLY for a workspace
 * still 'onboarding' (a grandfathered client keeps its original timestamp; the predicate matches 0
 * rows). This isolates the route's flip by mocking `approveCurrentVersion`.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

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
vi.mock('@/lib/clients/editorial-guideline-approve', () => ({
  approveCurrentVersion: vi.fn(),
}))

import { createClient } from '@/lib/supabase/server'
import { createStaffWorkspaceSession } from '@/lib/workspace/staff-workspace-client'
import { approveCurrentVersion } from '@/lib/clients/editorial-guideline-approve'
import { POST } from '@/app/api/clients/[workspaceId]/editorial-guideline/[guidelineId]/approve/route'

const STAFF = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
const WS = '11111111-1111-1111-1111-111111111111'
const GUIDELINE_ID = '33333333-3333-3333-3333-333333333333'
const VERSION_ID = '44444444-4444-4444-4444-444444444444'

const getUser = vi.fn()

/** Captures the client_workspaces update payload + the CAS predicate eqs. */
function makeSessionClient(capture: {
  update?: Record<string, unknown>
  eqs?: Array<[string, unknown]>
}) {
  capture.eqs = []
  const from = vi.fn().mockImplementation((table: string) => {
    if (table === 'editorial_guidelines') {
      return {
        select: () => ({
          eq: () => ({ maybeSingle: () => Promise.resolve({ data: { client_workspace_id: WS }, error: null }) }),
        }),
      }
    }
    if (table === 'editorial_guideline_versions') {
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: () =>
              Promise.resolve({ data: { id: VERSION_ID, editorial_guideline_id: GUIDELINE_ID }, error: null }),
          }),
        }),
      }
    }
    if (table === 'publishers') {
      return {
        select: () => ({
          eq: () => ({ maybeSingle: () => Promise.resolve({ data: { name: 'Andre', display_name: 'Andre' }, error: null }) }),
        }),
      }
    }
    if (table === 'client_workspaces') {
      return {
        update: (payload: Record<string, unknown>) => {
          capture.update = payload
          const eq1 = (col: string, val: unknown) => {
            capture.eqs!.push([col, val])
            return {
              eq: (col2: string, val2: unknown) => {
                capture.eqs!.push([col2, val2])
                return Promise.resolve({ error: null })
              },
            }
          }
          return { eq: eq1 }
        },
      }
    }
    throw new Error(`unexpected from(${table})`)
  })
  return { from }
}

function req(): NextRequest {
  return new NextRequest(
    `http://localhost/api/clients/${WS}/editorial-guideline/${GUIDELINE_ID}/approve`,
    {
      method: 'POST',
      body: JSON.stringify({ expected_version: 1, version_id: VERSION_ID }),
      headers: { 'content-type': 'application/json' },
    },
  )
}
const PARAMS = { params: Promise.resolve({ workspaceId: WS, guidelineId: GUIDELINE_ID }) }

beforeEach(() => {
  vi.clearAllMocks()
  getUser.mockResolvedValue({ data: { user: { id: STAFF } } })
  vi.mocked(createClient).mockImplementation(async () => ({ auth: { getUser } }) as never)
})

/**
 * INVERTED BY U9a (R3, R15, AE4), not deleted.
 *
 * This file used to assert that approving the guideline flips `onboarding_status → onboarded`. That
 * was the gate; it is not any more — promoting the Master Lens is (`markMasterDefinitive`). Deleting
 * the file would have left nothing watching the seam, and the seam is an authorization boundary
 * roughly twenty call sites consume. So each assertion is turned around: the same routes, the same
 * mocks, and the flip must NOT happen.
 *
 * `capture.update` records every `client_workspaces` update the route makes. Asserting it is
 * undefined is the whole point — a future re-introduction of the flip, by any path, turns this red.
 */
describe('approve route no longer unlocks the workspace (U9a · R3, AE4)', () => {
  it('a successful approval does NOT touch client_workspaces', async () => {
    const capture: { update?: Record<string, unknown>; eqs?: Array<[string, unknown]> } = {}
    vi.mocked(createStaffWorkspaceSession).mockResolvedValue({
      ok: true,
      workspace: { id: WS } as never,
      client: makeSessionClient(capture) as never,
      workspaceId: WS,
    })
    vi.mocked(approveCurrentVersion).mockResolvedValue({
      status: 'ok',
      version: {
        id: VERSION_ID,
        version: 2,
        version_number: 1,
        approved_at: '2026-07-16T00:00:00Z',
        approved_by_name: 'Andre',
        version_at_approval: 2,
        rendered_markdown: '# md',
        json_payload: {},
      },
    } as never)

    const res = await POST(req(), PARAMS)
    expect(res.status).toBe(200)

    // AE4: the guideline's own consumers still run (status 200 above, approveCurrentVersion called),
    // and the workspace lifecycle column is untouched.
    expect(capture.update).toBeUndefined()
    expect(capture.eqs ?? []).toEqual([])
  })

  it('the idempotent already_approved path does not flip either', async () => {
    const capture: { update?: Record<string, unknown>; eqs?: Array<[string, unknown]> } = {}
    // already_approved re-reads the version row via from('editorial_guideline_versions'); reuse the
    // same mock, which returns a row shape the route can read.
    const client = makeSessionClient(capture)
    // Widen the versions mock to also satisfy the already_approved re-read (select('*')).
    const origFrom = client.from
    client.from = vi.fn().mockImplementation((table: string) => {
      if (table === 'editorial_guideline_versions') {
        return {
          select: (cols?: string) => ({
            eq: () => ({
              maybeSingle: () =>
                Promise.resolve({
                  data:
                    cols === '*'
                      ? {
                          id: VERSION_ID,
                          version: 2,
                          version_number: 1,
                          approved_at: '2026-07-16T00:00:00Z',
                          approved_by_name: 'Andre',
                          version_at_approval: 2,
                          rendered_markdown: '# md',
                          json_payload: {},
                        }
                      : { id: VERSION_ID, editorial_guideline_id: GUIDELINE_ID },
                  error: null,
                }),
            }),
          }),
        }
      }
      return origFrom(table)
    }) as never

    vi.mocked(createStaffWorkspaceSession).mockResolvedValue({
      ok: true,
      workspace: { id: WS } as never,
      client: client as never,
      workspaceId: WS,
    })
    vi.mocked(approveCurrentVersion).mockResolvedValue({ status: 'already_approved' } as never)

    const res = await POST(req(), PARAMS)
    expect(res.status).toBe(200)
    expect(capture.update).toBeUndefined()
    expect(capture.eqs ?? []).toEqual([])
  })
})
