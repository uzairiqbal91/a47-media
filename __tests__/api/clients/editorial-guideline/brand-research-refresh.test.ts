/**
 * ENG-421 U11 (R17) — the Refresh is ONE action with an order that cannot be swapped.
 *
 * Two properties, and the first is the one that would fail silently:
 *
 *  1. THE REBUILD RUNS FIRST. A regeneration carries forward only CONFIRMED research (KTD5), so
 *     research-then-rebuild would destroy the findings the run just paid for — and it would report
 *     success while doing it, because both legs succeeded. An order assertion is the only way to
 *     catch that; no output of a correct run differs from the output of a wrong one until the
 *     operator notices their competitor list emptied itself a week later.
 *
 *  2. A COMPLETED-BUT-CHANGED-NOTHING RUN RECORDS WHY. Without it, "there is nothing new out
 *     there" and "this has been broken for a month" are the same row.
 *
 * Unlike the sibling route test, this one RUNS the `after()` callback: the ordering lives there.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

const afterCallbacks: Array<() => Promise<void>> = []

vi.mock('next/server', async () => {
  const actual = await vi.importActual<typeof import('next/server')>('next/server')
  return {
    ...actual,
    after: (cb: () => Promise<void>) => {
      afterCallbacks.push(cb)
    },
  }
})
vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn(), createServiceClient: vi.fn() }))
vi.mock('@/lib/workspace/staff-workspace-client', async () => {
  const actual = await vi.importActual<typeof import('@/lib/workspace/staff-workspace-client')>(
    '@/lib/workspace/staff-workspace-client',
  )
  return { ...actual, createStaffWorkspaceSession: vi.fn() }
})
vi.mock('@/lib/clients/editorial-guideline-persistence', () => ({
  getCurrentGuidelineVersion: vi.fn(),
}))
vi.mock('@/lib/clients/guideline-regeneration', () => ({
  regenerateEditorialGuideline: vi.fn(),
}))
vi.mock('@/lib/clients/brand-research-engine', () => ({
  runBrandDeepResearch: vi.fn(),
  BRAND_RESEARCH_COST_CAP_USD: 0.5,
}))
vi.mock('@/lib/clients/company-facts-merge', () => ({
  researchAndMergeCompanyFacts: vi.fn(async () => ({ status: 'merged', costUsd: 0.01 })),
}))
vi.mock('@/lib/clients/guideline-research', () => ({
  mergeDeepResearchIntoGuideline: vi.fn(() => ({ payload: { sections: {} }, wroteFields: [] })),
}))
vi.mock('@/lib/lens/approved-lens', () => ({
  findWorkspaceMasterLensId: vi.fn(async () => ({ ok: true, lensId: 'lens-1' })),
  resolveApprovedLensVersion: vi.fn(async () => ({
    outcome: 'definitive',
    version: { id: 'lv-1', lens_type: 'master', json_payload: { master_lens_md: '# Lens' } },
  })),
}))
vi.mock('@/lib/clients/lens-persistence', () => ({
  getMasterLensMarkdown: vi.fn(() => '# Lens'),
}))
vi.mock('@/lib/api/advisory-lock', () => ({
  hashLockKey: () => 1,
  withAdvisoryLock: vi.fn(async (_c: unknown, _k: unknown, work: () => Promise<unknown>) => ({
    acquired: true,
    result: await work(),
  })),
}))

import { createClient } from '@/lib/supabase/server'
import { createStaffWorkspaceSession } from '@/lib/workspace/staff-workspace-client'
import { getCurrentGuidelineVersion } from '@/lib/clients/editorial-guideline-persistence'
import { regenerateEditorialGuideline } from '@/lib/clients/guideline-regeneration'
import { runBrandDeepResearch } from '@/lib/clients/brand-research-engine'
import { POST } from '@/app/api/clients/[workspaceId]/brand-research/route'

const STAFF = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const WS = '11111111-1111-4111-8111-111111111111'
const getUser = vi.fn()
const PARAMS = { params: Promise.resolve({ workspaceId: WS }) }

/** Every terminal update to the run row, in order. The decline record is read from the last one. */
let runUpdates: Array<Record<string, unknown>> = []

function makeClient() {
  return {
    from: (table: string) => {
      if (table === 'brand_research_runs') {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                gte: () => ({
                  limit: () => ({ maybeSingle: async () => ({ data: null, error: null }) }),
                }),
              }),
            }),
          }),
          insert: () => ({
            select: () => ({ single: async () => ({ data: { id: 'run-1' }, error: null }) }),
          }),
          update: (patch: Record<string, unknown>) => {
            runUpdates.push(patch)
            return { eq: async () => ({ error: null }) }
          },
        }
      }
      if (table === 'editorial_guideline_versions') {
        // The merge's CAS. Returns one row so a real write reads as a success rather than as the
        // concurrent-edit miss.
        return {
          update: () => ({
            eq: () => ({
              eq: () => ({
                eq: () => ({ select: async () => ({ data: [{ id: 'gv-1' }], error: null }) }),
              }),
            }),
          }),
        }
      }
      // `client_workspaces` — the rebuild leg's metadata read.
      const b: Record<string, unknown> = {}
      b.select = () => b
      b.eq = () => b
      b.is = () => b
      b.maybeSingle = async () => ({
        data: {
          name: 'Test Client',
          am_user_id: STAFF,
          editorial_owner_name: null,
          interview_date: null,
          primary_beats: [],
        },
        error: null,
      })
      return b
    },
  }
}

async function runRefresh() {
  afterCallbacks.length = 0
  const res = await POST(
    new NextRequest('http://localhost/api/clients/x/brand-research', { method: 'POST' }),
    PARAMS,
  )
  for (const cb of afterCallbacks) await cb()
  return res
}

beforeEach(() => {
  vi.clearAllMocks()
  runUpdates = []
  getUser.mockResolvedValue({ data: { user: { id: STAFF } } })
  vi.mocked(createClient).mockImplementation(async () => ({ auth: { getUser } }) as never)
  vi.mocked(createStaffWorkspaceSession).mockResolvedValue({
    ok: true,
    workspaceId: WS,
    client: makeClient() as never,
    workspace: { id: WS, name: 'Test Client', website_url: null } as never,
  } as never)
  vi.mocked(getCurrentGuidelineVersion).mockResolvedValue({
    id: 'gv-1',
    version: 3,
    is_approved: false,
    json_payload: { sections: {} },
  } as never)
  vi.mocked(regenerateEditorialGuideline).mockResolvedValue({
    status: 'ok',
    guidelineId: 'g-1',
    versionId: 'gv-2',
    versionNumber: 4,
    payload: { sections: {} },
    carriedFields: [],
  } as never)
  vi.mocked(runBrandDeepResearch).mockResolvedValue({
    findings: { competitors: ['Bernama'], competitorPatterns: [] },
    sources: [{ url: 'https://ex.com/a', title: 'A' }],
    costUsd: 0.07,
    searchesRun: 2,
    capped: false,
  })
})

describe('the Refresh rebuilds from the lens BEFORE it researches (R17 / KTD5)', () => {
  it('calls the regeneration first', async () => {
    const order: string[] = []
    vi.mocked(regenerateEditorialGuideline).mockImplementation(async () => {
      order.push('rebuild')
      return { status: 'ok', guidelineId: 'g', versionId: 'v', versionNumber: 4, payload: { sections: {} }, carriedFields: [] } as never
    })
    vi.mocked(runBrandDeepResearch).mockImplementation(async () => {
      order.push('research')
      return {
        findings: { competitors: [], competitorPatterns: [] },
        sources: [],
        costUsd: 0,
        searchesRun: 0,
        capped: false,
      }
    })

    await runRefresh()

    expect(order).toEqual(['rebuild', 'research'])
  })

  it('rebuilds through the SHARED regenerator, so a Refresh and a save cannot disagree', async () => {
    await runRefresh()

    expect(vi.mocked(regenerateEditorialGuideline).mock.calls[0][1]).toMatchObject({
      workspaceId: WS,
      carryConfirmedResearch: true,
      trigger: 'operator',
    })
  })

  it('still researches when the rebuild leg could not run — the run is not lost', async () => {
    // Last week's rulebook plus this week's research is a worse outcome than both and a better one
    // than nothing. The failure is logged, not swallowed into a success claim about the rebuild.
    vi.mocked(regenerateEditorialGuideline).mockResolvedValue({
      status: 'ai_error',
      message: 'upstream 503',
    } as never)

    await runRefresh()

    expect(runBrandDeepResearch).toHaveBeenCalledTimes(1)
  })
})

describe('a run that changed nothing says WHY (R17)', () => {
  it('records no_new_findings when the sweep came back empty', async () => {
    vi.mocked(runBrandDeepResearch).mockResolvedValue({
      findings: { competitors: [], competitorPatterns: [] },
      sources: [{ url: 'https://ex.com/a', title: 'A' }],
      costUsd: 0.07,
      searchesRun: 2,
      capped: false,
    })

    await runRefresh()

    const terminal = runUpdates.at(-1)!
    expect(terminal.status).toBe('completed')
    expect(terminal.decline_reason).toBe('no_new_findings')
  })

  it('records already_confirmed when findings existed but every field was human-confirmed', async () => {
    // The steady state after one review. Without the reason it reads as a dead button forever.
    await runRefresh()

    const terminal = runUpdates.at(-1)!
    expect(terminal.status).toBe('completed')
    expect(terminal.decline_reason).toBe('already_confirmed')
  })

  it('records cost_capped when the cap stopped the sweep short', async () => {
    vi.mocked(runBrandDeepResearch).mockResolvedValue({
      findings: { competitors: [], competitorPatterns: [] },
      sources: [],
      costUsd: 0.5,
      searchesRun: 1,
      capped: true,
    })

    await runRefresh()

    expect(runUpdates.at(-1)!.decline_reason).toBe('cost_capped')
  })

  it('leaves the decline reason NULL on a run that wrote something', async () => {
    const { mergeDeepResearchIntoGuideline } = await import('@/lib/clients/guideline-research')
    vi.mocked(mergeDeepResearchIntoGuideline).mockReturnValue({
      payload: { sections: {} } as never,
      wroteFields: ['section_17.competitors'],
    })

    await runRefresh()

    const terminal = runUpdates.at(-1)!
    expect(terminal.status).toBe('completed')
    expect(terminal.decline_reason).toBeNull()
  })

  it('never sets a decline reason on a FAILED run — an outage is not an idle tile', async () => {
    // The merge has nowhere to write: the rebuild leg is mocked to succeed but no guideline row is
    // readable, so the sweep completes and the merge reports `no_guideline` — a failure.
    //
    // (The POST no longer reads the guideline as a precondition: ENG-421 U11 keys it on a promoted
    // LENS, because leg 1 of the Refresh is what BUILDS the guideline.)
    vi.mocked(getCurrentGuidelineVersion).mockResolvedValue(null as never)

    await runRefresh()

    const terminal = runUpdates.at(-1)!
    expect(terminal.status).toBe('failed')
    expect(terminal.decline_reason).toBeNull()
  })
})
