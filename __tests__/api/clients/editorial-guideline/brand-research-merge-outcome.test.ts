/**
 * Regression (code review, PR #354) — the brand-research route's BACKGROUND half.
 *
 * The sibling `brand-research-route.test.ts` mocks `after()` to a no-op, so it only proves the
 * synchronous contract (auth / 409 / 202). Everything consequential — the guideline merge and the
 * run's terminal status — lives inside `after()` and was therefore untested. Two real bugs shipped
 * in that blind spot; this file runs the captured `after()` callback for real.
 *
 * 1. Research must NOT un-approve a live client's guideline. The old code set `is_approved: false`
 *    so unreviewed INFERRED content couldn't reach the agent — but `requireOnboarded` keys only on
 *    `onboarding_status`, which the merge never touches. So an onboarded client (berita ks) stayed
 *    unlocked with its agent running against NO approved guideline: the exact pre-release bug.
 *    Correct behaviour: leave the approved snapshot alone. The agent keeps the last approved text;
 *    the findings land in json_payload flagged for validation; the version bump lights the
 *    "edited since approval" indicator.
 *
 * 2. A merge that never landed must not report success. `.update()` without `.select()` returns
 *    `{ error: null }` for a 0-row match, so the CAS-miss branch was unreachable and a superseded
 *    merge still told staff "completed — review the flagged §17/§18 fields" over nothing.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

const afterMock = vi.fn()
vi.mock('next/server', async () => {
  const actual = await vi.importActual<typeof import('next/server')>('next/server')
  return { ...actual, after: (fn: () => Promise<void>) => afterMock(fn) }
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
vi.mock('@/lib/clients/editorial-guideline-markdown-renderer', () => ({
  renderGuidelineMarkdown: vi.fn(() => '# rendered'),
}))
// Returns the REAL shape: `{ payload, wroteFields }`. The route branches on `wroteFields` to
// decide whether to touch the row at all, so a mock that returns a bare payload (as this one did
// until ENG-241's review) is not a simplification — it removes the field under test.
vi.mock('@/lib/clients/guideline-research', () => ({
  mergeDeepResearchIntoGuideline: vi.fn((payload) => ({
    payload: { ...payload, merged: true },
    wroteFields: ['section_17.competitors'],
  })),
  // ENG-477 leg 4. Present and inert: this file is about the COMPETITOR merge's outcome, and an
  // export the route imports but the mock omits resolves `undefined` — which the leg's own
  // try/catch then swallows, quietly disabling the thing under test in a file that would still
  // pass. The sweep's real behaviour lives in `editorial-context-merge.test.ts`.
  mergeEditorialContextIntoGuideline: vi.fn((payload) => ({ payload, wroteFields: [] })),
}))
// ENG-477 — leg 4's engine, stubbed. Unmocked it reaches the real `searchWeb`, which is a network
// client: the searches "succeeded" with empty results and put $0.06 of phantom spend on this file's
// cost assertions. A unit test about a merge outcome must not be able to make an outbound call.
vi.mock('@/lib/clients/editorial-context-engine', () => ({
  runEditorialContextResearch: vi.fn(async () => ({
    findings: { tierOneSources: [], reviewNamedEntities: [], reviewKeywords: [] },
    sources: [],
    costUsd: 0,
    searchesRun: 0,
    capped: false,
    droppedForNoSource: 0,
  })),
}))
vi.mock('@/lib/lens/lens-parser', () => ({
  parseMarkdownToLensData: vi.fn(() => ({ topics_covered: 'AI infrastructure' })),
}))
vi.mock('@/lib/clients/brand-research-engine', () => ({
  runBrandDeepResearch: vi.fn(async () => ({
    findings: { competitors: ['Bernama'] },
    sources: [{ url: 'https://x.test', title: 'X' }],
    costUsd: 0.05,
    searchesRun: 3,
    capped: false,
  })),
}))
// Run the locked body inline — the lock itself is exercised by its own unit tests.
// ENG-421 U11 — the Refresh's precondition is a promoted LENS (leg 1 rebuilds the guideline), and
// leg 1 itself is its own unit. Both stubbed so this file stays about the MERGE outcome.
vi.mock('@/lib/lens/approved-lens', () => ({
  findWorkspaceMasterLensId: vi.fn(async () => ({ ok: true, lensId: 'lens-1' })),
  resolveApprovedLensVersion: vi.fn(async () => ({
    outcome: 'definitive',
    version: { id: 'lv-1', lens_type: 'master', json_payload: { master_lens_md: '# Lens' } },
  })),
}))
vi.mock('@/lib/clients/guideline-regeneration', () => ({
  regenerateEditorialGuideline: vi.fn(async () => ({
    status: 'ok',
    guidelineId: 'g-1',
    versionId: 'gv-2',
    versionNumber: 2,
    payload: { sections: {} },
    carriedFields: [],
  })),
}))
vi.mock('@/lib/clients/lens-persistence', () => ({
  getMasterLensMarkdown: vi.fn(() => '# Lens'),
  // Read by `readClientBeat`, which feeds leg 4's queries. Omitting it made that read throw into
  // the leg's catch — harmless here, and exactly the shape that hides a broken read in production.
  getCurrentLensVersion: vi.fn(async () => ({
    lensId: 'lens-1',
    versionId: 'lv-1',
    versionNumber: 1,
    jsonPayload: { master_lens_md: '# Lens' },
  })),
}))
vi.mock('@/lib/api/advisory-lock', () => ({
  hashLockKey: (s: string) => s,
  withAdvisoryLock: vi.fn(async (_c: unknown, _k: unknown, fn: () => Promise<unknown>) => ({
    acquired: true,
    result: await fn(),
  })),
}))

import { runEditorialContextResearch } from '@/lib/clients/editorial-context-engine'
import { createClient } from '@/lib/supabase/server'
import { createStaffWorkspaceSession } from '@/lib/workspace/staff-workspace-client'
import { getCurrentGuidelineVersion } from '@/lib/clients/editorial-guideline-persistence'
import { mergeDeepResearchIntoGuideline, mergeEditorialContextIntoGuideline } from '@/lib/clients/guideline-research'
import { POST } from '@/app/api/clients/[workspaceId]/brand-research/route'

const STAFF = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
const WS = '11111111-1111-1111-1111-111111111111'
const getUser = vi.fn()

interface Captured {
  guidelineUpdate?: Record<string, unknown>
  runUpdate?: Record<string, unknown>
  /** ENG-2209: the workspace's origin the route reads; `'error'` makes that read fail. */
  origin?: string | 'error'
}

/** @param casRows rows the guideline CAS update returns — [] simulates a concurrent-edit miss. */
function makeClient(captured: Captured, casRows: Array<{ id: string }>) {
  return {
    from: (table: string) => {
      if (table === 'brand_research_runs') {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                gte: () => ({
                  limit: () => ({ maybeSingle: () => Promise.resolve({ data: null, error: null }) }),
                }),
              }),
            }),
          }),
          insert: () => ({
            select: () => ({ single: () => Promise.resolve({ data: { id: 'run-1' }, error: null }) }),
          }),
          update: (payload: Record<string, unknown>) => {
            captured.runUpdate = payload
            return { eq: () => Promise.resolve({ error: null }) }
          },
        }
      }
      if (table === 'brand_kit_ingest_runs') {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                order: () => ({
                  limit: () => ({ maybeSingle: () => Promise.resolve({ data: null, error: null }) }),
                }),
              }),
            }),
          }),
        }
      }
      if (table === 'client_workspaces') {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: () => Promise.resolve(
                captured.origin === 'error'
                  ? { data: null, error: { message: 'boom' } }
                  : { data: { origin: captured.origin ?? 'mission_control' }, error: null },
              ),
            }),
          }),
        }
      }
      if (table === 'editorial_guideline_versions') {
        return {
          update: (payload: Record<string, unknown>) => {
            captured.guidelineUpdate = payload
            return {
              eq: () => ({
                eq: () => ({
                  eq: () => ({ select: () => Promise.resolve({ data: casRows, error: null }) }),
                }),
              }),
            }
          },
        }
      }
      throw new Error(`unexpected from(${table})`)
    },
  }
}

const PARAMS = { params: Promise.resolve({ workspaceId: WS }) }
const req = () =>
  new NextRequest(`http://localhost/api/clients/${WS}/brand-research`, { method: 'POST' })

/** Drive POST, then execute the `after()` callback the route registered. */
async function runRouteAndBackgroundWork(captured: Captured, casRows: Array<{ id: string }>) {
  const client = makeClient(captured, casRows)
  vi.mocked(createStaffWorkspaceSession).mockResolvedValue({
    ok: true,
    workspace: { name: 'berita ks', primary_beats: ['politics'] } as never,
    client: client as never,
    workspaceId: WS,
  })
  const res = await POST(req(), PARAMS)
  expect(res.status).toBe(202)
  const backgroundFn = afterMock.mock.calls[0][0] as () => Promise<void>
  await backgroundFn()
}

/** @param isApproved state of the guideline version the merge reads back. */
function mockGuideline(isApproved: boolean) {
  vi.mocked(getCurrentGuidelineVersion).mockResolvedValue({
    id: 'v1',
    version: 4,
    is_approved: isApproved,
    json_payload: { schema_version: 1, sections: {} },
  } as never)
}

beforeEach(() => {
  vi.clearAllMocks()
  getUser.mockResolvedValue({ data: { user: { id: STAFF } } })
  vi.mocked(createClient).mockResolvedValue({ auth: { getUser } } as never)
})

describe('brand-research background merge — never blinds a live client', () => {
  it('does NOT un-approve, and does NOT touch the approved snapshot, on an approved guideline', async () => {
    mockGuideline(true)
    const captured: Captured = {}
    await runRouteAndBackgroundWork(captured, [{ id: 'v1' }])

    const update = captured.guidelineUpdate!
    expect(update).toBeDefined()
    // The findings land...
    expect(update.json_payload).toBeDefined()
    // ...and the version bump is what surfaces "edited since approval" to staff.
    expect(update.version).toBe(5)
    // ...but the agent keeps reading the approved text. These three are the finding.
    expect('is_approved' in update).toBe(false)
    expect('version_at_approval' in update).toBe(false)
    expect('rendered_markdown' in update).toBe(false)
  })

  /**
   * The merge must NOT stamp version_at_approval. That omission is load-bearing: leaving it behind
   * while `version` bumps is exactly what lights "Recent changes are awaiting approval" and lets the subsequent
   * re-approve publish the merged findings. A tidy-up that "kept it in sync" would freeze the agent
   * at the pre-research text — with every other test still green.
   */
  it('leaves version_at_approval untouched, so the merge lights the re-approve prompt', async () => {
    mockGuideline(true)
    const captured: Captured = {}
    await runRouteAndBackgroundWork(captured, [{ id: 'v1' }])

    expect('version_at_approval' in captured.guidelineUpdate!).toBe(false)
    // version bumps past the stored version_at_approval (4 -> 5 vs approved-at 4) => badge lights.
    expect(captured.guidelineUpdate!.version).toBe(5)
  })

  it('DOES refresh the render on an unapproved draft (the normal onboarding path)', async () => {
    mockGuideline(false)
    const captured: Captured = {}
    await runRouteAndBackgroundWork(captured, [{ id: 'v1' }])

    expect(captured.guidelineUpdate!.rendered_markdown).toBe('# rendered')
    expect('is_approved' in captured.guidelineUpdate!).toBe(false)
  })

  it('marks the run completed when the merge actually lands', async () => {
    mockGuideline(false)
    const captured: Captured = {}
    await runRouteAndBackgroundWork(captured, [{ id: 'v1' }])

    expect(captured.runUpdate!.status).toBe('completed')
    expect(captured.runUpdate!.error).toBeNull()
  })

  /**
   * ENG-477 — one button, one cost.
   *
   * The Refresh is now three sweeps behind one press. An operator who sees the competitor sweep's
   * spend with the other two invisible behind it cannot tell what a click costs, which is the whole
   * reason the run row totals them rather than recording the leg it is named for.
   */
  it('totals EVERY leg’s spend onto the one run row', async () => {
    vi.mocked(runEditorialContextResearch).mockResolvedValueOnce({
      findings: { tierOneSources: [], reviewNamedEntities: [], reviewKeywords: [] },
      sources: [],
      costUsd: 0.07,
      searchesRun: 3,
      capped: false,
      droppedForNoSource: 0,
    })
    mockGuideline(false)
    const captured: Captured = {}
    await runRouteAndBackgroundWork(captured, [{ id: 'v1' }])

    // 0.05 from the competitor sweep + 0.07 from the editorial-context sweep. Floating-point
    // addition, so compared with a tolerance rather than by identity.
    expect(captured.runUpdate!.cost_usd).toBeCloseTo(0.12, 5)
  })

  it('records a leg’s spend even when that leg found nothing to merge', async () => {
    // The searches ran. Reporting only what got written would under-report a sweep that came back
    // empty — the most common outcome for a client whose fields are already confirmed.
    vi.mocked(runEditorialContextResearch).mockResolvedValueOnce({
      findings: { tierOneSources: [], reviewNamedEntities: [], reviewKeywords: [] },
      sources: [],
      costUsd: 0.06,
      searchesRun: 3,
      capped: false,
      droppedForNoSource: 0,
    })
    mockGuideline(false)
    const captured: Captured = {}
    await runRouteAndBackgroundWork(captured, [{ id: 'v1' }])

    expect(captured.runUpdate!.cost_usd).toBeCloseTo(0.11, 5)
  })

  // ENG-2209 — a brand made in chat has product rules: no tier-1 outlets, no beat. The paid
  // editorial-context sweep is skipped, and so is it when the origin cannot be read.
  for (const origin of ['chat', 'error'] as const) {
    it(`skips the editorial-context sweep for a ${origin === 'chat' ? 'product brand' : 'workspace whose origin cannot be read'}`, async () => {
      mockGuideline(false)
      const captured: Captured = { origin }
      await runRouteAndBackgroundWork(captured, [{ id: 'v1' }])

      expect(runEditorialContextResearch).not.toHaveBeenCalled()
      expect(mergeEditorialContextIntoGuideline).not.toHaveBeenCalled()
      // Only the competitor sweep's spend.
      expect(captured.runUpdate!.cost_usd).toBeCloseTo(0.05, 5)
    })
  }

  it('still runs the editorial-context sweep for a Mission Control client', async () => {
    mockGuideline(false)
    await runRouteAndBackgroundWork({ origin: 'mission_control' }, [{ id: 'v1' }])
    expect(runEditorialContextResearch).toHaveBeenCalledTimes(1)
  })

  it('marks the run FAILED (merge_superseded) when the CAS misses — never a silent success', async () => {
    mockGuideline(false)
    const captured: Captured = {}
    // 0 rows updated = a human edited/approved mid-sweep. PostgREST reports no error for this,
    // which is exactly why the old `if (error)` branch could never fire.
    await runRouteAndBackgroundWork(captured, [])

    expect(captured.runUpdate!.status).toBe('failed')
    expect(captured.runUpdate!.error).toBe('merge_superseded')
    // The spend still happened — record it either way.
    expect(captured.runUpdate!.cost_usd).toBe(0.05)
  })

  /**
   * ENG-241 regression. Before this ticket the merge had an unconditional §19 provenance write, so
   * every successful sweep changed the payload and a version bump always meant new content. §19 was
   * deleted and §17.competitors is now the only field left — and it declines in two ordinary cases
   * (no competitors found, or §17 already `confirmed by AM`, which is the steady state after the
   * first review).
   *
   * The row must then not be touched at all. Bumping `version` on an identical payload pushes it
   * past `version_at_approval`, lights "Recent changes are awaiting approval",
   * and asks a human to re-approve a zero-byte diff — the false "completed" the route's own comment
   * says it exists to prevent. It is NOT a failure either: a retry would find the same thing.
   */
  it('writes NOTHING and still completes when the merge wrote no fields', async () => {
    mockGuideline(true)
    vi.mocked(mergeDeepResearchIntoGuideline).mockReturnValueOnce({
      payload: { schema_version: 1, sections: {} } as never,
      wroteFields: [],
    })
    const captured: Captured = {}
    await runRouteAndBackgroundWork(captured, [{ id: 'v1' }])

    // No version bump, no payload write — the guideline row is untouched.
    expect(captured.guidelineUpdate).toBeUndefined()
    // ...and the run is honestly complete, not a failure staff are invited to retry.
    expect(captured.runUpdate!.status).toBe('completed')
    expect(captured.runUpdate!.error).toBeNull()
    expect(captured.runUpdate!.cost_usd).toBe(0.05)
  })
})
