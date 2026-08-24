/**
 * ENG-404 U10 — the route that runs the company-facts research.
 *
 * ─── Why this file exists at all ───
 *
 * It did not, and that was the defect. `runCompanyFactsResearch` shipped with ZERO CALLERS: the
 * engine had tests, the confirm UI had tests, both were green, and no client could ever have a fact
 * to confirm because nothing joined them. The section read "No facts researched yet." forever.
 *
 * So the first test here is the wiring itself — not because a route's existence is interesting, but
 * because its absence was invisible to every other test in the suite.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  createStaffWorkspaceSession: vi.fn(),
  runCompanyFactsResearch: vi.fn(),
  getCurrentLiveVersion: vi.fn(),
  saveGuidelineInPlace: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({ auth: { getUser: mocks.getUser } })),
}))
vi.mock('@/lib/workspace/staff-workspace-client', () => ({
  createStaffWorkspaceSession: mocks.createStaffWorkspaceSession,
  staffSessionErrorResponse: () =>
    new Response(JSON.stringify({ error: 'forbidden' }), { status: 403 }),
}))
vi.mock('@/lib/clients/company-facts-engine', () => ({
  runCompanyFactsResearch: mocks.runCompanyFactsResearch,
}))
vi.mock('@/lib/clients/editorial-guideline-persistence', () => ({
  getCurrentLiveVersion: mocks.getCurrentLiveVersion,
}))
vi.mock('@/lib/clients/editorial-guideline-saver', () => ({
  saveGuidelineInPlace: mocks.saveGuidelineInPlace,
}))

import { POST } from '@/app/api/clients/[workspaceId]/company-facts/research/route'
import { FACT_CONFIRMED, FACT_NEEDS_VALIDATION } from '@/lib/clients/company-facts'

const WS = 'ws-1'
const params = { params: Promise.resolve({ workspaceId: WS }) }
const req = () => new NextRequest('http://localhost/x', { method: 'POST' })

const fresh = (id: string) => ({
  id,
  value: `Researched claim ${id}.`,
  sourceUrl: 'https://example.com/a',
  marker: FACT_NEEDS_VALIDATION,
})

beforeEach(() => {
  vi.clearAllMocks()
  mocks.getUser.mockResolvedValue({ data: { user: { id: 'user-1' } } })
  mocks.createStaffWorkspaceSession.mockResolvedValue({
    ok: true,
    client: {},
    workspace: { name: 'Acme Capital', website_url: 'https://acme.example' },
  })
  mocks.getCurrentLiveVersion.mockResolvedValue({
    id: 'gv-1',
    version_number: 3,
    json_payload: { sections: {} },
  })
  mocks.runCompanyFactsResearch.mockResolvedValue({
    facts: {
      'section_20.products': [fresh('p1')],
      'section_20.key_people': [],
      'section_20.history': [],
      'section_20.milestones': [],
    },
    sources: [{ url: 'https://example.com/a', title: 'About' }],
    costUsd: 0.02,
    searchesRun: 4,
    capped: false,
    droppedForNoSource: 1,
  })
  mocks.saveGuidelineInPlace.mockResolvedValue({ status: 'ok' })
})

describe('the wiring that was missing', () => {
  it('a route actually calls the research engine', () => {
    // The guard for the whole class of bug: an engine nobody calls. Asserted against the FILE so it
    // survives a refactor that keeps the import but stops invoking it — and fails loudly if the
    // route is ever deleted while the engine stays.
    const src = readFileSync(
      join(process.cwd(), 'src/app/api/clients/[workspaceId]/company-facts/research/route.ts'),
      'utf8',
    )
    expect(src).toContain('runCompanyFactsResearch')
    expect(src).toMatch(/await runCompanyFactsResearch\(/)
  })

  it('the guideline editor exposes a way to trigger it', () => {
    // The other half. A route with no button is as unreachable as an engine with no route.
    const src = readFileSync(
      join(process.cwd(), 'src/components/clients/EditorialGuidelineEditor.tsx'),
      'utf8',
    )
    expect(src).toContain('/company-facts/research')
    expect(src).toContain("section.id === 'section_20'")
  })
})

describe('POST /company-facts/research', () => {
  it('researches and reports what it found', async () => {
    const res = await POST(req(), params)
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({
      status: 'ok',
      pending_facts: 1,
      dropped_uncited: 1,
      sources_read: 1,
    })
    expect(mocks.runCompanyFactsResearch).toHaveBeenCalledWith(
      expect.objectContaining({ clientName: 'Acme Capital', websiteUrl: 'https://acme.example' }),
    )
  })

  it('everything it writes is NEEDS-VALIDATION — the route cannot confirm a fact (KD8)', async () => {
    await POST(req(), params)
    const patch = mocks.saveGuidelineInPlace.mock.calls[0][1].jsonPayloadPatch
    const fields = patch.sections.section_20.fields as Record<string, { value: unknown[]; marker: string }>
    for (const field of Object.values(fields)) {
      expect(field.marker).toBe(FACT_NEEDS_VALIDATION)
      for (const f of field.value as Array<{ marker: string }>) {
        expect(f.marker).not.toBe(FACT_CONFIRMED)
      }
    }
  })

  it('a re-run KEEPS confirmed facts and replaces only the pending ones', async () => {
    // Wiping confirmed facts would silently discard human decisions; keeping stale pending ones
    // would grow the list every run until nobody reads it.
    mocks.getCurrentLiveVersion.mockResolvedValue({
      id: 'gv-1',
      version_number: 3,
      json_payload: {
        sections: {
          section_20: {
            fields: {
              'section_20.products': {
                value: [
                  { id: 'keep', value: 'A human said yes to this.', sourceUrl: 'https://example.com/x', marker: FACT_CONFIRMED },
                  { id: 'stale', value: 'Old pending claim.', sourceUrl: 'https://example.com/y', marker: FACT_NEEDS_VALIDATION },
                ],
              },
            },
          },
        },
      },
    })

    const res = await POST(req(), params)
    expect(await res.json()).toMatchObject({ kept_confirmed: 1, pending_facts: 1 })

    const patch = mocks.saveGuidelineInPlace.mock.calls[0][1].jsonPayloadPatch
    const products = patch.sections.section_20.fields['section_20.products'].value as Array<{ id: string }>
    expect(products.map((f) => f.id)).toEqual(['keep', 'p1'])
    expect(products.map((f) => f.id)).not.toContain('stale')
  })

  it('saves as `system` — which says who is WRITING, never who vouched', async () => {
    await POST(req(), params)
    expect(mocks.saveGuidelineInPlace.mock.calls[0][1].editSource).toBe('system')
  })

  it('refuses a client with no guideline rather than inventing one', async () => {
    mocks.getCurrentLiveVersion.mockResolvedValue(null)
    const res = await POST(req(), params)
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('no_guideline')
    expect(mocks.runCompanyFactsResearch).not.toHaveBeenCalled()
  })

  it('a research failure writes nothing', async () => {
    mocks.runCompanyFactsResearch.mockRejectedValue(new Error('search provider down'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await POST(req(), params)
    expect(res.status).toBe(502)
    expect(mocks.saveGuidelineInPlace).not.toHaveBeenCalled()
  })

  it('a stale guideline version surfaces as a conflict, not a success', async () => {
    mocks.saveGuidelineInPlace.mockResolvedValue({ status: 'stale', currentVersion: 4 })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect((await POST(req(), params)).status).toBe(409)
  })

  it('401 signed out, 403 non-staff', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: null } })
    expect((await POST(req(), params)).status).toBe(401)

    mocks.getUser.mockResolvedValue({ data: { user: { id: 'user-1' } } })
    mocks.createStaffWorkspaceSession.mockResolvedValue({ ok: false, reason: 'not_staff' })
    expect((await POST(req(), params)).status).toBe(403)
    expect(mocks.runCompanyFactsResearch).not.toHaveBeenCalled()
  })
})
