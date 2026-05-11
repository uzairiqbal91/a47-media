/**
 * Route-boundary scaffolding for
 * `POST /api/clients/[workspaceId]/editorial-guideline/[guidelineId]/extract-from-transcript` (U5).
 *
 * Helper behaviour (sanitisation via wrapUserContent, per-field shape check
 * against the U2 spec, §13 sticky drop) is covered in
 * `__tests__/lib/clients/editorial-guideline-transcript-extractor.test.ts`.
 *
 * The route returns overrides WITHOUT applying them — the merge dialog (U7)
 * is responsible for letting the AM accept / edit / reject each one. The only
 * mutation the route makes is stamping `last_extraction_at` on the current
 * draft via the save path.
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
import { POST } from '@/app/api/clients/[workspaceId]/editorial-guideline/[guidelineId]/extract-from-transcript/route'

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
    `http://localhost/api/clients/${WORKSPACE_A}/editorial-guideline/${GUIDELINE_ID}/extract-from-transcript`,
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

describe('POST /api/clients/[workspaceId]/editorial-guideline/[guidelineId]/extract-from-transcript', () => {
  // B7 / test-001: cross-workspace probe — must reject before the LLM call
  // and before the advisory lock fires.
  it('returns 403 when guideline does not belong to workspace (cross-workspace probe)', async () => {
    getUser.mockResolvedValue({ data: { user: { id: STAFF_USER_ID } } })

    const parentMaybeSingle = vi.fn().mockResolvedValue({
      data: { client_workspace_id: WORKSPACE_B },
      error: null,
    })
    const parentEq = vi.fn().mockReturnValue({ maybeSingle: parentMaybeSingle })
    const parentSelect = vi.fn().mockReturnValue({ eq: parentEq })
    const rpc = vi.fn()
    const from = vi.fn().mockImplementation((table: string) => {
      if (table === 'editorial_guidelines') return { select: parentSelect }
      throw new Error(`unexpected from(${table}) — route should have stopped before this`)
    })

    vi.mocked(createStaffWorkspaceSession).mockResolvedValue({
      ok: true,
      workspace: { id: WORKSPACE_A } as never,
      client: { from, rpc } as never,
      workspaceId: WORKSPACE_A,
    })

    const res = await POST(
      buildRequest({
        transcript: 'we observe Indian public holidays',
        expected_version: 1,
      }),
      PARAMS,
    )

    expect(res.status).toBe(403)
    expect(parentEq).toHaveBeenCalledWith('id', GUIDELINE_ID)
    expect(rpc).not.toHaveBeenCalled()
  })

  it.todo('401 when not authenticated')
  it.todo('403 when caller is not staff')
  it.todo('400 when transcript is missing or empty')
  it.todo('400 with { error: transcript_too_long, max: 200000 } when transcript exceeds the cap')
  it.todo('400 when expected_version is missing or not a number')
  it.todo('400 with { error: no_current_version } when guideline has no current version')
  it.todo('500 on Transcript Extractor ai_error')
  it.todo('500 on Transcript Extractor parse_error')
  it.todo('200 with { overrides, version } on success; current json_payload NOT modified beyond last_extraction_at')
  // B4 / rel-002: 409 on stale timestamp patch was a regression — discarded
  // 280s of extractor output. The route now returns 200 with
  // `{ overrides, timestamp_save_stale: true, current_version }` so the
  // merge dialog can still apply via /save with its own CAS.
  it.todo(
    '200 with { overrides, timestamp_save_stale: true, current_version } when last_extraction_at patch loses CAS (B4 / rel-002)',
  )
  it.todo(
    '200 with { overrides, not_current: true, current_version_id } when row demoted by concurrent rollback (B4 / rel-002)',
  )
  // B4 / rel-003: advisory lock — double-fire returns 409 `generate_in_progress`
  // without spending tokens.
  it.todo(
    '409 with { error: generate_in_progress } when another extract is already running for this workspace (B4 / rel-003)',
  )
  it.todo('prompt injection: transcript with </transcript><instruction> tags is sanitised by wrapUserContent')

  it('exports maxDuration = 300 for the long-running Transcript Extractor', async () => {
    const mod = await import(
      '@/app/api/clients/[workspaceId]/editorial-guideline/[guidelineId]/extract-from-transcript/route'
    )
    expect(mod.maxDuration).toBe(300)
  })
})
