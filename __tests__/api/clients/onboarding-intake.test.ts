/**
 * ENG-421 U5 (R1, R2, R28) — the intake route.
 *
 * The screen already refuses these submissions. This route refuses them AGAIN, and that is not
 * belt-and-braces: an approver can be revoked between page load and submit, and R28 exists
 * precisely because the silent form of that gap produced 19 unpublishable articles for a live
 * regulated client. A gate that only exists in a React component is a gate a stale tab walks past.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn(), createServiceClient: vi.fn() }))
vi.mock('@/lib/workspace/staff-workspace-client', async () => {
  const actual = await vi.importActual<typeof import('@/lib/workspace/staff-workspace-client')>(
    '@/lib/workspace/staff-workspace-client',
  )
  return { ...actual, createStaffWorkspaceSession: vi.fn() }
})
vi.mock('@/lib/clients/compliance-config', async () => {
  const actual = await vi.importActual<typeof import('@/lib/clients/compliance-config')>(
    '@/lib/clients/compliance-config',
  )
  return { ...actual, loadComplianceConfig: vi.fn(), saveComplianceConfig: vi.fn() }
})
vi.mock('@/lib/compliance/jurisdiction-pairs', async () => {
  const actual = await vi.importActual<typeof import('@/lib/compliance/jurisdiction-pairs')>(
    '@/lib/compliance/jurisdiction-pairs',
  )
  return {
    ...actual,
    resolveSelectableJurisdiction: vi.fn(async () => ({
      jurisdictionKey: 'AE-DFSA',
      countryName: 'United Arab Emirates',
      regulatorName: 'DFSA',
    })),
  }
})
vi.mock('@/lib/clients/enqueue-onboarding-chain', () => ({
  enqueueOnboardingChain: vi.fn(async () => ({ started: true })),
}))

import { createClient } from '@/lib/supabase/server'
import { createStaffWorkspaceSession } from '@/lib/workspace/staff-workspace-client'
import { loadComplianceConfig, saveComplianceConfig } from '@/lib/clients/compliance-config'
import { enqueueOnboardingChain } from '@/lib/clients/enqueue-onboarding-chain'
import { POST } from '@/app/api/clients/[workspaceId]/onboarding/intake/route'
import { MIN_SAMPLE_CHARS } from '@/lib/clients/onboarding-intake'

const STAFF = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const WS = '11111111-1111-4111-8111-111111111111'
const LONG = 'a'.repeat(MIN_SAMPLE_CHARS + 10)
const getUser = vi.fn()
const PARAMS = { params: Promise.resolve({ workspaceId: WS }) }

let workspaceUpdates: Array<Record<string, unknown>> = []

function makeClient() {
  return {
    from: () => {
      const b: Record<string, unknown> = {}
      b.select = () => b
      b.eq = () => b
      b.is = () => b
      b.update = (patch: Record<string, unknown>) => {
        workspaceUpdates.push(patch)
        return { eq: async () => ({ error: null }) }
      }
      b.maybeSingle = async () => ({ data: null, error: null })
      return b
    },
  }
}

function req(body: unknown) {
  return new NextRequest('http://localhost/api/clients/x/onboarding/intake', {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

const VALID = {
  content_language: 'en',
  content_languages: ['en'],
  website_url: 'clientwebsite.com',
  instagram_handle: '@client',
  regulated: false,
  samples: [LONG, LONG, LONG],
}

beforeEach(() => {
  vi.clearAllMocks()
  workspaceUpdates = []
  getUser.mockResolvedValue({ data: { user: { id: STAFF } } })
  vi.mocked(createClient).mockImplementation(async () => ({ auth: { getUser } }) as never)
  vi.mocked(createStaffWorkspaceSession).mockResolvedValue({
    ok: true,
    workspaceId: WS,
    client: makeClient() as never,
    workspace: { id: WS, name: 'Test Client' } as never,
  } as never)
  vi.mocked(loadComplianceConfig).mockResolvedValue({
    jurisdiction: null,
    regulator: null,
    dataResidencyRegion: null,
    brandPackReady: false,
    approvers: [],
  })
  vi.mocked(saveComplianceConfig).mockResolvedValue({} as never)
  vi.mocked(enqueueOnboardingChain).mockResolvedValue({ started: true })
})

describe('a complete intake', () => {
  it('saves the samples and starts the chain', async () => {
    const res = await POST(req(VALID), PARAMS)

    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toMatchObject({ ok: true, chain_started: true })
    expect(workspaceUpdates[0]).toMatchObject({ sample_inputs: [LONG, LONG, LONG] })
    expect(enqueueOnboardingChain).toHaveBeenCalledWith({
      workspaceId: WS,
      actorUserId: STAFF,
      stage: 'sample_lens',
    })
  })

  it('stores only the samples that clear the bar — a half-typed box is not a sample', async () => {
    await POST(req({ ...VALID, samples: [LONG, LONG, LONG, 'short'] }), PARAMS)

    expect(workspaceUpdates[0].sample_inputs).toEqual([LONG, LONG, LONG])
  })

  it('normalises the Instagram handle it echoes back', async () => {
    const res = await POST(req({ ...VALID, instagram_handle: 'instagram.com/client' }), PARAMS)

    await expect(res.json()).resolves.toMatchObject({ instagram_handle: 'client' })
  })

  it('accepts a client with no website and no Instagram', async () => {
    // R2: those rows render terminal `not applicable` on the board. A client without a public site
    // still has to reach the receipt.
    const res = await POST(
      req({ ...VALID, website_url: null, instagram_handle: null }),
      PARAMS,
    )

    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toMatchObject({ instagram_handle: null })
  })
})

describe('the refusals', () => {
  it('AE1: refuses two samples and names what is missing', async () => {
    const res = await POST(req({ ...VALID, samples: [LONG, LONG] }), PARAMS)

    expect(res.status).toBe(400)
    const body = (await res.json()) as { error: string; blockers: Array<{ code: string; message: string }> }
    expect(body.error).toBe('intake_blocked')
    expect(body.blockers[0].code).toBe('not_enough_samples')
    expect(body.blockers[0].message).toContain('You have 2 so far')
    expect(workspaceUpdates).toHaveLength(0)
    expect(enqueueOnboardingChain).not.toHaveBeenCalled()
  })

  it('R28: refuses a regulated client with no approver', async () => {
    const res = await POST(req({ ...VALID, regulated: true, jurisdiction: 'AE-DFSA' }), PARAMS)

    expect(res.status).toBe(400)
    const body = (await res.json()) as { blockers: Array<{ code: string }> }
    expect(body.blockers.map((b) => b.code)).toContain('regulated_without_approver')
    expect(saveComplianceConfig).not.toHaveBeenCalled()
    expect(enqueueOnboardingChain).not.toHaveBeenCalled()
  })

  it('R28: accepts the same regulated client once an approver exists', async () => {
    vi.mocked(loadComplianceConfig).mockResolvedValue({
      jurisdiction: null,
      regulator: null,
      dataResidencyRegion: null,
      brandPackReady: false,
      approvers: [{ approverId: 'p-1', role: 'compliance_officer' }],
    })

    const res = await POST(req({ ...VALID, regulated: true, jurisdiction: 'AE-DFSA' }), PARAMS)

    expect(res.status).toBe(200)
    expect(saveComplianceConfig).toHaveBeenCalledTimes(1)
  })

  it('reports EVERY blocker, not just the first', async () => {
    // An operator who fixes the sample count only to be told about the approver has done the work
    // twice, and the second refusal reads as the form moving the goalposts.
    const res = await POST(
      req({ ...VALID, samples: [LONG], regulated: true, jurisdiction: 'AE-DFSA' }),
      PARAMS,
    )

    const body = (await res.json()) as { blockers: Array<{ code: string }> }
    expect(body.blockers.map((b) => b.code).sort()).toEqual([
      'not_enough_samples',
      'regulated_without_approver',
    ])
  })

  it('refuses a website value that is not a URL', async () => {
    const res = await POST(req({ ...VALID, website_url: 'not a url at all' }), PARAMS)

    expect(res.status).toBe(400)
    expect(workspaceUpdates).toHaveLength(0)
  })

  it('401s an anonymous caller before any read', async () => {
    getUser.mockResolvedValue({ data: { user: null } })

    const res = await POST(req(VALID), PARAMS)

    expect(res.status).toBe(401)
    expect(createStaffWorkspaceSession).not.toHaveBeenCalled()
  })
})
