/**
 * ENG-404 U4 — GET /api/w/[workspaceId]/compliance-jurisdictions (R5, R6; KTD6).
 *
 * The non-staff-403 case is required per-route by KTD6: every route this plan adds authorises the
 * same way, in the same place. A per-route auth rule is how one of six publish surfaces shipped
 * ungated.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'

vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn(), createServiceClient: vi.fn() }))
vi.mock('@/lib/workspace/staff-workspace-client', () => ({
  createStaffWorkspaceSession: vi.fn(),
  staffSessionErrorResponse: vi.fn(),
}))

import { createClient } from '@/lib/supabase/server'
import {
  createStaffWorkspaceSession,
  staffSessionErrorResponse,
} from '@/lib/workspace/staff-workspace-client'
import { GET } from '@/app/api/w/[workspaceId]/compliance-jurisdictions/route'

const WS = '11111111-1111-1111-1111-111111111111'
const USER = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
const getUser = vi.fn()

let rows: Array<Record<string, unknown>> | null = []
let queryError: { message: string } | null = null

function client() {
  return {
    from: () => {
      const builder: Record<string, unknown> = {}
      const chain = () => builder
      builder.select = chain
      builder.is = chain
      builder.eq = chain
      builder.order = () => ({
        ...builder,
        order: () => Promise.resolve({ data: rows, error: queryError }),
      })
      return builder
    },
  }
}

const PARAMS = { params: Promise.resolve({ workspaceId: WS }) }
const req = () => new NextRequest(`http://localhost/api/w/${WS}/compliance-jurisdictions`)

beforeEach(() => {
  vi.clearAllMocks()
  rows = []
  queryError = null
  getUser.mockResolvedValue({ data: { user: { id: USER } } })
  vi.mocked(createClient).mockResolvedValue({ auth: { getUser } } as never)
  vi.mocked(createStaffWorkspaceSession).mockResolvedValue({
    ok: true,
    workspace: { id: WS } as never,
    client: client() as never,
    workspaceId: WS,
  })
  vi.mocked(staffSessionErrorResponse).mockReturnValue(
    NextResponse.json({ error: 'denied' }, { status: 403 }),
  )
})

describe('GET compliance-jurisdictions', () => {
  it('returns approved pairs grouped by country', async () => {
    rows = [
      {
        jurisdiction: 'AE-DFSA',
        country_code: 'AE',
        regulator_code: 'DFSA',
        regulator_name: 'Dubai Financial Services Authority',
      },
    ]
    const res = await GET(req(), PARAMS)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      countries: [
        {
          countryCode: 'AE',
          countryName: 'United Arab Emirates',
          regulators: [
            {
              jurisdictionKey: 'AE-DFSA',
              regulatorCode: 'DFSA',
              regulatorName: 'Dubai Financial Services Authority',
            },
          ],
        },
      ],
    })
  })

  it('an empty list is a 200 — nothing approved yet is a valid state, not an error', async () => {
    rows = []
    const res = await GET(req(), PARAMS)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ countries: [] })
  })

  it('a query failure is a 500, NOT an empty list', async () => {
    // "Nothing is approved yet" is fixed by approving a rulebook; a broken lookup is not fixed by
    // anything the operator can do. They must not look the same.
    rows = null
    queryError = { message: 'boom' }
    const res = await GET(req(), PARAMS)
    expect(res.status).toBe(500)
  })

  it('a non-staff caller receives 403', async () => {
    vi.mocked(createStaffWorkspaceSession).mockResolvedValue({ ok: false, reason: 'not_staff' })
    const res = await GET(req(), PARAMS)
    expect(res.status).toBe(403)
  })

  it('an unauthenticated caller receives 401', async () => {
    getUser.mockResolvedValue({ data: { user: null } })
    const res = await GET(req(), PARAMS)
    expect(res.status).toBe(401)
  })
})
