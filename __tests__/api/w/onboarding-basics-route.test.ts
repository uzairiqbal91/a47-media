/**
 * O4 onboarding-basics route + regression (code-review fix): turning `regulated` OFF must actually
 * clear the compliance config, not silently no-op (which left the compliance publish gate active).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn(), createServiceClient: vi.fn() }))
vi.mock('@/lib/workspace/staff-workspace-client', async () => {
  const actual = await vi.importActual<
    typeof import('@/lib/workspace/staff-workspace-client')
  >('@/lib/workspace/staff-workspace-client')
  return { ...actual, createStaffWorkspaceSession: vi.fn() }
})
vi.mock('@/lib/clients/compliance-config', () => ({
  loadComplianceConfig: vi.fn(),
  saveComplianceConfig: vi.fn(),
  ComplianceConfigError: class extends Error {},
}))

import { createClient } from '@/lib/supabase/server'
import { createStaffWorkspaceSession } from '@/lib/workspace/staff-workspace-client'
import { loadComplianceConfig, saveComplianceConfig } from '@/lib/clients/compliance-config'
import { POST } from '@/app/api/w/[workspaceId]/onboarding-basics/route'

const WS = '11111111-1111-1111-1111-111111111111'
const USER = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
const getUser = vi.fn()

// Captures the content_language written to client_workspaces.
let langUpdate: Record<string, unknown> | null = null

function sessionClient() {
  return {
    from: (_t: string) => ({
      update: (payload: Record<string, unknown>) => {
        langUpdate = payload
        return { eq: () => Promise.resolve({ error: null }) }
      },
    }),
  }
}

function req(body: unknown) {
  return new NextRequest(`http://localhost/api/w/${WS}/onboarding-basics`, {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'content-type': 'application/json' },
  })
}
const PARAMS = { params: Promise.resolve({ workspaceId: WS }) }

beforeEach(() => {
  vi.clearAllMocks()
  langUpdate = null
  getUser.mockResolvedValue({ data: { user: { id: USER } } })
  vi.mocked(createClient).mockResolvedValue({ auth: { getUser } } as never)
  vi.mocked(createStaffWorkspaceSession).mockResolvedValue({
    ok: true,
    workspace: { id: WS, name: 'c' } as never,
    client: sessionClient() as never,
    workspaceId: WS,
  })
  vi.mocked(loadComplianceConfig).mockResolvedValue({
    jurisdiction: null,
    regulator: null,
    dataResidencyRegion: null,
    brandPackReady: false,
    approvers: [],
  })
  vi.mocked(saveComplianceConfig).mockResolvedValue({} as never)
})

describe('POST /api/w/[workspaceId]/onboarding-basics', () => {
  it('saves content_language and, when regulated, writes jurisdiction + regulator', async () => {
    const res = await POST(req({ content_language: 'ms', regulated: true, jurisdiction: 'UAE', regulator: 'DFSA' }), PARAMS)
    expect(res.status).toBe(200)
    expect(langUpdate).toMatchObject({ content_language: 'ms' })
    expect(saveComplianceConfig).toHaveBeenCalledWith(
      expect.anything(),
      WS,
      expect.objectContaining({ jurisdiction: 'UAE', regulator: 'DFSA' }),
      USER,
    )
  })

  it('flags needsApprovers when it marks a client regulated with NO approvers (ENG-288)', async () => {
    // This step is how Daman Markets became regulated with zero approvers on 2026-08-04: it preserves
    // `existing.approvers` (`[]` for a new client) and, unlike the compliance-config route, cannot
    // refuse the combination — approvers are appointed on another page. So it must SAY so. 19 articles
    // were generated over the following 5 days, correctly and invisibly unpublishable.
    const res = await POST(req({ content_language: 'en', regulated: true, jurisdiction: 'UAE', regulator: 'CMA' }), PARAMS)
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ ok: true, regulated: true, needsApprovers: true })
  })

  it('regulated=true without jurisdiction+regulator → 400', async () => {
    const res = await POST(req({ regulated: true }), PARAMS)
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('regulated_requires_jurisdiction')
  })

  it('regulated=false CLEARS an existing config (nulls jurisdiction + regulator)', async () => {
    // An existing regulated config…
    vi.mocked(loadComplianceConfig).mockResolvedValue({
      jurisdiction: 'UAE',
      regulator: 'DFSA',
      dataResidencyRegion: 'me-central-1',
      brandPackReady: true,
      approvers: [],
    })
    const res = await POST(req({ content_language: null, regulated: false }), PARAMS)
    expect(res.status).toBe(200)
    // …is cleared: saveComplianceConfig called with null jurisdiction + regulator, other fields kept.
    expect(saveComplianceConfig).toHaveBeenCalledWith(
      expect.anything(),
      WS,
      expect.objectContaining({
        jurisdiction: null,
        regulator: null,
        dataResidencyRegion: 'me-central-1',
        brandPackReady: true,
      }),
      USER,
    )
  })

  it('regulated=false with NO existing config is a no-op (never writes compliance)', async () => {
    // loadComplianceConfig default (all null) → nothing to clear.
    const res = await POST(req({ regulated: false }), PARAMS)
    expect(res.status).toBe(200)
    expect(saveComplianceConfig).not.toHaveBeenCalled()
  })
})
