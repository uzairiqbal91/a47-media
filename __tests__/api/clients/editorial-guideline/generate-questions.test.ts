/**
 * Route-boundary scaffolding for
 * `POST /api/clients/[workspaceId]/editorial-guideline/[guidelineId]/generate-questions` (U5).
 *
 * Helper behaviour (6-block scaffold, NEEDS_INTERVIEW / INFERRED_NEEDS_VALIDATION
 * targeting, parse cleanup) is covered in
 * `__tests__/lib/clients/editorial-guideline-question-generator.test.ts`.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'
import type { ApprovedLensResolution } from '@/lib/lens/approved-lens'

const { resolveApprovedLensVersionMock } = vi.hoisted(() => ({
  resolveApprovedLensVersionMock: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(),
  createServiceClient: vi.fn(),
}))
vi.mock('@/lib/workspace/staff-workspace-client', async () => {
  const actual = await vi.importActual<
    typeof import('@/lib/workspace/staff-workspace-client')
  >('@/lib/workspace/staff-workspace-client')
  return {
    ...actual,
    createStaffWorkspaceSession: vi.fn(),
  }
})
// PARTIAL mock: `findWorkspaceMasterLensId` stays REAL and runs against the session-client fake;
// only the version resolution is driven per test.
vi.mock('@/lib/lens/approved-lens', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/lens/approved-lens')>()),
  resolveApprovedLensVersion: resolveApprovedLensVersionMock,
}))
vi.mock('@/lib/clients/editorial-guideline-question-generator', () => ({
  generateOperationalQuestions: vi.fn(),
}))
vi.mock('@/lib/clients/editorial-guideline-saver', () => ({
  saveGuidelineInPlace: vi.fn(async () => ({ status: 'ok', newVersion: 2 })),
}))
// The lock passthrough still touches `client.rpc` so the 403 test's "no lock acquired before the
// gate" assertion keeps its meaning — a gate leak would reach here and fire rpc.
vi.mock('@/lib/api/advisory-lock', () => ({
  hashLockKey: vi.fn(() => 'lock-key'),
  withAdvisoryLock: vi.fn(
    async (client: { rpc?: (name: string) => unknown }, _key: unknown, fn: () => Promise<unknown>) => {
      client.rpc?.('advisory_lock_probe')
      return { acquired: true, result: await fn() }
    },
  ),
}))

import { createClient } from '@/lib/supabase/server'
import { createStaffWorkspaceSession } from '@/lib/workspace/staff-workspace-client'
import { generateOperationalQuestions } from '@/lib/clients/editorial-guideline-question-generator'
import { saveGuidelineInPlace } from '@/lib/clients/editorial-guideline-saver'
import { POST } from '@/app/api/clients/[workspaceId]/editorial-guideline/[guidelineId]/generate-questions/route'

const STAFF_USER_ID = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
const WORKSPACE_A = '11111111-1111-1111-1111-111111111111'
const WORKSPACE_B = '22222222-2222-2222-2222-222222222222'
const GUIDELINE_ID = '33333333-3333-3333-3333-333333333333'

const getUser = vi.fn()

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(createClient).mockImplementation(
    async () => ({ auth: { getUser } }) as never,
  )
})

function buildRequest(body: unknown): NextRequest {
  return new NextRequest(
    `http://localhost/api/clients/${WORKSPACE_A}/editorial-guideline/${GUIDELINE_ID}/generate-questions`,
    {
      method: 'POST',
      body: JSON.stringify(body),
      headers: { 'content-type': 'application/json' },
    },
  )
}

const PARAMS = {
  params: Promise.resolve({
    workspaceId: WORKSPACE_A,
    guidelineId: GUIDELINE_ID,
  }),
}

describe('POST /api/clients/[workspaceId]/editorial-guideline/[guidelineId]/generate-questions', () => {
  // B7 / test-001: cross-workspace probe — the route must reject when the
  // guideline lives in a different workspace, before any LLM call or lock
  // acquisition fires.
  it('returns 403 when guideline does not belong to workspace (cross-workspace probe)', async () => {
    getUser.mockResolvedValue({ data: { user: { id: STAFF_USER_ID } } })

    const parentMaybeSingle = vi.fn().mockResolvedValue({
      data: { client_workspace_id: WORKSPACE_B },
      error: null,
    })
    const parentEq = vi.fn().mockReturnValue({ maybeSingle: parentMaybeSingle })
    const parentSelect = vi.fn().mockReturnValue({ eq: parentEq })
    const rpc = vi.fn() // must never be called — advisory lock comes AFTER the gate
    const from = vi.fn().mockImplementation((table: string) => {
      if (table === 'editorial_guidelines') return { select: parentSelect }
      throw new Error(`unexpected from(${table}) — route should have stopped before this`)
    })

    vi.mocked(createStaffWorkspaceSession).mockResolvedValue({
      ok: true,
      workspace: { id: WORKSPACE_A, lens_id: null } as never,
      client: { from, rpc } as never,
      workspaceId: WORKSPACE_A,
    })

    const res = await POST(
      buildRequest({ expected_version: 1 }),
      PARAMS,
    )

    expect(res.status).toBe(403)
    expect(parentEq).toHaveBeenCalledWith('id', GUIDELINE_ID)
    // The advisory lock RPC must NOT have been called — the gate fires
    // before the lock so a probe can't acquire workspace A's lock by
    // passing a cross-workspace guidelineId.
    expect(rpc).not.toHaveBeenCalled()
  })

  // ─── The R38 lens read (U12 · ENG-256): resolver outcomes, one fixture each ───

  /** Session whose gate reads succeed, so the test reaches the lens resolution. */
  function setupThroughGate(
    resolution: ApprovedLensResolution,
    lensCfg: { masterLensRow?: { id: string } | null; lensLookupFails?: boolean } = {},
  ) {
    getUser.mockResolvedValue({ data: { user: { id: STAFF_USER_ID } } })
    function builder(table: string) {
      const b: Record<string, unknown> = {}
      for (const m of ['select', 'eq', 'is', 'order', 'limit']) b[m] = () => b
      b.maybeSingle = async () => {
        if (table === 'editorial_guidelines')
          return { data: { client_workspace_id: WORKSPACE_A }, error: null }
        if (table === 'editorial_guideline_versions')
          return { data: { id: 'egv-1', version: 1, json_payload: {} }, error: null }
        if (table === 'lenses') {
          // The master lens is found by its ROW (client_workspace_id + lens_type='master'), not
          // via the drifting `workspace.lens_id` pointer.
          if (lensCfg.lensLookupFails) return { data: null, error: { message: 'boom' } }
          return {
            data: lensCfg.masterLensRow === undefined ? { id: 'lens-1' } : lensCfg.masterLensRow,
            error: null,
          }
        }
        return { data: null, error: null }
      }
      return b
    }
    vi.mocked(createStaffWorkspaceSession).mockResolvedValue({
      ok: true,
      workspace: { id: WORKSPACE_A } as never,
      client: { from: (t: string) => builder(t), rpc: vi.fn() } as never,
      workspaceId: WORKSPACE_A,
    })
    resolveApprovedLensVersionMock.mockReset()
    resolveApprovedLensVersionMock.mockResolvedValue(resolution)
  }

  it('500 with { error: lens_read_failed } when the master-lens LOOKUP fails, resolver never called', async () => {
    setupThroughGate({ outcome: 'none', version: null }, { lensLookupFails: true })
    const res = await POST(buildRequest({ expected_version: 1 }), PARAMS)
    expect(res.status).toBe(500)
    expect((await res.json()).error).toBe('lens_read_failed')
    expect(resolveApprovedLensVersionMock).not.toHaveBeenCalled()
    expect(generateOperationalQuestions).not.toHaveBeenCalled()
  })

  it('400 with { error: no_definitive_master_lens } when the workspace has no master lens ROW', async () => {
    setupThroughGate({ outcome: 'none', version: null }, { masterLensRow: null })
    const res = await POST(buildRequest({ expected_version: 1 }), PARAMS)
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('no_definitive_master_lens')
    expect(resolveApprovedLensVersionMock).not.toHaveBeenCalled()
  })

  it('500 with { error: lens_read_failed } when the approved-lens read fails — never a silent empty lens', async () => {
    // The old conjunction read collapsed a FAILED read into "no lens" and quietly ran the
    // generator with an empty lens input. A failed read is retryable; running without the lens is
    // a different fact the caller never chose.
    setupThroughGate({ outcome: 'error', version: null })
    const res = await POST(buildRequest({ expected_version: 1 }), PARAMS)
    expect(res.status).toBe(500)
    expect((await res.json()).error).toBe('lens_read_failed')
    expect(generateOperationalQuestions).not.toHaveBeenCalled()
  })

  it('feeds the generator the PROMOTED markdown even when it is no longer current (post-regenerate)', async () => {
    // The dead-conjunction window: promoted row left behind by a re-generate. The old read found
    // zero rows and fed the generator an EMPTY lens for exactly the workspaces that had one.
    setupThroughGate({
      outcome: 'definitive',
      version: {
        id: 'lv-promoted',
        version_number: 4,
        is_definitive: true,
        lens_type: 'master',
        json_payload: { master_lens_md: '# Promoted Lens' },
      },
    })
    vi.mocked(generateOperationalQuestions).mockResolvedValue({
      status: 'ok',
      questionSet: { blocks: [] },
    } as never)
    const res = await POST(buildRequest({ expected_version: 1 }), PARAMS)
    expect(res.status).toBe(200)
    expect(generateOperationalQuestions).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ masterLensMarkdown: '# Promoted Lens' }),
    )
  })

  it('an unpromoted master lens still runs with an empty lens input (the tolerant arm, preserved)', async () => {
    setupThroughGate({ outcome: 'awaiting_promotion', version: null })
    vi.mocked(generateOperationalQuestions).mockResolvedValue({
      status: 'ok',
      questionSet: { blocks: [] },
    } as never)
    const res = await POST(buildRequest({ expected_version: 1 }), PARAMS)
    expect(res.status).toBe(200)
    expect(generateOperationalQuestions).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ masterLensMarkdown: '' }),
    )
  })

  it('422 with { error: document_too_long, limit, actual } on the typed budget refusal (U13 round 2)', async () => {
    // The generator's PromptDocumentBudgetError used to ESCAPE as a route 500. No
    // `last_question_set_attempt` trace either — nothing was attempted, the precondition failed.
    setupThroughGate({
      outcome: 'definitive',
      version: {
        id: 'lv-promoted',
        version_number: 4,
        is_definitive: true,
        lens_type: 'master',
        json_payload: { master_lens_md: '# Promoted Lens' },
      },
    })
    vi.mocked(generateOperationalQuestions).mockResolvedValue({
      status: 'document_too_long',
      tag: 'master_lens',
      actualChars: 30_000,
      maxChars: 29_088,
    } as never)
    const res = await POST(buildRequest({ expected_version: 1 }), PARAMS)
    expect(res.status).toBe(422)
    const body = await res.json()
    expect(body.error).toBe('document_too_long')
    expect(body.limit).toBe(29_088)
    expect(body.actual).toBe(30_000)
    expect(body.detail).toMatch(/Master Lens document/)
    expect(saveGuidelineInPlace).not.toHaveBeenCalled()
  })

  it.todo('401 when not authenticated')
  it.todo('403 when caller is not staff')
  it.todo('400 when expected_version is missing or not a number')
  it.todo('400 with { error: no_current_version } when guideline has no current version')
  it.todo('400 with { error: no_definitive_master_lens } when workspace.lens_id is null')
  it.todo('500 on Question Generator ai_error')
  it.todo('500 on Question Generator parse_error')
  it.todo('200 with { question_set, version } on success; version_number unchanged (F2 in-place patch)')
  it.todo('409 with { error: stale, current_version } when CAS save fails')

  it('exports maxDuration = 180 for the Question Generator call', async () => {
    const mod = await import(
      '@/app/api/clients/[workspaceId]/editorial-guideline/[guidelineId]/generate-questions/route'
    )
    expect(mod.maxDuration).toBe(180)
  })
})
