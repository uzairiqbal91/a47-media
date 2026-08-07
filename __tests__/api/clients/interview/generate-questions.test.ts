/**
 * Route-boundary scaffolding for `POST /api/clients/[workspaceId]/interview/generate-questions` (U6).
 *
 * The route is a thin auth + staff gate around `generateInterviewQuestions`.
 * Helper behaviour is covered exhaustively in
 * `__tests__/lib/clients/interview-question-generator.test.ts`. Most route
 * boundary cases remain it.todo placeholders (matching U4's pattern in
 * `__tests__/api/clients/sample-lens/generate.test.ts`); the U13-round-2
 * `document_too_long → 422` mapping is covered live, because it is the one
 * discriminator this route alone owns the HTTP shape of — the lib test proves
 * the status exists, not that the route maps it to an actionable 4xx.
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
vi.mock('@/lib/clients/interview-question-generator', () => ({
  generateInterviewQuestions: vi.fn(),
}))
vi.mock('@/lib/api/advisory-lock', () => ({
  hashLockKey: vi.fn(() => 'lock-key'),
  withAdvisoryLock: vi.fn(async (_client: unknown, _key: unknown, fn: () => Promise<unknown>) => ({
    acquired: true,
    result: await fn(),
  })),
}))

import { createClient } from '@/lib/supabase/server'
import { createStaffWorkspaceSession } from '@/lib/workspace/staff-workspace-client'
import { generateInterviewQuestions } from '@/lib/clients/interview-question-generator'
import { POST } from '@/app/api/clients/[workspaceId]/interview/generate-questions/route'

const STAFF_USER_ID = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
const WORKSPACE_A = '11111111-1111-1111-1111-111111111111'

const getUser = vi.fn()
const PARAMS = { params: Promise.resolve({ workspaceId: WORKSPACE_A }) }

const request = () =>
  new NextRequest(
    `http://localhost/api/clients/${WORKSPACE_A}/interview/generate-questions`,
    { method: 'POST' },
  )

beforeEach(() => {
  vi.clearAllMocks()
  getUser.mockResolvedValue({ data: { user: { id: STAFF_USER_ID } } })
  vi.mocked(createClient).mockImplementation(async () => ({ auth: { getUser } }) as never)
  vi.mocked(createStaffWorkspaceSession).mockResolvedValue({
    ok: true,
    workspace: {
      id: WORKSPACE_A,
      name: 'WS A',
      editorial_owner_name: null,
      primary_beats: null,
    } as never,
    client: {} as never,
    workspaceId: WORKSPACE_A,
  })
})

describe('POST /api/clients/[workspaceId]/interview/generate-questions', () => {
  it('422 with { error: document_too_long, limit, actual } on the typed budget refusal (U13 round 2)', async () => {
    // The generator's PromptDocumentBudgetError used to ESCAPE as a route 500; it is now a typed
    // status this route maps to an actionable 4xx (permanent for this document — a retry changes
    // nothing, so no 5xx retry semantics).
    vi.mocked(generateInterviewQuestions).mockResolvedValue({
      status: 'document_too_long',
      tag: 'sample_lens',
      actualChars: 30_000,
      maxChars: 29_088,
    })

    const res = await POST(request(), PARAMS)
    expect(res.status).toBe(422)
    const body = await res.json()
    expect(body.error).toBe('document_too_long')
    expect(body.limit).toBe(29_088)
    expect(body.actual).toBe(30_000)
    expect(body.detail).toMatch(/Sample Lens document/)
  })

  it.todo('401 when not authenticated')
  it.todo('403 when caller is not staff')
  it.todo('400 when no Sample Lens exists for this workspace')
  it.todo('500 when callOpenRouter throws')
  it.todo('500 when AI output fails shape validation')
  it.todo('200 with question_set + interview_id on success')
})
