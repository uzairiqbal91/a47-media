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

/**
 * ENG-404 U4 — the approved rulebooks the route validates a posted jurisdiction against.
 * `AE-DFSA` here stands for an APPROVED baseline; the route refuses anything not in this list.
 */
let approvedRulesets: Array<Record<string, unknown>> = [
  {
    jurisdiction: 'AE-DFSA',
    country_code: 'AE',
    regulator_code: 'DFSA',
    regulator_name: 'Dubai Financial Services Authority',
  },
]

function sessionClient() {
  return {
    from: (table: string) => {
      if (table === 'compliance_rulesets') {
        const builder: Record<string, unknown> = {}
        const chain = () => builder
        builder.select = chain
        builder.is = chain
        builder.eq = chain
        builder.order = () => ({
          ...builder,
          order: () => Promise.resolve({ data: approvedRulesets, error: null }),
        })
        return builder
      }
      return {
        update: (payload: Record<string, unknown>) => {
          langUpdate = payload
          return { eq: () => Promise.resolve({ error: null }) }
        },
      }
    },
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
  approvedRulesets = [
    {
      jurisdiction: 'AE-DFSA',
      country_code: 'AE',
      regulator_code: 'DFSA',
      regulator_name: 'Dubai Financial Services Authority',
    },
  ]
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
  it('saves content_language and, when regulated, writes the CHOSEN pair', async () => {
    // ENG-404 U4: the jurisdiction is an approved rulebook KEY, and the regulator's display name
    // comes from the matched rulebook — not from the request body, which no longer decides it.
    const res = await POST(
      req({ content_language: 'ms', regulated: true, jurisdiction: 'AE-DFSA', regulator: 'ignored' }),
      PARAMS,
    )
    expect(res.status).toBe(200)
    expect(langUpdate).toMatchObject({ content_language: 'ms' })
    expect(saveComplianceConfig).toHaveBeenCalledWith(
      expect.anything(),
      WS,
      expect.objectContaining({
        jurisdiction: 'AE-DFSA',
        regulator: 'Dubai Financial Services Authority',
        jurisdictionDisplay: {
          countryName: 'United Arab Emirates',
          regulatorName: 'Dubai Financial Services Authority',
        },
      }),
      USER,
    )
  })

  it('refuses a free-typed jurisdiction — the exact value that broke the live regulated client', async () => {
    const res = await POST(
      req({
        content_language: 'en',
        regulated: true,
        jurisdiction: 'United Arab Emirates (UAE) Mainland',
        regulator: 'SCA',
      }),
      PARAMS,
    )
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('jurisdiction_not_approved')
    expect(saveComplianceConfig).not.toHaveBeenCalled()
  })

  it('refuses a rulebook key that exists but is not approved', async () => {
    // The dropdown would not have offered it; a stale page or a direct caller still might post it.
    approvedRulesets = []
    const res = await POST(
      req({ content_language: 'en', regulated: true, jurisdiction: 'AE-DFSA' }),
      PARAMS,
    )
    expect(res.status).toBe(400)
    expect(saveComplianceConfig).not.toHaveBeenCalled()
  })

  it('flags needsApprovers when it marks a client regulated with NO approvers (ENG-288)', async () => {
    // This step is how Daman Markets became regulated with zero approvers on 2026-08-04: it preserves
    // `existing.approvers` (`[]` for a new client) and, unlike the compliance-config route, cannot
    // refuse the combination — approvers are appointed on another page. So it must SAY so. 19 articles
    // were generated over the following 5 days, correctly and invisibly unpublishable.
    const res = await POST(req({ content_language: 'en', regulated: true, jurisdiction: 'AE-DFSA' }), PARAMS)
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

  // ─── ENG-404 U2 — the language MENU, the main language, and the website ───

  it('writes the menu with English pinned, even when the caller omits it (R2)', async () => {
    const res = await POST(
      req({ content_language: 'ms', content_languages: ['ms'], regulated: false }),
      PARAMS,
    )
    expect(res.status).toBe(200)
    expect(langUpdate).toMatchObject({ content_language: 'ms', content_languages: ['en', 'ms'] })
    expect(await res.json()).toMatchObject({ content_languages: ['en', 'ms'] })
  })

  it('rejects a main language outside the menu server-side (R4)', async () => {
    const res = await POST(
      req({ content_language: 'ar', content_languages: ['en', 'ms'], regulated: false }),
      PARAMS,
    )
    expect(res.status).toBe(400)
    expect((await res.json()).detail).toMatch(/must be one of the selected languages/)
    expect(langUpdate).toBeNull()
  })

  it('rejects a language that is not on the offered list', async () => {
    const res = await POST(
      req({ content_language: 'en', content_languages: ['en', 'kl'], regulated: false }),
      PARAMS,
    )
    expect(res.status).toBe(400)
    expect((await res.json()).detail).toMatch(/Unknown language "kl"/)
  })

  it('clearing the main language clears the menu too — back to the directive-free state (R4)', async () => {
    const res = await POST(req({ content_language: null, regulated: false }), PARAMS)
    expect(res.status).toBe(200)
    expect(langUpdate).toMatchObject({ content_language: null, content_languages: null })
  })

  it('stores a website typed as a bare host (R16)', async () => {
    const res = await POST(
      req({ content_language: 'en', website_url: 'clientsite.com', regulated: false }),
      PARAMS,
    )
    expect(res.status).toBe(200)
    expect(langUpdate).toMatchObject({ website_url: 'https://clientsite.com/' })
  })

  it('a save that does not mention the website leaves the stored one alone', async () => {
    // The failure this pins: a language-only save silently wiping the client's website.
    const res = await POST(req({ content_language: 'en', regulated: false }), PARAMS)
    expect(res.status).toBe(200)
    expect(langUpdate).not.toHaveProperty('website_url')
  })

  it('an explicit null website clears the column', async () => {
    const res = await POST(
      req({ content_language: 'en', website_url: null, regulated: false }),
      PARAMS,
    )
    expect(res.status).toBe(200)
    expect(langUpdate).toMatchObject({ website_url: null })
  })

  it('rejects a non-fetchable website scheme before it reaches the column', async () => {
    const res = await POST(
      req({ content_language: 'en', website_url: 'javascript:alert(1)', regulated: false }),
      PARAMS,
    )
    expect(res.status).toBe(400)
    expect((await res.json()).detail).toMatch(/http:\/\/ or https:\/\//)
    expect(langUpdate).toBeNull()
  })

  it('an onboarded workspace can still edit its basics (R26) — the route has no onboarding gate', async () => {
    vi.mocked(createStaffWorkspaceSession).mockResolvedValue({
      ok: true,
      workspace: { id: WS, name: 'c', onboarding_status: 'onboarded' } as never,
      client: sessionClient() as never,
      workspaceId: WS,
    })
    const res = await POST(
      req({ content_language: 'en', content_languages: ['en'], regulated: false }),
      PARAMS,
    )
    expect(res.status).toBe(200)
    expect(langUpdate).toMatchObject({ content_language: 'en', content_languages: ['en'] })
  })

  it('a non-staff caller is refused', async () => {
    vi.mocked(createStaffWorkspaceSession).mockResolvedValue({ ok: false, reason: 'not_staff' })
    const res = await POST(req({ content_language: 'en', regulated: false }), PARAMS)
    expect(res.status).toBe(403)
    expect(langUpdate).toBeNull()
  })
})
