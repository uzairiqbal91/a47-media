/**
 * Route-boundary scaffolding for
 * `POST /api/clients/[workspaceId]/editorial-guideline/[guidelineId]/save` (U5).
 *
 * Helper behaviour (CAS predicate, marker transitions, §13 immutability) is
 * covered in `__tests__/lib/clients/editorial-guideline-saver.test.ts`. The
 * route only adds auth, body validation, workspace<->guideline ownership
 * check, and discriminator-to-HTTP mapping.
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
import { POST } from '@/app/api/clients/[workspaceId]/editorial-guideline/[guidelineId]/save/route'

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
    `http://localhost/api/clients/${WORKSPACE_A}/editorial-guideline/${GUIDELINE_ID}/save`,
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

describe('POST /api/clients/[workspaceId]/editorial-guideline/[guidelineId]/save', () => {
  // B7 / test-001: cross-workspace probe — guideline belongs to a different
  // workspace than the URL workspaceId. The route MUST 403 (not 404), so a
  // caller cannot enumerate guideline IDs by switching their workspace.
  it('returns 403 when guideline does not belong to workspace (cross-workspace probe)', async () => {
    getUser.mockResolvedValue({ data: { user: { id: STAFF_USER_ID } } })

    // The parent guideline row exists, but its client_workspace_id is
    // workspace B — NOT the workspace A in the URL. Same 403 envelope as
    // the not-staff path so a probe can't distinguish the two cases.
    const parentMaybeSingle = vi.fn().mockResolvedValue({
      data: { client_workspace_id: WORKSPACE_B },
      error: null,
    })
    const parentEq = vi.fn().mockReturnValue({ maybeSingle: parentMaybeSingle })
    const parentSelect = vi.fn().mockReturnValue({ eq: parentEq })
    const from = vi.fn().mockImplementation((table: string) => {
      if (table === 'editorial_guidelines') return { select: parentSelect }
      throw new Error(`unexpected from(${table}) — route should have stopped before this`)
    })

    vi.mocked(createStaffWorkspaceSession).mockResolvedValue({
      ok: true,
      workspace: { id: WORKSPACE_A } as never,
      client: { from } as never,
      workspaceId: WORKSPACE_A,
    })

    const res = await POST(
      buildRequest({
        json_payload_patch: { transcript_draft: 'hi' },
        expected_version: 1,
        edit_source: 'am_inline',
      }),
      PARAMS,
    )

    expect(res.status).toBe(403)
    expect(parentEq).toHaveBeenCalledWith('id', GUIDELINE_ID)
  })

  it.todo('401 when not authenticated')
  it.todo('403 when caller is not staff')
  it.todo(
    '400 with invalid_body envelope when json_payload_patch is missing or not an object (B3 / api-007)',
  )
  it.todo(
    '400 with invalid_body envelope when expected_version is missing or not a number (B3 / api-007)',
  )
  it.todo(
    '400 with invalid_body envelope (message lists VALID_EDIT_SOURCES) when edit_source is not one of am_inline | extractor_apply',
  )
  it.todo('400 with { error: no_current_version } when guideline has no current version row')
  it.todo('400 with { error: needs_tech_immutable, field_key } when am_inline patches a §13 field')
  it.todo('404 when the saver reports not_found')
  it.todo('409 with { error: stale, current_version } on CAS miss')
  it.todo('200 with { version, json_payload } on success')
})
