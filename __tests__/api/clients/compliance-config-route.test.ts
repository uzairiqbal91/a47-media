/**
 * Tests for `PUT /api/clients/[workspaceId]/compliance-config` (U10).
 *
 * The business logic — the hand-reconciled approver set, the revoke-before-insert ordering, the
 * partial-index/42P10 trap — lives in `__tests__/lib/clients/compliance-config.test.ts`.
 *
 * What is tested HERE is the route's own guards, and one of them is load-bearing in a way that is
 * easy to miss:
 *
 * ─── The self-grant guard is the ONLY thing enforcing no-self-appointment ───
 *
 * The database HAS a rule for this — the `prevent_self_grant_approver` trigger. But read it:
 *
 *     IF auth.role() IS DISTINCT FROM 'service_role'
 *        AND NEW.approver_id = auth.uid() ...  RAISE
 *
 * **It exempts `service_role` — which is exactly what this route writes as.** So the trigger is
 * inert on this path. Route the write through the service client and a database-enforced rule
 * silently becomes no rule at all, and nothing anywhere would have told you.
 *
 * The route re-enforces it at the one place the caller's identity is still known. That check is
 * therefore not defence-in-depth — it is the *entire* defence, and an untested one would rot the
 * first time somebody "simplified" the route. Hence this file.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn() }))

vi.mock('@/lib/workspace/staff-workspace-client', () => ({
  createStaffWorkspaceSession: vi.fn(),
  staffSessionErrorResponse: vi.fn(),
}))

vi.mock('@/lib/clients/compliance-config', async (importOriginal) => {
  // Keep the real APPROVER_ROLES + ComplianceConfigError — the route's zod schema validates
  // against the former, and its catch arm branches on the latter. Mocking those away would make
  // the test pass against a schema that does not exist.
  const actual = await importOriginal<typeof import('@/lib/clients/compliance-config')>()
  return {
    ...actual,
    loadComplianceConfig: vi.fn(),
    saveComplianceConfig: vi.fn(),
  }
})

import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import {
  createStaffWorkspaceSession,
  staffSessionErrorResponse,
} from '@/lib/workspace/staff-workspace-client'
import { saveComplianceConfig } from '@/lib/clients/compliance-config'
import { PUT } from '@/app/api/clients/[workspaceId]/compliance-config/route'

// Real v4 UUIDs — the version nibble (`4`) and the variant nibble (`8`) both matter.
// `22222222-2222-2222-2222-222222222222` LOOKS like a uuid and zod rejects it, so the body would
// fail schema validation and 400 before the self-grant guard ever ran. A test asserting only
// `status === 400` would then pass for entirely the wrong reason — which is exactly what happened
// on the first run of this file. Every assertion below checks the MESSAGE, not just the status.
const WORKSPACE = '11111111-1111-4111-8111-111111111111'
const STAFF = '22222222-2222-4222-8222-222222222222'
const COLLEAGUE = '33333333-3333-4333-8333-333333333333'

const getUser = vi.fn()
const sessionMock = vi.mocked(createStaffWorkspaceSession)
const saveMock = vi.mocked(saveComplianceConfig)

function req(body: unknown): NextRequest {
  return new NextRequest('http://localhost/api/clients/x/compliance-config', {
    method: 'PUT',
    body: JSON.stringify(body),
  })
}

const params = Promise.resolve({ workspaceId: WORKSPACE })

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(createClient).mockResolvedValue({
    auth: { getUser },
  } as unknown as Awaited<ReturnType<typeof createClient>>)
  getUser.mockResolvedValue({ data: { user: { id: STAFF } } })
  sessionMock.mockResolvedValue({
    ok: true,
    client: {} as never,
    workspaceId: WORKSPACE,
  } as unknown as Awaited<ReturnType<typeof createStaffWorkspaceSession>>)
  vi.mocked(staffSessionErrorResponse).mockReturnValue(
    NextResponse.json({ error: 'denied' }, { status: 403 }),
  )
  saveMock.mockResolvedValue({} as never)
})

describe('PUT compliance-config — the self-grant guard', () => {
  it('REFUSES a staff member appointing THEMSELVES as approver — the DB trigger exempts service_role, so this is the only guard', async () => {
    const res = await PUT(
      req({
        jurisdiction: 'UAE',
        approvers: [{ approverId: STAFF, role: 'compliance_officer' }], // <-- themselves
      }),
      { params },
    )

    expect(res.status).toBe(400)
    await expect(res.json()).resolves.toMatchObject({
      error: expect.stringContaining('cannot grant yourself'),
    })
    // The point: the write must never reach the service client, because once it does the
    // trigger waves it through.
    expect(saveMock).not.toHaveBeenCalled()
  })

  it('REFUSES even when the caller hides themselves among other approvers', async () => {
    const res = await PUT(
      req({
        jurisdiction: 'UAE',
        approvers: [
          { approverId: COLLEAGUE, role: 'compliance_officer' },
          { approverId: STAFF, role: 'mlro' }, // <-- themselves, second
        ],
      }),
      { params },
    )

    expect(res.status).toBe(400)
    // Assert the MESSAGE, not just the status. A 400 from schema validation would otherwise
    // satisfy this test while the self-grant guard was never reached at all.
    await expect(res.json()).resolves.toMatchObject({
      error: expect.stringContaining('cannot grant yourself'),
    })
    expect(saveMock).not.toHaveBeenCalled()
  })

  it('ACCEPTS appointing a colleague', async () => {
    const res = await PUT(
      req({
        jurisdiction: 'UAE',
        approvers: [{ approverId: COLLEAGUE, role: 'compliance_officer' }],
      }),
      { params },
    )

    expect(res.status).toBe(200)
    expect(saveMock).toHaveBeenCalledTimes(1)
    // Executes as the human, never as an anonymous service identity — the audit attribution
    // depends on it.
    expect(saveMock).toHaveBeenCalledWith(expect.anything(), WORKSPACE, expect.anything(), STAFF)
  })
})

describe('PUT compliance-config — the other guards', () => {
  it('REFUSES a jurisdiction with no approver — that workspace could never publish anything', async () => {
    const res = await PUT(req({ jurisdiction: 'UAE', approvers: [] }), { params })

    expect(res.status).toBe(400)
    await expect(res.json()).resolves.toMatchObject({
      error: expect.stringContaining('at least one approver'),
    })
    expect(saveMock).not.toHaveBeenCalled()
  })

  it('allows clearing the jurisdiction with no approvers — un-regulating is not the same as mis-configuring', async () => {
    const res = await PUT(req({ jurisdiction: null, approvers: [] }), { params })

    expect(res.status).toBe(200)
    expect(saveMock).toHaveBeenCalledTimes(1)
  })

  it('401s an unauthenticated caller', async () => {
    getUser.mockResolvedValue({ data: { user: null } })

    const res = await PUT(req({ approvers: [] }), { params })

    expect(res.status).toBe(401)
    expect(sessionMock).not.toHaveBeenCalled()
  })

  it('403s a non-staff caller — configuring a client as regulated is an AGENCY action', async () => {
    // NOT resolveWorkspaceActor: its owner arm would let a self-serve user declare their own
    // workspace regulated and appoint their own approvers, which is precisely the separation of
    // duties the whole gate exists to enforce.
    sessionMock.mockResolvedValue({ ok: false, reason: 'not_staff' } as never)

    const res = await PUT(
      req({ jurisdiction: 'UAE', approvers: [{ approverId: COLLEAGUE, role: 'mlro' }] }),
      { params },
    )

    expect(res.status).toBe(403)
    expect(saveMock).not.toHaveBeenCalled()
  })

  it('400s an unknown approver role rather than writing it', async () => {
    const res = await PUT(
      req({ jurisdiction: 'UAE', approvers: [{ approverId: COLLEAGUE, role: 'ceo' }] }),
      { params },
    )

    expect(res.status).toBe(400)
    expect(saveMock).not.toHaveBeenCalled()
  })
})
