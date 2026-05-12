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

import { createClient } from '@/lib/supabase/server'
import { createStaffWorkspaceSession } from '@/lib/workspace/staff-workspace-client'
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
